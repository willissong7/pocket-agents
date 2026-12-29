import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { io as createClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SOCKET_EVENTS,
  type AgentOutputEvent,
  type AgentSnapshotPayload,
  type AgentStatusEvent,
  type ChallengeResponse,
  type PairPendingResponse,
  type PairStatusResponse,
  type SyncBatchPayload,
} from '@pocket-agent/shared';
import { createPocketAgentApp, type PocketAgentAppContext } from './app.js';
import { loadServerConfig } from './config/env.js';

async function generateWebKeyPair() {
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );
  const spkiBuf = await globalThis.crypto.subtle.exportKey('spki', pair.publicKey);
  const publicKeySpki = Buffer.from(spkiBuf).toString('base64');

  async function signNonce(nonce: string): Promise<string> {
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      pair.privateKey,
      new TextEncoder().encode(nonce),
    );
    return Buffer.from(sigBuf).toString('base64');
  }

  return { publicKeySpki, signNonce };
}

describe('Server E2E Auth + Real PTY Bridge', () => {
  let ctx: PocketAgentAppContext | null = null;
  let tmpDir = '';
  const openSockets: ClientSocket[] = [];

  afterEach(async () => {
    for (const s of openSockets) {
      s.disconnect();
    }
    openSockets.length = 0;

    if (ctx) {
      ctx.agentManager.disposeAll();
      await ctx.io.close();
      await ctx.app.close();
      ctx = null;
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
      tmpDir = '';
    }
  });

  it('runs full pairing, challenge-response, anti-replay, revocation, and real PTY agent lifecycle', async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-e2e-'));
    const serverRoot = path.resolve(import.meta.dirname, '..');
    const agentsConfigPath = path.join(tmpDir, 'agents.config.json');
    await fs.writeFile(
      agentsConfigPath,
      JSON.stringify({
        agents: [
          {
            id: 'sandbox',
            name: 'Codex Sandbox',
            command: process.execPath,
            args: [path.join(serverRoot, 'scripts/sandbox-agent.mjs')],
            cwd: serverRoot,
            adapterType: 'pty',
          },
        ],
      }),
    );

    const config = loadServerConfig(
      {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: '3000',
        PAGT_HOME: tmpDir,
      },
      serverRoot,
    );

    ctx = await createPocketAgentApp(config, { logger: false });
    const address = await ctx.app.listen({ host: '127.0.0.1', port: 0 });

    // Malformed JSON to /auth/pair must also return 401 Unauthorized
    const malformedPairRes = await fetch(`${address}/auth/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    expect(malformedPairRes.status).toBe(401);

    // 1. Pair device -> returns 202 pending_approval without writing to DeviceStore yet
    const { pairingCode } = await ctx.pairingManager.create(false);
    const { publicKeySpki, signNonce } = await generateWebKeyPair();

    const pairRes = await fetch(`${address}/auth/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pairingCode,
        publicKeySpki,
        sigFormat: 'ieee-p1363',
        deviceName: 'Test-Browser',
        mode: 'lan',
      }),
    });
    expect(pairRes.status).toBe(202);
    const pendingBody = (await pairRes.json()) as PairPendingResponse;
    expect(pendingBody.status).toBe('pending_approval');
    expect(pendingBody.requestId).toMatch(/^req_/);
    expect(pendingBody.requestSecret.length).toBeGreaterThan(16);
    expect(ctx.deviceStore.listDevices()).toHaveLength(0);

    // Polling without valid X-Pair-Secret fails with 401
    const badPollRes = await fetch(`${address}/auth/pair/${pendingBody.requestId}`, {
      headers: { 'x-pair-secret': 'wrong-secret' },
    });
    expect(badPollRes.status).toBe(401);

    // Polling with valid X-Pair-Secret returns pending_approval
    const pendingPollRes = await fetch(`${address}/auth/pair/${pendingBody.requestId}`, {
      headers: { 'x-pair-secret': pendingBody.requestSecret },
    });
    expect(pendingPollRes.status).toBe(200);
    const pendingPollBody = (await pendingPollRes.json()) as PairStatusResponse;
    expect(pendingPollBody.status).toBe('pending_approval');

    // Local host approves the pending pairing request
    const approveResult = await ctx.pairApprovalStore.approve(
      pendingBody.requestId,
      async (rec) => {
        const device = await ctx.deviceStore.addDevice({
          deviceName: rec.deviceName,
          publicKeySpki: rec.publicKeySpki,
          sigFormat: rec.sigFormat,
          fingerprint: rec.fingerprint,
          pairedIp: rec.pairedIp,
          userAgent: rec.userAgent,
        });
        return { deviceId: device.deviceId };
      },
    );
    expect(approveResult.ok).toBe(true);

    // Next poll returns approved + deviceId
    const approvedPollRes = await fetch(`${address}/auth/pair/${pendingBody.requestId}`, {
      headers: { 'x-pair-secret': pendingBody.requestSecret },
    });
    expect(approvedPollRes.status).toBe(200);
    const pairBody = (await approvedPollRes.json()) as PairStatusResponse;
    expect(pairBody.status).toBe('approved');
    expect(pairBody.deviceId).toMatch(/^dev-/);
    const pairedDeviceId = pairBody.deviceId!;

    // Reusing consumed pairing code fails with 401
    const reusePairRes = await fetch(`${address}/auth/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pairingCode,
        publicKeySpki,
        sigFormat: 'ieee-p1363',
        deviceName: 'Test-Browser',
      }),
    });
    expect(reusePairRes.status).toBe(401);

    // 2. Request challenge & connect Socket.IO
    const chRes = await fetch(`${address}/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: pairedDeviceId }),
    });
    expect(chRes.status).toBe(200);
    const chBody = (await chRes.json()) as ChallengeResponse;
    const sig = await signNonce(chBody.nonce);

    const snapshotPromise = new Promise<AgentSnapshotPayload>((resolve) => {
      const client = createClient(address, {
        transports: ['websocket'],
        autoConnect: false,
        auth: {
          deviceId: pairedDeviceId,
          challengeId: chBody.challengeId,
          signature: sig,
          sigFormat: 'ieee-p1363',
        },
      });
      openSockets.push(client);
      client.on(SOCKET_EVENTS.AGENT_SNAPSHOT, (snap: AgentSnapshotPayload) => {
        resolve(snap);
      });
      client.connect();
    });

    const snapshot = await snapshotPromise;
    expect(snapshot.agents).toHaveLength(1);
    expect(snapshot.agents[0]?.id).toBe('sandbox');

    // 3. Anti-replay: reusing same challengeId + signature must fail
    const replayError = await new Promise<string>((resolve) => {
      const badClient = createClient(address, {
        transports: ['websocket'],
        reconnection: false,
        auth: {
          deviceId: pairedDeviceId,
          challengeId: chBody.challengeId,
          signature: sig,
          sigFormat: 'ieee-p1363',
        },
      });
      openSockets.push(badClient);
      badClient.on('connect_error', (err) => resolve(err.message));
    });
    expect(replayError).toContain('401');

    // 4. Query param credentials must be rejected
    const queryReject = await new Promise<string>((resolve) => {
      const qClient = createClient(`${address}?deviceId=${pairedDeviceId}`, {
        transports: ['websocket'],
        reconnection: false,
        auth: {
          deviceId: pairedDeviceId,
          challengeId: 'ch-fake',
          signature: sig,
          sigFormat: 'ieee-p1363',
        },
      });
      openSockets.push(qClient);
      qClient.on('connect_error', (err) => resolve(err.message));
    });
    expect(queryReject).toContain('401');

    // 5. Real PTY lifecycle on connected client
    const mainClient = openSockets[0]!;
    const outputs: string[] = [];
    let waitingApprovalPromiseResolve: (() => void) | null = null;
    const waitingApprovalPromise = new Promise<void>((resolve) => {
      waitingApprovalPromiseResolve = resolve;
    });

    mainClient.on(SOCKET_EVENTS.AGENT_OUTPUT, (ev: AgentOutputEvent) => {
      outputs.push(ev.chunk);
    });
    mainClient.on(SOCKET_EVENTS.AGENT_STATUS, (ev: AgentStatusEvent) => {
      if (ev.status === 'waiting_approval') {
        waitingApprovalPromiseResolve?.();
      }
    });

    mainClient.emit(SOCKET_EVENTS.AGENT_CONTROL, { agentId: 'sandbox', action: 'start' });
    await waitingApprovalPromise;
    expect(outputs.join('')).toContain('Allow command');

    // Approve with 'y' and expect PASS output
    const passPromise = new Promise<void>((resolve) => {
      mainClient.on(SOCKET_EVENTS.AGENT_OUTPUT, (ev: AgentOutputEvent) => {
        if (ev.chunk.includes('PASS')) {
          resolve();
        }
      });
    });
    mainClient.emit(SOCKET_EVENTS.AGENT_INPUT, { agentId: 'sandbox', text: 'y' });
    await passPromise;

    // 6. Incremental sync:pull from seq 1
    const syncBatch = await new Promise<SyncBatchPayload>((resolve) => {
      mainClient.once(SOCKET_EVENTS.SYNC_BATCH, (batch: SyncBatchPayload) => resolve(batch));
      mainClient.emit(SOCKET_EVENTS.SYNC_PULL, { agentId: 'sandbox', lastSeq: 1 });
    });
    expect(syncBatch.toSeq).toBeGreaterThan(1);
    expect(syncBatch.entries.every((e) => e.seq > 1)).toBe(true);

    // Restart sandbox with real node-pty and confirm it stays running and produces fresh output
    const restartedPromise = new Promise<void>((resolve) => {
      let sawRestartedRunning = false;
      mainClient.on(SOCKET_EVENTS.AGENT_STATUS, (ev: AgentStatusEvent) => {
        if (ev.status === 'running' && ev.pid) {
          sawRestartedRunning = true;
        }
        if (sawRestartedRunning && ev.status === 'waiting_approval') {
          resolve();
        }
      });
    });
    mainClient.emit(SOCKET_EVENTS.AGENT_CONTROL, { agentId: 'sandbox', action: 'restart' });
    await restartedPromise;

    // Stop sandbox
    mainClient.emit(SOCKET_EVENTS.AGENT_CONTROL, { agentId: 'sandbox', action: 'stop' });

    // 7. Revoke device -> /auth/challenge must return 401
    await ctx.deviceStore.revokeDevice(pairedDeviceId);
    const revokedRes = await fetch(`${address}/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: pairedDeviceId }),
    });
    expect(revokedRes.status).toBe(401);
  }, 15000);
});
