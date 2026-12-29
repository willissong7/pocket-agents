import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import {
  getServerLogPath,
  getServerPidPath,
  isProcessAlive,
  readServerRuntimeMeta,
  type ServerRuntimeMeta,
} from '../server-runner.js';
import { getAdminSocketPath, isNamedPipePath } from './admin-ipc.js';
import { getAutostartStatus, stopAutostartRuntime } from './autostart.js';
import { clearLogFile, readLogTailLines, rotateLogIfNeeded } from './log-rotator.js';

const execFileAsync = promisify(execFile);

export interface RunningServerStatus {
  running: boolean;
  healthy: boolean;
  meta: ServerRuntimeMeta | null;
}

export async function checkHealthEndpoint(port: number, timeoutMs = 600): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { ok?: unknown; service?: unknown } | null;
    if (!body || body.ok !== true) return false;
    if ('service' in body && body.service !== 'pocket-agent') return false;
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function parseWindowsNetstatListeningPid(
  stdout: string,
  port: number,
  selfPid: number = process.pid,
): number | null {
  const suffix = `:${port}`;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !/^tcp\b/i.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;
    const localAddr = parts[1] ?? '';
    const foreignAddr = parts[2] ?? '';
    const state = parts[3] ?? '';
    const pidToken = parts[parts.length - 1] ?? '';
    if (!localAddr.endsWith(suffix)) continue;
    const isListening =
      /^listening$/i.test(state) ||
      foreignAddr === '0.0.0.0:0' ||
      foreignAddr === '[::]:0' ||
      foreignAddr === '*:*';
    if (!isListening) continue;
    const pid = Number(pidToken);
    if (Number.isInteger(pid) && pid > 0 && pid !== selfPid) {
      return pid;
    }
  }
  return null;
}

async function findListeningPidOnPort(port: number): Promise<number | null> {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('netstat', ['-ano', '-p', 'tcp'], {
        windowsHide: true,
        timeout: 4000,
      });
      return parseWindowsNetstatListeningPid(stdout, port, process.pid);
    } catch {
      return null;
    }
  }
  try {
    const { stdout } = await execFileAsync('lsof', [
      '-nP',
      `-iTCP:${port}`,
      '-sTCP:LISTEN',
      '-t',
    ]);
    for (const line of stdout.split(/\r?\n/)) {
      const pid = Number(line.trim());
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
        return pid;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function terminateProcessTree(pid: number): Promise<void> {
  if (!isProcessAlive(pid)) return;

  if (process.platform === 'win32') {
    try {
      // Kill the entire process tree (/T) so node-pty / conhost child handles release conpty.node immediately
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 5000,
      });
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // ignore if already exited
      }
    }

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      if (!isProcessAlive(pid)) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    // Brief grace window so Windows kernel finishes unmapping native .node DLL locks before immediate reinstall
    await new Promise((r) => setTimeout(r, 350));
    return;
  }

  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }

  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) return;
    await new Promise((r) => setTimeout(r, 150));
  }

  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // ignore
  }
}

async function removeRuntimeFilesIfPidMatches(dataDir: string, expectedPid: number): Promise<void> {
  const current = await readServerRuntimeMeta(dataDir);
  if (!current || current.pid === expectedPid) {
    await fsp.rm(getServerPidPath(dataDir), { force: true }).catch(() => undefined);
    const socketPath = getAdminSocketPath(dataDir);
    if (!isNamedPipePath(socketPath)) {
      await fsp.rm(socketPath, { force: true }).catch(() => undefined);
    }
  }
}

export async function getRunningStatus(
  dataDir: string,
  fallbackPort?: number,
): Promise<RunningServerStatus> {
  const meta = await readServerRuntimeMeta(dataDir);
  if (meta) {
    const alive = isProcessAlive(meta.pid);
    if (alive) {
      const healthy = await checkHealthEndpoint(meta.port);
      return { running: true, healthy, meta };
    }
    await removeRuntimeFilesIfPidMatches(dataDir, meta.pid);
  }

  if (fallbackPort && (await checkHealthEndpoint(fallbackPort, 300))) {
    const detectedPid = await findListeningPidOnPort(fallbackPort);
    const recoveredMeta: ServerRuntimeMeta | null = detectedPid
      ? {
          pid: detectedPid,
          host: '0.0.0.0',
          port: fallbackPort,
          mode: getAutostartStatus().enabled ? 'autostart' : 'daemon',
          startedAt: Date.now(),
        }
      : null;
    return { running: true, healthy: true, meta: recoveredMeta };
  }

  return { running: false, healthy: false, meta: null };
}

export interface StartDaemonOptions {
  homeDir: string;
  dataDir: string;
  port: number;
  host: string;
  publicEndpoint?: string;
  entryScript: string;
  extraArgs?: string[];
}

