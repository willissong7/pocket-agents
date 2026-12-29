import fs from 'node:fs';
import fsp from 'node:fs/promises';

export const DEFAULT_MAX_LOG_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_MAX_LOG_FILES = 5;
export const DEFAULT_ROTATE_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

export interface LogRotationOptions {
  maxBytes?: number;
  maxFiles?: number;
}

export async function rotateLogIfNeeded(
  logPath: string,
  options: LogRotationOptions = {},
): Promise<boolean> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_LOG_BYTES;
  const maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_MAX_LOG_FILES);

  let stat: fs.Stats;
  try {
    stat = await fsp.stat(logPath);
  } catch {
    return false;
  }

  if (stat.size < maxBytes) {
    return false;
  }

  await fsp.rm(`${logPath}.${maxFiles}`, { force: true }).catch(() => undefined);
  for (let i = maxFiles - 1; i >= 1; i -= 1) {
    const src = `${logPath}.${i}`;
    const dst = `${logPath}.${i + 1}`;
    if (fs.existsSync(src)) {
      await fsp.rename(src, dst).catch(() => undefined);
    }
  }

  await fsp.copyFile(logPath, `${logPath}.1`);
  await fsp.truncate(logPath, 0);
  return true;
}

export function startLogRotationTimer(
  logPath: string,
  options: LogRotationOptions & { intervalMs?: number } = {},
): () => void {
  const intervalMs = options.intervalMs ?? DEFAULT_ROTATE_INTERVAL_MS;
  void rotateLogIfNeeded(logPath, options).catch(() => undefined);

  const timer = setInterval(() => {
    void rotateLogIfNeeded(logPath, options).catch(() => undefined);
  }, intervalMs);
  timer.unref();

  return () => clearInterval(timer);
}

export async function readLogTailLines(
  logPath: string,
  maxLines = 80,
  maxReadBytes = 256 * 1024,
): Promise<{ text: string; fileSize: number }> {
  const stat = await fsp.stat(logPath);
  if (stat.size === 0) {
    return { text: '', fileSize: 0 };
  }

  const readSize = Math.min(stat.size, maxReadBytes);
  const startOffset = stat.size - readSize;
  const fh = await fsp.open(logPath, 'r');
  try {
    const buf = Buffer.alloc(readSize);
    const { bytesRead } = await fh.read(buf, 0, readSize, startOffset);
    let raw = buf.subarray(0, bytesRead).toString('utf8');
    if (startOffset > 0) {
      const firstNewline = raw.indexOf('\n');
      if (firstNewline !== -1) {
        raw = raw.slice(firstNewline + 1);
      }
    }
    const lines = raw.split('\n');
    const tail = lines.slice(Math.max(0, lines.length - maxLines)).join('\n');
    return { text: tail, fileSize: stat.size };
  } finally {
    await fh.close();
  }
}

export async function clearLogFile(logPath: string): Promise<boolean> {
  if (!fs.existsSync(logPath)) return false;
  await fsp.truncate(logPath, 0);
  return true;
}
