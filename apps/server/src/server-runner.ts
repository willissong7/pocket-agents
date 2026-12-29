import fs from 'node:fs/promises';
import path from 'node:path';
import { loadServerConfig, resolveLiveEndpoints, type ServerConfig } from './config/env.js';
import { createPocketAgentApp } from './app.js';
import { getAdminSocketPath, isNamedPipePath, startAdminIpcServer } from './cli/admin-ipc.js';
import { startLogRotationTimer } from './cli/log-rotator.js';
import { buildPairUrls, printPairQrCodes } from './cli/pair-interactive.js';

export interface ServerRuntimeMeta {
  pid: number;
  host: string;
  port: number;
  publicEndpoint?: string;
  mode: 'foreground' | 'daemon' | 'autostart';
  startedAt: number;
}

export function getServerPidPath(dataDir: string): string {
  return path.join(dataDir, 'server.pid');
}

export function getServerLogPath(dataDir: string): string {
  return path.join(dataDir, 'server.log');
}

export async function readServerRuntimeMeta(dataDir: string): Promise<ServerRuntimeMeta | null> {
  try {
    const raw = await fs.readFile(getServerPidPath(dataDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerRuntimeMeta>;
    if (typeof parsed.pid === 'number' && typeof parsed.port === 'number') {
      return {
        pid: parsed.pid,
        host: typeof parsed.host === 'string' ? parsed.host : '0.0.0.0',
        port: parsed.port,
        publicEndpoint: typeof parsed.publicEndpoint === 'string' ? parsed.publicEndpoint : undefined,
        mode:
          parsed.mode === 'daemon' || parsed.mode === 'autostart' ? parsed.mode : 'foreground',
        startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function startPocketAgentServer(options?: {
  config?: ServerConfig;
  mode?: 'foreground' | 'daemon' | 'autostart';
  printBanner?: boolean;
}): Promise<void> {
  const config = options?.config ?? loadServerConfig();
  const mode = options?.mode ?? 'foreground';
  const printBanner = options?.printBanner ?? mode === 'foreground';
  const ctx = await createPocketAgentApp(config);

  const resolveEffectiveEndpoints = () => resolveLiveEndpoints(config);

  const adminServer = await startAdminIpcServer({
    dataDir: config.dataDir,
    pairingManager: ctx.pairingManager,
    pairApprovalStore: ctx.pairApprovalStore,
    deviceStore: ctx.deviceStore,
    io: ctx.io,
    publicEndpoint: config.publicEndpoint,
    lanEndpoint: config.lanEndpoint,
    resolveEndpoints: resolveEffectiveEndpoints,
  });

  await ctx.app.listen({
    host: config.host,
    port: config.port,
  });

  const meta: ServerRuntimeMeta = {
    pid: process.pid,
    host: config.host,
    port: config.port,
    publicEndpoint: config.explicitPublicEndpoint,
    mode,
    startedAt: Date.now(),
  };
  await fs.mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  await fs.writeFile(getServerPidPath(config.dataDir), `${JSON.stringify(meta, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  const stopLogRotation = startLogRotationTimer(getServerLogPath(config.dataDir));

  if (printBanner && config.lanListen) {
    const live = resolveEffectiveEndpoints();
    const created = await ctx.pairingManager.create();
    const { primaryPairUrl, lanPairUrl } = buildPairUrls({
      primaryEndpoint: live.publicEndpoint,
      lanEndpoint: live.lanEndpoint,
      pairingCode: created.pairingCode,
    });
    const modeLabel = config.devBypassAuth
      ? '免验签调试模式 (DEV_BYPASS_AUTH)'
      : '运行中（同时支持局域网直连与网关转发）';
    console.log(`\n=== Pocket Agent · ${modeLabel} ===`);
    console.log(`  监听地址       : http://${config.host}:${config.port}`);
    if (lanPairUrl) {
      console.log(`  局域网直连扫码 : ${lanPairUrl}`);
      console.log(`  网关公网扫码   : ${primaryPairUrl}`);
    } else {
      console.log(`  一键直扫配对   : ${primaryPairUrl}`);
    }
    console.log(`  6 位配对码     : ${created.pairingCode} (300s 有效，手机发起配对后请另开终端运行 pagt pair 确认)\n`);
    printPairQrCodes({ primaryPairUrl, lanPairUrl });
    console.log('');
  } else {
    ctx.app.log.info(
      `Pocket Agent server listening on http://${config.host}:${config.port} (mode=${mode})`,
    );
  }

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopLogRotation();
    ctx.agentManager.disposeAll();
    adminServer.close();
    const socketPath = getAdminSocketPath(config.dataDir);
    if (!isNamedPipePath(socketPath)) {
      await fs.rm(socketPath, { force: true }).catch(() => undefined);
    }
    const currentMeta = await readServerRuntimeMeta(config.dataDir);
    if (!currentMeta || currentMeta.pid === process.pid) {
      await fs.rm(getServerPidPath(config.dataDir), { force: true }).catch(() => undefined);
    }
    await ctx.io.close();
    await ctx.app.close();
    ctx.deviceStore.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
