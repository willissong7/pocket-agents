import fs from 'node:fs/promises';
import path from 'node:path';
import {
  detectLanIpv4,
  loadServerConfig,
  normalizePublicEndpoint,
  type ServerConfig,
} from '../config/env.js';
import { ensureAgentsConfigFile } from '../config/agents-config.js';
import { FileAccessStore } from '../config/file-access.js';
import { DeviceStore, type DeviceRecord } from '../auth/device-store.js';
import { PairingManager } from '../auth/pairing.js';
import { startPocketAgentServer } from '../server-runner.js';
import { sendAdminCommand } from './admin-ipc.js';
import { getRunningStatus, showLogs, startDaemon, stopDaemon } from './daemon.js';
import { disableAutostart, enableAutostart, getAutostartStatus } from './autostart.js';
import {
  buildPairUrls,
  printPairQrCodes,
  waitForInteractivePairApproval,
  type InteractivePairOutcome,
} from './pair-interactive.js';

export interface StartFlagOptions {
  port?: number;
  host?: string;
  publicEndpoint?: string;
  daemon?: boolean;
}

export function loadCliConfig(overrides?: {
  port?: number;
  host?: string;
  publicEndpoint?: string;
}): ServerConfig {
  const normalizedPublic = normalizePublicEndpoint(overrides?.publicEndpoint);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    LAN_LISTEN: 'true',
    TRUST_PROXY: 'true',
    PORT: String(overrides?.port ?? (process.env.PORT || '3100')),
    HOST: overrides?.host ?? (process.env.HOST || '0.0.0.0'),
    ...(normalizedPublic ? { PUBLIC_ENDPOINT: normalizedPublic } : {}),
  };
  return loadServerConfig(env);
}

export function resolveCurrentCliEntry(): string {
  const entry = process.argv[1];
  return entry ? path.resolve(entry) : path.resolve(import.meta.dirname, 'index.js');
}

export async function runPair(options?: {
  noWait?: boolean;
}): Promise<InteractivePairOutcome | null> {
  const config = loadCliConfig();
  const ipcRes = await sendAdminCommand(config.dataDir, { type: 'pair' });

  let pairingCode: string;
  let expiresAt: number;
  const serverRunning = Boolean(ipcRes?.ok && ipcRes.pairingCode && ipcRes.expiresAt);

  if (ipcRes?.ok && ipcRes.pairingCode && ipcRes.expiresAt) {
    pairingCode = ipcRes.pairingCode;
    expiresAt = ipcRes.expiresAt;
  } else {
    const manager = new PairingManager({ dataDir: config.dataDir });
    const created = await manager.create(true);
    pairingCode = created.pairingCode;
    expiresAt = created.expiresAt;
    console.log('[提示] 当前服务未在运行，已保存 120s 临时配对码（下次启动服务生效）。');
  }

  const primaryEndpoint = (ipcRes?.ok && ipcRes.publicEndpoint
    ? ipcRes.publicEndpoint
    : config.publicEndpoint
  ).replace(/\/+$/, '');
  const lanEndpoint = (ipcRes?.ok && ipcRes.lanEndpoint
    ? ipcRes.lanEndpoint
    : config.lanEndpoint
  )?.replace(/\/+$/, '');
  const { primaryPairUrl, lanPairUrl } = buildPairUrls({
    primaryEndpoint,
    lanEndpoint,
    pairingCode,
  });

  console.log('\n=== Pocket Agent · 设备配对二维码 (双向人工审批 · 错 3 次作废) ===\n');
  printPairQrCodes({ primaryPairUrl, lanPairUrl });
  console.log('\n手动输入 / 直连方式:');
  if (lanPairUrl) {
    console.log(`  局域网直连   : ${lanPairUrl}`);
    console.log(`  网关公网     : ${primaryPairUrl}`);
  } else {
    console.log(`  一键扫码链接 : ${primaryPairUrl}`);
  }
  console.log(`  PairingCode  : ${pairingCode}`);
  console.log(`  ExpiresAt    : ${new Date(expiresAt).toLocaleTimeString()}\n`);

  if (serverRunning && !options?.noWait && process.stdin.isTTY && process.stdout.isTTY) {
    return waitForInteractivePairApproval({ dataDir: config.dataDir, expiresAt });
  }
  return null;
}

