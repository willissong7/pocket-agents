import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { Server as SocketIoServer } from 'socket.io';
import type { DeviceStore } from '../auth/device-store.js';
import type { PairApprovalStore, PendingPairSummary } from '../auth/pair-approval-store.js';
import type { PairingManager } from '../auth/pairing.js';

export type AdminCommand =
  | { type: 'pair' }
  | { type: 'pair:pending' }
  | { type: 'pair:decision'; requestId: string; approve: boolean }
  | { type: 'pair:cancel' }
  | { type: 'revoke'; deviceId?: string; deviceIds?: string[] }
  | { type: 'panic' };

export type AdminResponse =
  | {
      ok: true;
      pairingCode?: string;
      expiresAt?: number;
      disconnected?: number;
      publicEndpoint?: string;
      lanEndpoint?: string;
      pending?: PendingPairSummary[];
      pairingActive?: boolean;
      pairingExpiresAt?: number;
      decision?: 'approved' | 'rejected';
      deviceId?: string;
      fingerprint?: string;
      deviceName?: string;
      cancelled?: boolean;
    }
  | { ok: false; error: string };

export function isNamedPipePath(socketPath: string): boolean {
  return socketPath.startsWith('\\\\.\\pipe\\');
}

export function getAdminSocketPath(
  dataDir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') {
    const normalized = path.resolve(dataDir).toLowerCase();
    const hash = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
    return `\\\\.\\pipe\\pocket-agent-admin-${hash}`;
  }
  return path.join(dataDir, 'admin.sock');
}

export interface AdminIpcParams {
  dataDir: string;
  pairingManager: PairingManager;
  pairApprovalStore?: PairApprovalStore;
  deviceStore: DeviceStore;
  io: SocketIoServer;
  publicEndpoint?: string;
  lanEndpoint?: string;
  resolveEndpoints?: () => { publicEndpoint?: string; lanEndpoint?: string } | Promise<{ publicEndpoint?: string; lanEndpoint?: string }>;
}

export async function startAdminIpcServer(params: AdminIpcParams): Promise<net.Server> {
  const socketPath = getAdminSocketPath(params.dataDir);
  const namedPipe = isNamedPipePath(socketPath);
  await fs.mkdir(params.dataDir, { recursive: true, mode: 0o700 });
  if (!namedPipe) {
    await fs.rm(socketPath, { force: true });
  }

  const server = net.createServer((conn) => {
    let buf = '';
    conn.setEncoding('utf8');
    conn.on('data', (chunk) => {
      buf += chunk;
      const idx = buf.indexOf('\n');
      if (idx === -1) return;
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      void handleAdminLine(line, params).then((res) => {
        conn.end(`${JSON.stringify(res)}\n`);
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      if (namedPipe) {
        resolve();
        return;
      }
      void fs.chmod(socketPath, 0o600).then(resolve, reject);
    });
  });

  return server;
}

async function handleAdminLine(
  line: string,
  params: Omit<AdminIpcParams, 'dataDir'>,
): Promise<AdminResponse> {
  try {
    const cmd = JSON.parse(line) as AdminCommand;
    if (cmd.type === 'pair') {
      const created = await params.pairingManager.create(false);
      const liveEndpoints = await params.resolveEndpoints?.();
      return {
        ok: true,
        pairingCode: created.pairingCode,
        expiresAt: created.expiresAt,
        publicEndpoint: liveEndpoints?.publicEndpoint ?? params.publicEndpoint,
        lanEndpoint: liveEndpoints?.lanEndpoint ?? params.lanEndpoint,
      };
    }

    if (cmd.type === 'pair:pending') {
      const status = params.pairingManager.getStatus();
      const pending = params.pairApprovalStore?.listPending() ?? [];
      return {
        ok: true,
        pending,
        pairingActive: status.active,
        pairingExpiresAt: status.expiresAt,
      };
    }

    if (cmd.type === 'pair:decision') {
      if (!params.pairApprovalStore) {
        return { ok: false, error: '当前服务端未启用配对审核队列' };
      }
      if (!cmd.requestId) {
        return { ok: false, error: '缺少 requestId' };
      }

      if (cmd.approve) {
        const result = await params.pairApprovalStore.approve(cmd.requestId, async (rec) => {
          const device = await params.deviceStore.addDevice({
            deviceName: rec.deviceName,
            publicKeySpki: rec.publicKeySpki,
            sigFormat: rec.sigFormat,
            fingerprint: rec.fingerprint,
            pairedIp: rec.pairedIp,
            userAgent: rec.userAgent,
          });
          if (rec.replaceDeviceId && rec.replaceDeviceId !== device.deviceId) {
            await params.deviceStore
              .revokeDevice(rec.replaceDeviceId, 'repair_replace')
              .catch(() => false);
          }
          return { deviceId: device.deviceId };
        });

        if (!result.ok) {
          return { ok: false, error: result.error };
        }
        return {
          ok: true,
          decision: 'approved',
          deviceId: result.deviceId,
          fingerprint: result.fingerprint,
          deviceName: result.deviceName,
        };
      }

      const rejected = params.pairApprovalStore.reject(cmd.requestId);
      if (!rejected.ok) {
        return { ok: false, error: rejected.error };
      }
      return {
        ok: true,
        decision: 'rejected',
        fingerprint: rejected.fingerprint,
        deviceName: rejected.deviceName,
      };
    }

    if (cmd.type === 'pair:cancel') {
      const cancelledCode = await params.pairingManager.cancel();
      const cancelledPending = params.pairApprovalStore?.cancelAllPending() ?? 0;
      return {
        ok: true,
        cancelled: cancelledCode || cancelledPending > 0,
      };
    }

    if (cmd.type === 'revoke') {
      await params.deviceStore.load();
      const targets = new Set([
        ...(cmd.deviceId ? [cmd.deviceId] : []),
        ...(Array.isArray(cmd.deviceIds) ? cmd.deviceIds : []),
      ]);
      let disconnected = 0;
      for (const socket of params.io.sockets.sockets.values()) {
        if (typeof socket.data.deviceId === 'string' && targets.has(socket.data.deviceId)) {
          socket.disconnect(true);
          disconnected += 1;
        }
      }
      return { ok: true, disconnected };
    }

    if (cmd.type === 'panic') {
      await params.deviceStore.load();
      let disconnected = 0;
      for (const socket of params.io.sockets.sockets.values()) {
        socket.disconnect(true);
        disconnected += 1;
      }
      return { ok: true, disconnected };
    }

    return { ok: false, error: 'Unknown admin command' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function sendAdminCommand(
  dataDir: string,
  cmd: AdminCommand,
  timeoutMs = 5000,
): Promise<AdminResponse | null> {
  const socketPath = getAdminSocketPath(dataDir);
  return new Promise((resolve) => {
    const client = net.createConnection(socketPath);
    let buf = '';
    let settled = false;
    const finish = (value: AdminResponse | null) => {
      if (settled) return;
      settled = true;
      client.destroy();
      resolve(value);
    };

    client.setEncoding('utf8');
    client.setTimeout(timeoutMs, () => {
      finish(null);
    });

    client.on('connect', () => {
      client.write(`${JSON.stringify(cmd)}\n`);
    });

    client.on('data', (chunk) => {
      buf += chunk;
    });

    client.on('end', () => {
      try {
        finish(JSON.parse(buf.trim()) as AdminResponse);
      } catch {
        finish(null);
      }
    });

    client.on('error', () => {
      finish(null);
    });
  });
}
