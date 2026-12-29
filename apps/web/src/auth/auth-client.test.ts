import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AuthClient,
  AuthUnauthorizedError,
  PairExpiredError,
  PairRejectedError,
  normalizeEndpoint,
} from './auth-client.js';
import { collectClientInfo, detectDefaultDeviceName } from './client-info.js';
import { deriveHostId, loadHostRegistry } from './host-registry.js';
import { WebCryptoKeyProvider } from './web-crypto-key-provider.js';
import { SocketClient, type ConnectionStatus } from '../socket/socket-client.js';

describe('WebCryptoKeyProvider & AuthClient', () => {
  afterEach(async () => {
    localStorage.clear();
    const provider = new WebCryptoKeyProvider();
    await provider.clear();
    vi.restoreAllMocks();
  });

  it('stores non-extractable ECDSA P-256 keypair in IndexedDB and signs challenges', async () => {
    const provider = new WebCryptoKeyProvider();
    expect(await provider.hasKey()).toBe(false);

    const keyInfo = await provider.generateKeyPair();
    expect(keyInfo.sigFormat).toBe('ieee-p1363');
    expect(keyInfo.publicKeySpki.length).toBeGreaterThan(20);
    expect(keyInfo.fingerprint).toMatch(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
    expect(await provider.hasKey()).toBe(true);

    const signed = await provider.sign('test-nonce-xyz');
    expect(signed.sigFormat).toBe('ieee-p1363');
    expect(signed.signature.length).toBeGreaterThan(20);

    await provider.clear();
    expect(await provider.hasKey()).toBe(false);
  });

  it('AuthClient pairs, prepares socket auth, updates endpoint, and unbinds', async () => {
    const provider = new WebCryptoKeyProvider();
    const client = new AuthClient(provider);

    expect(await client.isPaired()).toBe(false);

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            deviceId: 'dev-11223344',
            fingerprint: 'a1b2 c3d4 e5f6 7890',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            challengeId: 'ch-999',
            nonce: 'nonce-abc',
            expiresAt: Date.now() + 10_000,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    const binding = await client.pair({
      endpoint: 'http://127.0.0.1:3000/',
      pairingCode: '849201',
      deviceName: 'My-Phone',
    });

    expect(binding.endpoint).toBe('http://127.0.0.1:3000');
    expect(binding.deviceId).toBe('dev-11223344');
    expect(await client.isPaired()).toBe(true);

    const auth = await client.prepareSocketAuth();
    expect(auth.deviceId).toBe('dev-11223344');
    expect(auth.challengeId).toBe('ch-999');
    expect(auth.sigFormat).toBe('ieee-p1363');
    expect(auth.signature.length).toBeGreaterThan(20);

    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          deviceId: 'dev-55667788',
          fingerprint: 'f1e2 d3c4 b5a6 9870',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const rePaired = await client.pair({
      endpoint: 'http://127.0.0.1:3000',
      pairingCode: '123456',
      deviceName: 'My-Phone',
    });
    expect(rePaired.deviceId).toBe('dev-55667788');
    const rePairCall = fetchMock.mock.calls[2];
    const rePairBody = JSON.parse(String((rePairCall?.[1] as RequestInit | undefined)?.body));
    expect(rePairBody.replaceDeviceId).toBe('dev-11223344');

    const updated = client.updateEndpoint('https://my.ddns.net:28443/');
    expect(updated?.endpoint).toBe('https://my.ddns.net:28443');

    await client.unbind();
    expect(await client.isPaired()).toBe(false);
    expect(client.getBinding()).toBeNull();
  });

  it('validates endpoints and surfaces AuthUnauthorizedError on 401 challenge', async () => {
    expect(() => normalizeEndpoint('not-a-url')).toThrow();
    expect(() => normalizeEndpoint('ftp://127.0.0.1:3000')).toThrow();
    expect(normalizeEndpoint('https://home.example.com:28443/')).toBe(
      'https://home.example.com:28443',
    );

    const provider = new WebCryptoKeyProvider();
    const client = new AuthClient(provider);
    localStorage.setItem(
      'pocket-agent:binding',
      JSON.stringify({
        endpoint: 'http://127.0.0.1:3000',
        deviceId: 'dev-1234',
        fingerprint: 'a1b2 c3d4 e5f6 7890',
        deviceName: 'Test',
        sigFormat: 'ieee-p1363',
      }),
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    );
    await expect(client.prepareSocketAuth()).rejects.toBeInstanceOf(AuthUnauthorizedError);

    const statuses: ConnectionStatus[] = [];
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    );

    const authCbCalls: unknown[] = [];
    let disconnected = false;
    const fakeIo = ((_url: string, opts?: { auth?: (cb: (data: unknown) => void) => void }) => {
      const listeners = new Map<string, (...args: unknown[]) => void>();
      const fakeSocket = {
        on: (ev: string, fn: (...args: unknown[]) => void) => {
          listeners.set(ev, fn);
          return fakeSocket;
        },
        removeAllListeners: () => listeners.clear(),
        disconnect: () => {
          disconnected = true;
        },
        emit: () => fakeSocket,
      };
      queueMicrotask(() => {
        opts?.auth?.((data) => authCbCalls.push(data));
      });
      return fakeSocket;
    }) as unknown as typeof import('socket.io-client').io;

    const socketClient = new SocketClient(
      client,
      {
        onConnectionChange: (s) => statuses.push(s),
        onSnapshot: () => {},
        onOutput: () => {},
        onStatus: () => {},
        onCard: () => {},
        onSyncBatch: () => {},
      },
      fakeIo,
    );
    socketClient.connect();
    await new Promise((r) => setTimeout(r, 30));
    expect(statuses).toContain('auth_error');
    expect(disconnected).toBe(true);
    expect(authCbCalls).toHaveLength(0);
    socketClient.disconnect();
  });

  it('WebCryptoKeyProvider uses real pure-JS P-256 signatures when subtle is missing over HTTP', async () => {
    const origCrypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: { getRandomValues: origCrypto.getRandomValues.bind(origCrypto) },
      configurable: true,
    });
    try {
      const provider = new WebCryptoKeyProvider();
      expect(await provider.hasKey()).toBe(false);

      const gen = await provider.generateKeyPair();
      expect(gen.sigFormat).toBe('ieee-p1363');
      expect(gen.publicKeySpki.length).toBeGreaterThan(80);
      expect(gen.fingerprint).toMatch(/^[0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4} [0-9a-f]{4}$/);
      expect(await provider.hasKey()).toBe(true);

      const nonce = 'lan-http-nonce-xyz';
      const signed = await provider.sign(nonce);
      expect(signed.sigFormat).toBe('ieee-p1363');

      // Verify the pure-JS fallback key and signature using Node crypto directly (same as backend)
      const nodeCrypto = await import('node:crypto');
      const pubKey = nodeCrypto.createPublicKey({
        key: Buffer.from(gen.publicKeySpki, 'base64'),
        format: 'der',
        type: 'spki',
      });
      const verified = nodeCrypto.verify(
        'sha256',
        Buffer.from(nonce, 'utf8'),
        { key: pubKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signed.signature, 'base64'),
      );
      expect(verified).toBe(true);

      await provider.clear();
      expect(await provider.hasKey()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'crypto', {
        value: origCrypto,
        configurable: true,
      });
    }
  });

  it('SocketClient splits subpath endpoint into origin + custom socket.io path', () => {
    const provider = new WebCryptoKeyProvider();
    const client = new AuthClient(provider);
    localStorage.setItem(
      'pocket-agent:binding',
      JSON.stringify({
        endpoint: 'https://proxy.example.com/pocket-agent',
        deviceId: 'dev_subpath',
        fingerprint: 'aa11 bb22',
        deviceName: 'Phone',
        sigFormat: 'ieee-p1363',
      }),
    );

    let capturedUrl = '';
    let capturedPath = '';
    const fakeIo = ((url: string, opts?: { path?: string }) => {
      capturedUrl = url;
      capturedPath = opts?.path ?? '';
      const fakeSocket = {
        on: () => fakeSocket,
        removeAllListeners: () => {},
        disconnect: () => {},
        emit: () => fakeSocket,
      };
      return fakeSocket;
    }) as unknown as typeof import('socket.io-client').io;

    const socketClient = new SocketClient(
      client,
      {
        onConnectionChange: () => {},
        onSnapshot: () => {},
        onOutput: () => {},
        onStatus: () => {},
        onCard: () => {},
        onSyncBatch: () => {},
      },
      fakeIo,
    );
    socketClient.connect();
    expect(capturedUrl).toBe('https://proxy.example.com');
    expect(capturedPath).toBe('/pocket-agent/socket.io');
    socketClient.disconnect();
  });

  it('isolates credentials and keys strictly by hostId across multiple LAN IPs with empty basePath', async () => {
    const hostA = deriveHostId('http://192.168.1.231:3100');
    const hostB = deriveHostId('http://192.168.1.232:3100');
    expect(hostA).not.toBe(hostB);
    expect(deriveHostId('http://192.168.1.231:3100/')).toBe(hostA);

    const providerA = new WebCryptoKeyProvider(hostA);
    const providerB = new WebCryptoKeyProvider(hostB);
    const clientA = new AuthClient(providerA, hostA);
    const clientB = new AuthClient(providerB, hostB);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'pending_approval',
            requestId: 'req_host_a',
            requestSecret: 'sec_a',
            fingerprint: '1111 2222 3333 4444',
            expiresAt: Date.now() + 60_000,
          }),
          { status: 202, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'approved',
            deviceId: 'dev-host-a',
            fingerprint: '1111 2222 3333 4444',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'pending_approval',
            requestId: 'req_host_b',
            requestSecret: 'sec_b',
            fingerprint: 'aaaa bbbb cccc dddd',
            expiresAt: Date.now() + 60_000,
          }),
          { status: 202, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'approved',
            deviceId: 'dev-host-b',
            fingerprint: 'aaaa bbbb cccc dddd',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    let pendingCallbackCalled = false;
    const bindingA = await clientA.pair({
      endpoint: 'http://192.168.1.231:3100',
      pairingCode: '111111',
      deviceName: 'My-Phone',
      mode: 'lan',
      pollIntervalMs: 5,
      onPendingApproval: () => {
        pendingCallbackCalled = true;
      },
    });
    const bindingB = await clientB.pair({
      endpoint: 'http://192.168.1.232:3100',
      pairingCode: '222222',
      deviceName: 'My-Phone',
      mode: 'lan',
      pollIntervalMs: 5,
    });

    expect(pendingCallbackCalled).toBe(true);
    expect(bindingA.deviceId).toBe('dev-host-a');
    expect(bindingB.deviceId).toBe('dev-host-b');
    expect(clientA.getBinding()?.deviceId).toBe('dev-host-a');
    expect(clientB.getBinding()?.deviceId).toBe('dev-host-b');
    expect(await providerA.getFingerprint()).not.toBe(await providerB.getFingerprint());

    // Unbinding host A must NOT disturb host B
    await clientA.unbind();
    expect(await clientA.isPaired()).toBe(false);
    expect(await clientB.isPaired()).toBe(true);
    await clientB.unbind();
  });

  it('clears temporary local key and throws typed errors when host rejects or expires pairing', async () => {
    const hostId = deriveHostId('http://192.168.1.235:3100');
    const provider = new WebCryptoKeyProvider(hostId);
    const client = new AuthClient(provider, hostId);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'pending_approval',
            requestId: 'req_rej',
            requestSecret: 'sec_rej',
            fingerprint: 'aaaa 1111 bbbb 2222',
            expiresAt: Date.now() + 60_000,
          }),
          { status: 202, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'rejected' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    await expect(
      client.pair({
        endpoint: 'http://192.168.1.235:3100',
        pairingCode: '123456',
        deviceName: 'My-Phone',
        pollIntervalMs: 5,
      }),
    ).rejects.toBeInstanceOf(PairRejectedError);
    expect(await provider.hasKey()).toBe(false);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'pending_approval',
            requestId: 'req_exp',
            requestSecret: 'sec_exp',
            fingerprint: 'aaaa 1111 bbbb 2222',
            expiresAt: Date.now() + 60_000,
          }),
          { status: 202, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: 'expired' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    await expect(
      client.pair({
        endpoint: 'http://192.168.1.235:3100',
        pairingCode: '654321',
        deviceName: 'My-Phone',
        pollIntervalMs: 5,
      }),
    ).rejects.toBeInstanceOf(PairExpiredError);
    expect(await provider.hasKey()).toBe(false);
  });

  it('migrates legacy single-host binding and keypair smoothly into hostId namespace', async () => {
    const legacyProvider = new WebCryptoKeyProvider();
    await legacyProvider.generateKeyPair();
    const legacyFp = await legacyProvider.getFingerprint();
    localStorage.setItem(
      'pocket-agent:binding',
      JSON.stringify({
        endpoint: 'http://192.168.1.231:3100',
        deviceId: 'dev-legacy',
        fingerprint: legacyFp ?? 'a1b2 c3d4 e5f6 7890',
        deviceName: 'Old-Phone',
        sigFormat: 'ieee-p1363',
      }),
    );

    const { hosts, migratedHostId } = loadHostRegistry();
    expect(hosts).toHaveLength(1);
    expect(migratedHostId).toBe(hosts[0]?.hostId);

    const scopedProvider = new WebCryptoKeyProvider(migratedHostId);
    expect(await scopedProvider.migrateFromLegacyIfMissing()).toBe(true);
    const scopedClient = new AuthClient(scopedProvider, migratedHostId);
    expect(await scopedClient.isPaired()).toBe(true);
    expect(scopedClient.getBinding()?.deviceId).toBe('dev-legacy');

    await scopedClient.unbind();
  });

  it('collects structured clientInfo and derives friendly default device names from UA', () => {
    const iosUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
    const iosInfo = collectClientInfo(iosUa);
    expect(iosInfo.os).toBe('iOS 18.2');
    expect(iosInfo.browser).toBe('Safari 18.2');
    expect(iosInfo.formFactor).toBe('mobile');
    expect(detectDefaultDeviceName(iosUa)).toBe('iPhone (Safari)');

    const androidUa =
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
    const androidInfo = collectClientInfo(androidUa);
    expect(androidInfo.os).toBe('Android 15');
    expect(androidInfo.browser).toBe('Chrome 131.0');
    expect(androidInfo.formFactor).toBe('mobile');
    expect(detectDefaultDeviceName(androidUa)).toBe('Android (Chrome)');
  });
});