export async function listPairedDevices(dataDir?: string): Promise<DeviceRecord[]> {
  const config = loadCliConfig();
  const store = new DeviceStore(dataDir ?? config.dataDir);
  try {
    await store.load();
    return store.listDevices();
  } finally {
    store.close();
  }
}

export async function runList(): Promise<void> {
  const devices = await listPairedDevices();
  if (devices.length === 0) {
    console.log('暂无已配对设备。运行 pagt pair 生成配对二维码。');
    return;
  }

  console.log(`\n已配对设备 (${devices.length}):`);
  for (const d of devices) {
    const ipPart = d.lastIp ? `ip=${d.lastIp}` : 'ip=-';
    const uaPart = d.userAgent ? ` | ${d.userAgent}` : '';
    console.log(
      `- ${d.deviceId} | ${d.deviceName}${uaPart} | ${ipPart} | fp=${d.fingerprint} | lastSeen=${new Date(d.lastSeenAt).toLocaleString()}`,
    );
  }
  console.log('');
}

export async function runRevoke(deviceId: string): Promise<void> {
  const config = loadCliConfig();
  const store = new DeviceStore(config.dataDir);
  try {
    await store.load();
    const removed = await store.revokeDevice(deviceId, 'cli_revoke');
    if (!removed) {
      console.error(`未找到设备: ${deviceId}`);
      process.exitCode = 1;
      return;
    }
  } finally {
    store.close();
  }

  const ipcRes = await sendAdminCommand(config.dataDir, { type: 'revoke', deviceId });
  console.log(
    `已吊销设备 ${deviceId}${ipcRes?.ok ? `（已断开 ${ipcRes.disconnected ?? 0} 个活跃连接）` : ''}。`,
  );
}

export async function runRevokeMany(deviceIds: string[]): Promise<number> {
  const config = loadCliConfig();
  const store = new DeviceStore(config.dataDir);
  let removed: string[] = [];
  try {
    await store.load();
    removed = await store.revokeDevices(deviceIds, 'cli_batch_revoke');
  } finally {
    store.close();
  }
  if (removed.length === 0) return 0;

  const ipcRes = await sendAdminCommand(config.dataDir, {
    type: 'revoke',
    deviceIds: removed,
  });
  console.log(
    `已批量吊销 ${removed.length} 台设备${ipcRes?.ok ? `（已断开 ${ipcRes.disconnected ?? 0} 个活跃连接）` : ''}。`,
  );
  return removed.length;
}

export async function runPruneInactive(days: number): Promise<number> {
  const config = loadCliConfig();
  const store = new DeviceStore(config.dataDir);
  let removed: string[] = [];
  try {
    await store.load();
    removed = await store.pruneInactive(days);
  } finally {
    store.close();
  }
  if (removed.length === 0) {
    console.log(`没有超过 ${days} 天未活跃的设备。`);
    return 0;
  }
  const ipcRes = await sendAdminCommand(config.dataDir, {
    type: 'revoke',
    deviceIds: removed,
  });
  console.log(
    `已清理 ${removed.length} 台超过 ${days} 天未活跃的设备${ipcRes?.ok ? `（已断开 ${ipcRes.disconnected ?? 0} 个活跃连接）` : ''}。`,
  );
  return removed.length;
}

export async function runPanic(): Promise<void> {
  const config = loadCliConfig();
  const store = new DeviceStore(config.dataDir);
  let count = 0;
  try {
    await store.load();
    count = await store.clearAll();
  } finally {
    store.close();
  }
  const ipcRes = await sendAdminCommand(config.dataDir, { type: 'panic' });

  console.log(
    `一键熔断已执行：清空 ${count} 台已配对设备${ipcRes?.ok ? `，已断开 ${ipcRes.disconnected ?? 0} 个活跃连接` : ''}。`,
  );
}

