import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Server as SocketIoServer } from 'socket.io';
import { ChallengeStore } from './challenge-store.js';
import { computeKeyFingerprint, verifyEcdsaSignature } from './crypto.js';
import { DeviceStore } from './device-store.js';
import { PairApprovalStore } from './pair-approval-store.js';
import { PairingManager } from './pairing.js';
import { IpRateLimiter } from './rate-limit.js';
import { detectLanIpv4, loadServerConfig } from '../config/env.js';
import { getAdminSocketPath, isNamedPipePath, sendAdminCommand, startAdminIpcServer } from '../cli/admin-ipc.js';
import { buildPairUrls } from '../cli/pair-interactive.js';

describe('Server Auth Core', () => {
  it('ChallengeStore consumes nonce atomically and expires after TTL', () => {
    let now = 1_000_000;
    const store = new ChallengeStore({ ttlMs: 10_000, now: () => now });
    const ch = store.create('dev-abc');

    expect(store.size).toBe(1);
    const first = store.consume(ch.challengeId);
    expect(first).not.toBeNull();
    expect(first?.nonce).toBe(ch.nonce);
    expect(first?.deviceId).toBe('dev-abc');

    // Second consume must fail (one-time)
    expect(store.consume(ch.challengeId)).toBeNull();
    expect(store.size).toBe(0);

    // Expiration check
    const ch2 = store.create('dev-abc');
    now += 10_001;
    expect(store.consume(ch2.challengeId)).toBeNull();
  });

  it('PairingManager destroys code on success, expiry, or 3 wrong attempts', async () => {
    let now = 2_000_000;
    const manager = new PairingManager({
      ttlMs: 120_000,
      maxAttempts: 3,
      now: () => now,
    });

    const p1 = await manager.create();
    expect(p1.pairingCode).toMatch(/^\d{6}$/);
    expect((await manager.verifyAndConsume('000000')).ok).toBe(false);
    expect((await manager.verifyAndConsume('111111')).ok).toBe(false);
    // 3rd wrong attempt destroys active pairing
    expect((await manager.verifyAndConsume('222222')).reason).toBe('max_attempts_exceeded');
    expect((await manager.verifyAndConsume(p1.pairingCode)).reason).toBe('no_active_pairing');

    // Valid code works once and is destroyed immediately
    const p2 = await manager.create();
    expect((await manager.verifyAndConsume(p2.pairingCode)).ok).toBe(true);
    expect((await manager.verifyAndConsume(p2.pairingCode)).ok).toBe(false);

    // Expired code fails
    const p3 = await manager.create();
    now += 120_001;
    expect((await manager.verifyAndConsume(p3.pairingCode)).reason).toBe('pairing_expired');
  });

  it('IpRateLimiter blocks after 5 consecutive failures for 15 minutes', () => {
    let now = 3_000_000;
    const limiter = new IpRateLimiter({
      maxFailures: 5,
      blockDurationMs: 15 * 60 * 1000,
      now: () => now,
    });

    for (let i = 0; i < 4; i++) {
      const res = limiter.recordFailure('1.2.3.4');
      expect(res.blocked).toBe(false);
      expect(limiter.isBlocked('1.2.3.4')).toBe(false);
    }

    const fifth = limiter.recordFailure('1.2.3.4');
    expect(fifth.blocked).toBe(true);
    expect(limiter.isBlocked('1.2.3.4')).toBe(true);

    now += 15 * 60 * 1000 + 1;
    expect(limiter.isBlocked('1.2.3.4')).toBe(false);
  });

  it('verifies WebCrypto ECDSA P-256 (ieee-p1363) and Node DER signatures', async () => {
    const webKeyPair = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );
    const spkiBuf = await globalThis.crypto.subtle.exportKey('spki', webKeyPair.publicKey);
    const spkiBase64 = Buffer.from(spkiBuf).toString('base64');
    const fp = computeKeyFingerprint(spkiBase64);
    expect(fp).toMatch(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);

    const nonce = 'random-nonce-12345';
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      webKeyPair.privateKey,
      new TextEncoder().encode(nonce),
    );
    const sigBase64 = Buffer.from(sigBuf).toString('base64');

    expect(
      verifyEcdsaSignature({
        publicKeySpki: spkiBase64,
        sigFormat: 'ieee-p1363',
        nonce,
        signature: sigBase64,
      }),
    ).toBe(true);

    expect(
      verifyEcdsaSignature({
        publicKeySpki: spkiBase64,
        sigFormat: 'ieee-p1363',
        nonce: 'wrong-nonce',
        signature: sigBase64,
      }),
    ).toBe(false);

    // DER format check (Android Keystore compatibility)
    const derPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const derSpki = derPair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const derSig = crypto
      .sign('sha256', Buffer.from(nonce, 'utf8'), {
        key: derPair.privateKey,
        dsaEncoding: 'der',
      })
      .toString('base64');

    expect(
      verifyEcdsaSignature({
        publicKeySpki: derSpki,
        sigFormat: 'der',
        nonce,
        signature: derSig,
      }),
    ).toBe(true);
  });

  it('DeviceStore persists, reloads, revokes, and clears devices', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-devices-'));
    try {
      const store = new DeviceStore(tmpDir);
      await store.load();
      const added = await store.addDevice({
        deviceName: 'Test-Phone',
        publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE12345',
        sigFormat: 'ieee-p1363',
        fingerprint: 'a1b2 c3d4 e5f6 7890',
      });
      expect(store.listDevices()).toHaveLength(1);

      const reloaded = new DeviceStore(tmpDir);
      await reloaded.load();
      expect(reloaded.getDevice(added.deviceId)?.deviceName).toBe('Test-Phone');

      expect(await reloaded.revokeDevice(added.deviceId)).toBe(true);
      expect(reloaded.listDevices()).toHaveLength(0);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('DeviceStore serializes concurrent persist calls without temp file collision', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-devices-race-'));
    try {
      const store = new DeviceStore(tmpDir);
      await store.load();
      const d = await store.addDevice({
        deviceName: 'Concurrent-Phone',
        publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE12345',
        sigFormat: 'ieee-p1363',
        fingerprint: 'a1b2 c3d4 e5f6 7890',
      });
      await Promise.all(Array.from({ length: 10 }, () => store.touch(d.deviceId)));
      const reloaded = new DeviceStore(tmpDir);
      await reloaded.load();
      expect(reloaded.getDevice(d.deviceId)?.deviceName).toBe('Concurrent-Phone');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('loadServerConfig enforces 127.0.0.1 and forbids DEV_BYPASS_AUTH in production', () => {
    expect(() =>
      loadServerConfig({ NODE_ENV: 'development', HOST: '0.0.0.0' }),
    ).toThrow(/127\.0\.0\.1/);

    expect(() =>
      loadServerConfig({ NODE_ENV: 'production', HOST: '127.0.0.1', DEV_BYPASS_AUTH: 'true' }),
    ).toThrow(/DEV_BYPASS_AUTH/);

    const ok = loadServerConfig({ NODE_ENV: 'production', HOST: '127.0.0.1' });
    expect(ok.host).toBe('127.0.0.1');
    expect(ok.devBypassAuth).toBe(false);
    expect(ok.devLanMode).toBe(false);

    expect(() =>
      loadServerConfig({ NODE_ENV: 'production', DEV_LAN_MODE: 'true' }),
    ).toThrow(/DEV_LAN_MODE/);

    const lan = loadServerConfig({
      NODE_ENV: 'development',
      DEV_LAN_MODE: 'true',
      DEV_BYPASS_AUTH: 'true',
      PORT: '3100',
    });
    expect(lan.host).toBe('0.0.0.0');
    expect(lan.devLanMode).toBe(true);
    expect(lan.lanListen).toBe(true);
    expect(lan.devBypassAuth).toBe(true);

    const prodGateway = loadServerConfig({
      NODE_ENV: 'production',
      LAN_LISTEN: 'true',
      TRUST_PROXY: 'true',
      PUBLIC_ENDPOINT: 'https://pa.example.com',
      PORT: '3100',
    });
    expect(prodGateway.host).toBe('0.0.0.0');
    expect(prodGateway.lanListen).toBe(true);
    expect(prodGateway.devBypassAuth).toBe(false);
    expect(prodGateway.trustProxy).toBe(true);
    expect(prodGateway.publicEndpoint).toBe('https://pa.example.com');

    expect(() =>
      loadServerConfig({ NODE_ENV: 'production', LAN_LISTEN: 'true', HOST: '8.8.8.8' }),
    ).toThrow(/Security violation/);
  });

  it('detectLanIpv4 prefers 192.168.* over 10.* virtual NICs regardless of order', () => {
    const spy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      vnic0: [
        {
          address: '10.37.38.97',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: '00:00:00:00:00:01',
          internal: false,
          cidr: '10.37.38.97/24',
        },
      ],
      en0: [
        {
          address: '192.168.1.231',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: '00:00:00:00:00:02',
          internal: false,
          cidr: '192.168.1.231/24',
        },
      ],
    });
    try {
      expect(detectLanIpv4()).toBe('192.168.1.231');
    } finally {
      spy.mockRestore();
    }
  });

  it('detectLanIpv4 filters virtual/tunnel NICs even when they hold 192.168.* addresses', () => {
    const spy = vi.spyOn(os, 'networkInterfaces').mockReturnValue({
      utun42: [
        {
          address: '192.168.50.2',
          netmask: '255.255.255.252',
          family: 'IPv4',
          mac: '00:00:00:00:00:00',
          internal: false,
          cidr: '192.168.50.2/30',
        },
      ],
      docker0: [
        {
          address: '192.168.65.1',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: '02:42:ac:11:00:01',
          internal: false,
          cidr: '192.168.65.1/24',
        },
      ],
      en0: [
        {
          address: '10.37.38.97',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: 'b6:1c:cd:50:7b:f7',
          internal: false,
          cidr: '10.37.38.97/24',
        },
      ],
    });
    try {
      expect(detectLanIpv4()).toBe('10.37.38.97');
    } finally {
      spy.mockRestore();
    }
  });

  it('admin IPC pair command propagates running publicEndpoint and lanEndpoint', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-admin-ipc-'));
    const pairingManager = new PairingManager({ dataDir: tmpDir });
    const deviceStore = new DeviceStore(tmpDir);
    await deviceStore.load();
    const fakeIo = { disconnectSockets: vi.fn() } as unknown as SocketIoServer;
    const server = await startAdminIpcServer({
      dataDir: tmpDir,
      pairingManager,
      deviceStore,
      io: fakeIo,
      publicEndpoint: 'https://pa.example.com',
      lanEndpoint: 'http://192.168.1.231:3100',
    });
    try {
      const res = await sendAdminCommand(tmpDir, { type: 'pair' });
      expect(res?.ok).toBe(true);
      if (res?.ok) {
        expect(res.pairingCode).toMatch(/^\d{6}$/);
        expect(res.publicEndpoint).toBe('https://pa.example.com');
        expect(res.lanEndpoint).toBe('http://192.168.1.231:3100');
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('admin IPC pair command resolves live LAN endpoint dynamically after Wi-Fi switch', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-admin-ipc-live-'));
    const pairingManager = new PairingManager({ dataDir: tmpDir });
    const deviceStore = new DeviceStore(tmpDir);
    await deviceStore.load();
    const fakeIo = { disconnectSockets: vi.fn() } as unknown as SocketIoServer;
    let currentIp = '192.168.1.231';
    const server = await startAdminIpcServer({
      dataDir: tmpDir,
      pairingManager,
      deviceStore,
      io: fakeIo,
      publicEndpoint: 'http://192.168.1.231:3100',
      lanEndpoint: 'http://192.168.1.231:3100',
      resolveEndpoints: () => ({
        publicEndpoint: `http://${currentIp}:3100`,
        lanEndpoint: `http://${currentIp}:3100`,
      }),
    });
    try {
      const first = await sendAdminCommand(tmpDir, { type: 'pair' });
      expect(first?.ok && first.lanEndpoint).toBe('http://192.168.1.231:3100');

      currentIp = '10.37.38.97';
      const second = await sendAdminCommand(tmpDir, { type: 'pair' });
      expect(second?.ok && second.publicEndpoint).toBe('http://10.37.38.97:3100');
      expect(second?.ok && second.lanEndpoint).toBe('http://10.37.38.97:3100');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('PairApprovalStore enforces secret verification, 60s expiry, rejection without DB write, and admin IPC decision', async () => {
    let now = 5_000_000;
    const approvalStore = new PairApprovalStore({ ttlMs: 60_000, now: () => now });
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-pair-approval-'));
    const pairingManager = new PairingManager({ dataDir: tmpDir, now: () => now });
    const deviceStore = new DeviceStore(tmpDir);
    await deviceStore.load();
    const fakeIo = { sockets: { sockets: new Map() } } as unknown as SocketIoServer;
    const server = await startAdminIpcServer({
      dataDir: tmpDir,
      pairingManager,
      pairApprovalStore: approvalStore,
      deviceStore,
      io: fakeIo,
    });

    try {
      // 1. Create pending request and verify wrong secret is rejected (null)
      const pending1 = approvalStore.create({
        deviceName: 'iPhone (Safari)',
        publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1111',
        sigFormat: 'ieee-p1363',
        fingerprint: '1111 2222 3333 4444',
        pairedIp: '192.168.1.99',
        accessMode: 'lan',
        clientInfo: {
          os: 'iOS 18.2',
          browser: 'Safari 18.2',
          formFactor: 'mobile',
          displayMode: 'browser',
          screen: '390×844 (@3x)',
          language: 'zh-CN',
          timezone: 'Asia/Shanghai',
          origin: 'http://192.168.1.231:3100',
        },
      });
      expect(approvalStore.getStatus(pending1.requestId, 'wrong-secret')).toBeNull();
      expect(approvalStore.getStatus(pending1.requestId, pending1.requestSecret)?.status).toBe(
        'pending_approval',
      );

      // 2. Reject via local IPC -> status becomes rejected and devices table remains empty
      const listRes = await sendAdminCommand(tmpDir, { type: 'pair:pending' });
      expect(listRes?.ok && listRes.pending).toHaveLength(1);
      expect(listRes?.ok && listRes.pending?.[0]?.clientInfo?.os).toBe('iOS 18.2');
      expect(listRes?.ok && listRes.pending?.[0]?.clientInfo?.screen).toBe('390×844 (@3x)');
      const rejectRes = await sendAdminCommand(tmpDir, {
        type: 'pair:decision',
        requestId: pending1.requestId,
        approve: false,
      });
      expect(rejectRes?.ok && rejectRes.decision).toBe('rejected');
      expect(deviceStore.listDevices()).toHaveLength(0);
      expect(approvalStore.getStatus(pending1.requestId, pending1.requestSecret)?.status).toBe(
        'rejected',
      );

      // 3. Approve via local IPC -> writes to DeviceStore
      const pending2 = approvalStore.create({
        deviceName: 'iPhone-Approve',
        publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE2222',
        sigFormat: 'ieee-p1363',
        fingerprint: 'aaaa bbbb cccc dddd',
        pairedIp: '192.168.1.100',
        accessMode: 'public',
      });
      const approveRes = await sendAdminCommand(tmpDir, {
        type: 'pair:decision',
        requestId: pending2.requestId,
        approve: true,
      });
      expect(approveRes?.ok && approveRes.decision).toBe('approved');
      expect(deviceStore.listDevices()).toHaveLength(1);
      const polled = approvalStore.getStatus(pending2.requestId, pending2.requestSecret);
      expect(polled?.status).toBe('approved');
      expect(polled?.deviceId).toMatch(/^dev-/);

      // 4. Expiry after 60s
      const pending3 = approvalStore.create({
        deviceName: 'iPhone-Expire',
        publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE3333',
        sigFormat: 'ieee-p1363',
        fingerprint: 'eeee ffff 0000 1111',
        pairedIp: '192.168.1.101',
        accessMode: 'lan',
      });
      now += 60_001;
      expect(approvalStore.getStatus(pending3.requestId, pending3.requestSecret)?.status).toBe(
        'expired',
      );

      // 5. pair:cancel destroys unused pairing code
      await pairingManager.create(false);
      expect(pairingManager.getStatus().active).toBe(true);
      const cancelRes = await sendAdminCommand(tmpDir, { type: 'pair:cancel' });
      expect(cancelRes?.ok && cancelRes.cancelled).toBe(true);
      expect(pairingManager.getStatus().active).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      deviceStore.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('buildPairUrls attaches explicit &mode=lan|public tags', () => {
    const dual = buildPairUrls({
      primaryEndpoint: 'https://pa.example.com/mac/',
      lanEndpoint: 'http://192.168.1.231:3100/',
      pairingCode: '123456',
    });
    expect(dual.lanPairUrl).toBe('http://192.168.1.231:3100/#pair=123456&mode=lan');
    expect(dual.primaryPairUrl).toBe('https://pa.example.com/mac/#pair=123456&mode=public');

    const lanOnly = buildPairUrls({
      primaryEndpoint: 'http://192.168.1.231:3100',
      lanEndpoint: 'http://192.168.1.231:3100',
      pairingCode: '654321',
    });
    expect(lanOnly.lanPairUrl).toBeUndefined();
    expect(lanOnly.primaryPairUrl).toBe('http://192.168.1.231:3100/#pair=654321&mode=lan');
  });

  it('getAdminSocketPath returns isolated Windows Named Pipe on win32 and admin.sock on POSIX', () => {
    const winPipeA = getAdminSocketPath('C:\\Users\\alice\\.pocket-agent\\data', 'win32');
    const winPipeB = getAdminSocketPath('C:\\Users\\bob\\.pocket-agent\\data', 'win32');
    expect(isNamedPipePath(winPipeA)).toBe(true);
    expect(winPipeA).toMatch(/^\\\\\.\\pipe\\pocket-agent-admin-[0-9a-f]{16}$/);
    expect(winPipeA).not.toBe(winPipeB);

    const posixSock = getAdminSocketPath('/tmp/pagt-test/data', 'darwin');
    expect(isNamedPipePath(posixSock)).toBe(false);
    expect(posixSock.endsWith('/admin.sock')).toBe(true);
  });
});
