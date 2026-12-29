import fs from 'node:fs/promises';

const FULL_READ_THRESHOLD_BYTES = 256 * 1024;
const HEAD_SLICE_BYTES = 64 * 1024;
const TAIL_SLICE_BYTES = 256 * 1024;
const MAX_TAIL_SLICE_BYTES = 1024 * 1024;

export interface JsonlColdStartResult {
  headLines: string[];
  tailLines: string[];
  nextOffset: number;
  size: number;
  mtimeMs: number;
}

export interface JsonlDeltaResult {
  lines: string[];
  nextOffset: number;
  size: number;
  mtimeMs: number;
  reset: boolean;
}

async function readExactRange(
  handle: fs.FileHandle,
  start: number,
  length: number,
): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buf, filled, length - filled, start + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return filled === length ? buf : buf.subarray(0, filled);
}

function splitUtf8Lines(buf: Buffer): string[] {
  if (buf.length === 0) return [];
  return buf
    .toString('utf8')
    .split('\n')
    .map((line) => line.replace(/\r$/, '').trim())
    .filter((line) => line.length > 0);
}

/**
 * 首次冷启动读取 JSONL：
 * - <= 256KB 全量按完整换行截断读取；
 * - > 256KB 仅读取头部 64KB（提取 meta/title/cwd）+ 尾部 128KB（提取最新卡片与摘要），
 *   并返回文件末尾最后一个完整 `\n` 的字节偏移量，避免大文件阻塞主线程。
 */
export async function readJsonlColdStart(filePath: string): Promise<JsonlColdStartResult | null> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return null;
  }
  if (stat.size <= 0) {
    return {
      headLines: [],
      tailLines: [],
      nextOffset: 0,
      size: 0,
      mtimeMs: stat.mtimeMs,
    };
  }

  const handle = await fs.open(filePath, 'r');
  try {
    if (stat.size <= FULL_READ_THRESHOLD_BYTES) {
      const buf = await readExactRange(handle, 0, stat.size);
      const lastNl = buf.lastIndexOf(0x0a);
      if (lastNl === -1) {
        return {
          headLines: [],
          tailLines: [],
          nextOffset: 0,
          size: stat.size,
          mtimeMs: stat.mtimeMs,
        };
      }
      return {
        headLines: splitUtf8Lines(buf.subarray(0, lastNl)),
        tailLines: [],
        nextOffset: lastNl + 1,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      };
    }

    const headLen = Math.min(HEAD_SLICE_BYTES, stat.size);
    const headBuf = await readExactRange(handle, 0, headLen);
    const headLastNl = headBuf.lastIndexOf(0x0a);
    const headLines = headLastNl >= 0 ? splitUtf8Lines(headBuf.subarray(0, headLastNl)) : [];

    const headEndOffset = headLastNl >= 0 ? headLastNl + 1 : 0;
    let tailWindow = TAIL_SLICE_BYTES;
    let tailLines: string[] = [];
    let nextOffset = headEndOffset;

    while (tailWindow <= MAX_TAIL_SLICE_BYTES) {
      const tailStart = Math.max(headEndOffset, stat.size - tailWindow);
      const tailLen = stat.size - tailStart;
      if (tailLen <= 0) break;

      const tailBuf = await readExactRange(handle, tailStart, tailLen);
      const tailLastNl = tailBuf.lastIndexOf(0x0a);
      if (tailLastNl < 0) {
        if (tailStart <= headEndOffset || tailWindow >= MAX_TAIL_SLICE_BYTES) break;
        tailWindow = Math.min(MAX_TAIL_SLICE_BYTES, tailWindow * 2);
        continue;
      }

      nextOffset = tailStart + tailLastNl + 1;
      if (tailStart === headEndOffset) {
        tailLines = splitUtf8Lines(tailBuf.subarray(0, tailLastNl));
        break;
      }

      const tailFirstNl = tailBuf.indexOf(0x0a);
      if (tailFirstNl >= 0 && tailLastNl > tailFirstNl) {
        tailLines = splitUtf8Lines(tailBuf.subarray(tailFirstNl + 1, tailLastNl));
        break;
      }

      // 尾部单行超长（跨越整个 tailWindow），自动扩窗重试避免丢弃完整回复
      if (tailWindow >= MAX_TAIL_SLICE_BYTES) break;
      tailWindow = Math.min(MAX_TAIL_SLICE_BYTES, tailWindow * 2);
    }

    return {
      headLines,
      tailLines,
      nextOffset,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  } finally {
    await handle.close();
  }
}

/**
 * 基于字节偏移量增量读取文件新增完整行；若文件缩小（被截断/重写）自动重置从 0 重读。
 */
export async function readJsonlDelta(
  filePath: string,
  fromOffset: number,
): Promise<JsonlDeltaResult | null> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return null;
  }

  let reset = false;
  let startOffset = fromOffset;
  if (stat.size < fromOffset) {
    reset = true;
    startOffset = 0;
  }

  if (stat.size === startOffset) {
    return {
      lines: [],
      nextOffset: startOffset,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      reset,
    };
  }

  const handle = await fs.open(filePath, 'r');
  try {
    if (reset && stat.size > FULL_READ_THRESHOLD_BYTES) {
      await handle.close();
      const cold = await readJsonlColdStart(filePath);
      if (!cold) return null;
      return {
        lines: [...cold.headLines, ...cold.tailLines],
        nextOffset: cold.nextOffset,
        size: cold.size,
        mtimeMs: cold.mtimeMs,
        reset: true,
      };
    }

    const deltaBuf = await readExactRange(handle, startOffset, stat.size - startOffset);
    const lastNl = deltaBuf.lastIndexOf(0x0a);
    if (lastNl === -1) {
      return {
        lines: [],
        nextOffset: startOffset,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        reset,
      };
    }

    return {
      lines: splitUtf8Lines(deltaBuf.subarray(0, lastNl)),
      nextOffset: startOffset + lastNl + 1,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      reset,
    };
  } finally {
    await handle.close();
  }
}

/**
 * 跳过已有历史时，快速定位文件最后一个完整 `\n` 的字节位置（避免全量读盘）。
 */
export async function getTailNewlineOffset(filePath: string): Promise<number | null> {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    return null;
  }
  if (stat.size <= 0) return 0;

  const handle = await fs.open(filePath, 'r');
  try {
    const start = Math.max(0, stat.size - TAIL_SLICE_BYTES);
    const tailBuf = await readExactRange(handle, start, stat.size - start);
    const lastNl = tailBuf.lastIndexOf(0x0a);
    if (lastNl >= 0) {
      return start + lastNl + 1;
    }
    return 0;
  } finally {
    await handle.close();
  }
}