export async function runStart(opts: StartFlagOptions): Promise<void> {
  const config = loadCliConfig({
    port: opts.port,
    host: opts.host,
    publicEndpoint: opts.publicEndpoint,
  });

  if (opts.daemon) {
    const res = await startDaemon({
      homeDir: config.homeDir,
      dataDir: config.dataDir,
      port: config.port,
      host: config.host,
      publicEndpoint: config.explicitPublicEndpoint,
      entryScript: resolveCurrentCliEntry(),
    });
    console.log(`Pocket Agent 常驻服务已启动 (PID=${res.pid}, 端口=${res.port})`);
    console.log(`日志文件: ${res.logPath}`);
    await runPair();
    return;
  }

  const existing = await getRunningStatus(config.dataDir, config.port);
  if (existing.running && existing.meta) {
    console.error(
      `服务已在运行中 (PID=${existing.meta.pid}, 端口=${existing.meta.port}, 模式=${existing.meta.mode})。如需重启请先运行 pagt stop。`,
    );
    process.exitCode = 1;
    return;
  }

  await startPocketAgentServer({ config, mode: 'foreground', printBanner: true });
}

export async function runServe(opts: {
  port?: number;
  host?: string;
  publicEndpoint?: string;
  mode: 'daemon' | 'autostart';
}): Promise<void> {
  const config = loadCliConfig({
    port: opts.port,
    host: opts.host,
    publicEndpoint: opts.publicEndpoint,
  });
  await startPocketAgentServer({ config, mode: opts.mode, printBanner: false });
}

export async function runStop(): Promise<void> {
  const config = loadCliConfig();
  const res = await stopDaemon(config.dataDir, config.port);
  if (!res.stopped) {
    console.log('Pocket Agent 当前未在运行。');
    return;
  }
  console.log(
    `已停止 Pocket Agent 服务 (${res.pid ? `PID=${res.pid}, ` : ''}模式=${res.mode ?? 'daemon'})。`,
  );
}