export async function startDaemon(opts: StartDaemonOptions): Promise<{
  pid: number;
  port: number;
  logPath: string;
}> {
  const existing = await getRunningStatus(opts.dataDir, opts.port);
  if (existing.running && existing.meta) {
    throw new Error(
      `服务已在运行中 (PID=${existing.meta.pid}, 端口=${existing.meta.port}, 模式=${existing.meta.mode})。如需重启请先执行 pagt stop。`,
    );
  }

  await fsp.mkdir(opts.dataDir, { recursive: true, mode: 0o700 });
  const logPath = getServerLogPath(opts.dataDir);
  await rotateLogIfNeeded(logPath).catch(() => undefined);
  const logFd = fs.openSync(logPath, 'a', 0o600);

  const args = [
    ...(opts.extraArgs ?? []),
    opts.entryScript,
    'serve',
    '--daemon-child',
    '-p',
    String(opts.port),
    '--host',
    opts.host,
    ...(opts.publicEndpoint ? ['--public', opts.publicEndpoint] : []),
  ];

  const child = spawn(process.execPath, args, {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      LAN_LISTEN: 'true',
      TRUST_PROXY: 'true',
      PORT: String(opts.port),
      HOST: opts.host,
      PAGT_HOME: opts.homeDir,
      ...(opts.publicEndpoint ? { PUBLIC_ENDPOINT: opts.publicEndpoint } : {}),
    },
  });
  fs.closeSync(logFd);

  if (!child.pid) {
    throw new Error('后台服务进程启动失败（未获取到 PID）');
  }
  child.unref();

  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (!isProcessAlive(child.pid)) {
      throw new Error(`后台服务启动后立即退出，请运行 pagt logs 查看详细错误 (${logPath})`);
    }
    const ok = await checkHealthEndpoint(opts.port, 500);
    if (ok) {
      return { pid: child.pid, port: opts.port, logPath };
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  throw new Error(`后台服务在 6 秒内未就绪，请运行 pagt logs 检查日志 (${logPath})`);
}

export async function stopDaemon(
  dataDir: string,
  fallbackPort?: number,
): Promise<{
  stopped: boolean;
  pid?: number;
  mode?: string;
}> {
  const status = await getRunningStatus(dataDir, fallbackPort);
  if (!status.running) {
    return { stopped: false };
  }

  const pid = status.meta?.pid;
  const mode = status.meta?.mode ?? (getAutostartStatus().enabled ? 'autostart' : 'daemon');

  if (mode === 'autostart' || getAutostartStatus().enabled) {
    await stopAutostartRuntime();
  }

  if (pid) {
    await terminateProcessTree(pid);
    await removeRuntimeFilesIfPidMatches(dataDir, pid);
  }

  // Secondary orphan sweep: if another daemon is still holding the listening port (e.g., stale server.pid), stop it too
  const checkPort = status.meta?.port ?? fallbackPort;
  if (checkPort && (await checkHealthEndpoint(checkPort, 300))) {
    const orphanPid = await findListeningPidOnPort(checkPort);
    if (orphanPid && orphanPid !== pid) {
      await terminateProcessTree(orphanPid);
      await removeRuntimeFilesIfPidMatches(dataDir, orphanPid);
    }
  }

  return { stopped: true, pid, mode };
}

export async function showLogs(
  dataDir: string,
  options: { lines?: number; follow?: boolean; clear?: boolean } = {},
): Promise<void> {
  const logPath = getServerLogPath(dataDir);
  if (options.clear) {
    const cleared = await clearLogFile(logPath);
    console.log(cleared ? `已清空日志文件：${logPath}` : `暂无日志文件：${logPath}`);
    return;
  }

  if (!fs.existsSync(logPath)) {
    console.log(`暂无日志文件：${logPath}`);
    return;
  }

  const maxLines = options.lines ?? 80;
  const { text: tail, fileSize } = await readLogTailLines(logPath, maxLines);
  if (tail.trim().length > 0) {
    process.stdout.write(tail.endsWith('\n') ? tail : `${tail}\n`);
  } else {
    console.log(`日志文件当前为空：${logPath}`);
  }

  if (!options.follow) return;

  console.log(`\n--- 正在实时跟踪日志 (${logPath})，按 Ctrl+C 退出 ---`);
  let offset = fileSize;
  const watcher = fs.watch(logPath, () => {
    void (async () => {
      try {
        const stat = await fsp.stat(logPath);
        if (stat.size < offset) offset = 0;
        if (stat.size === offset) return;
        const fh = await fsp.open(logPath, 'r');
        try {
          const len = stat.size - offset;
          const buf = Buffer.alloc(len);
          const { bytesRead } = await fh.read(buf, 0, len, offset);
          offset += bytesRead;
          if (bytesRead > 0) {
            process.stdout.write(buf.subarray(0, bytesRead).toString('utf8'));
          }
        } finally {
          await fh.close();
        }
      } catch {
        // ignore transient read errors
      }
    })();
  });

  await new Promise<void>((resolve) => {
    const cleanup = () => {
      watcher.close();
      resolve();
    };
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);
  });
}