export async function runStatus(): Promise<void> {
  const config = loadCliConfig();
  const running = await getRunningStatus(config.dataDir, config.port);
  const devices = await listPairedDevices(config.dataDir);
  const autostart = getAutostartStatus();
  const lanIp = detectLanIpv4();
  const port = running.meta?.port ?? config.port;

  console.log('\n=== Pocket Agent 运行状态 ===');
  console.log(
    `  服务状态   : ${running.running ? (running.healthy ? '运行中 (健康)' : '运行中 (启动中/异常)') : '未运行'}`,
  );
  if (running.meta) {
    console.log(`  进程 PID   : ${running.meta.pid} (${running.meta.mode})`);
    console.log(`  监听地址   : http://${running.meta.host}:${running.meta.port}`);
  }
  console.log(`  实时局域网 : ${lanIp ? `http://${lanIp}:${port}` : '未检测到物理局域网 IP'}`);
  console.log(`  已绑设备数 : ${devices.length}`);
  console.log(
    `  开机自启   : ${autostart.enabled ? '已开启' : '未开启'} (${autostart.configPath})`,
  );
  console.log(`  主目录     : ${config.homeDir}`);
  console.log(`  配置文件   : ${config.agentsConfigPath}`);
  console.log(`  数据目录   : ${config.dataDir}\n`);
}

export async function runLogs(opts: {
  lines?: number;
  follow?: boolean;
  clear?: boolean;
}): Promise<void> {
  const config = loadCliConfig();
  await showLogs(config.dataDir, opts);
}

export async function runConfig(opts: { init?: boolean; pathOnly?: boolean }): Promise<void> {
  const config = loadCliConfig();
  if (opts.pathOnly) {
    console.log(config.agentsConfigPath);
    return;
  }
  if (opts.init) {
    await ensureAgentsConfigFile(config.agentsConfigPath, true);
    console.log(`已重新初始化白名单配置文件: ${config.agentsConfigPath}`);
    return;
  }
  const ensured = await ensureAgentsConfigFile(config.agentsConfigPath, false);
  const content = await fs.readFile(ensured.path, 'utf8');
  console.log(`配置文件路径: ${ensured.path}${ensured.created ? ' (已自动初始化)' : ''}\n`);
  console.log(content.trim());
}

export async function runConfigFiles(args: string[]): Promise<void> {
  const config = loadCliConfig();
  const fileConfigPath =
    config.fileAccessConfigPath ?? path.join(config.homeDir, 'file-access.json');
  const store = new FileAccessStore(fileConfigPath);
  const sub = args[0] ?? 'list';

  if (sub === 'list') {
    const { config: current, items } = await store.listDirs();
    console.log(`文件阅读白名单配置: ${fileConfigPath}`);
    console.log(
      `说明: 每个会话所属工作区 (cwd) 始终自动允许只读；下方为额外授权目录（修改后即时生效）:\n`,
    );
    if (items.length === 0) {
      console.log('  (暂无额外目录白名单)');
    } else {
      items.forEach((item, idx) => {
        const tag = item.exists ? '✓ 存在' : '⚠ 目录不存在';
        console.log(`  ${idx + 1}. ${item.dir}  [${tag}]`);
      });
    }
    console.log(
      `\n单次文本上限: ${(current.maxTextBytes / (1024 * 1024)).toFixed(1)} MB · 二进制上限: ${(current.maxBinaryBytes / (1024 * 1024)).toFixed(1)} MB`,
    );
    return;
  }

  if (sub === 'add') {
    const target = args.slice(1).join(' ').trim();
    if (!target) {
      console.error('用法: pagt config files add <目录路径>');
      process.exitCode = 1;
      return;
    }
    const res = await store.addDir(target);
    console.log(
      res.added
        ? `✓ 已加入远程文件阅读白名单: ${res.normalizedDir}`
        : `ℹ 目录已在白名单中: ${res.normalizedDir}`,
    );
    return;
  }

  if (sub === 'remove' || sub === 'rm') {
    const target = args.slice(1).join(' ').trim();
    if (!target) {
      console.error('用法: pagt config files remove <目录路径或序号>');
      process.exitCode = 1;
      return;
    }
    const res = await store.removeDir(target);
    if (!res.removedDir) {
      console.error(`未在白名单中找到匹配项: ${target}`);
      process.exitCode = 1;
      return;
    }
    console.log(`✓ 已从白名单移除: ${res.removedDir}`);
    return;
  }

  if (sub === 'clear') {
    await store.clearDirs();
    console.log('✓ 已清空额外文件阅读目录白名单（各会话工作区 cwd 仍自动有效）。');
    return;
  }

  console.error(`未知 files 子命令: ${sub}\n用法: pagt config files [list | add <dir> | remove <dir|序号> | clear]`);
  process.exitCode = 1;
}

export async function runAutostart(
  action: 'on' | 'off' | 'status',
  opts?: StartFlagOptions,
): Promise<void> {
  const config = loadCliConfig({
    port: opts?.port,
    host: opts?.host,
    publicEndpoint: opts?.publicEndpoint,
  });

  if (action === 'status') {
    const st = getAutostartStatus();
    console.log(`开机自启状态: ${st.enabled ? '已开启' : '未开启'}`);
    console.log(`系统配置路径: ${st.configPath}`);
    return;
  }

  if (action === 'off') {
    const st = await disableAutostart();
    await stopDaemon(config.dataDir, config.port).catch(() => undefined);
    console.log(`已关闭开机自启并清理配置 (${st.configPath})。`);
    return;
  }

  const existing = await getRunningStatus(config.dataDir, config.port);
  if (existing.running && existing.meta && existing.meta.mode !== 'autostart') {
    await stopDaemon(config.dataDir, config.port);
  }

  const st = await enableAutostart({
    nodePath: process.execPath,
    entryScript: resolveCurrentCliEntry(),
    homeDir: config.homeDir,
    dataDir: config.dataDir,
    port: config.port,
    host: config.host,
    publicEndpoint: config.explicitPublicEndpoint,
  });
  console.log('已开启用户态开机自启（无需 sudo），重启电脑后将自动在后台拉起。');
  console.log(`系统配置路径: ${st.configPath}`);
}
