import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getTailNewlineOffset,
  readJsonlColdStart,
  readJsonlDelta,
} from './incremental-jsonl.js';

describe('incremental-jsonl', () => {
  it('handles UTF-8 Chinese partial lines, CRLF, and truncation resets cleanly', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-inc-jsonl-'));
    const file = path.join(tmpDir, 'test.jsonl');
    try {
      const line1 = JSON.stringify({ text: '第一行中文消息：你好世界' });
      const line2 = JSON.stringify({ text: '第二行 Windows 换行符测试' });

      // Partial write without trailing newline must not advance offset
      await fs.writeFile(file, line1, 'utf8');
      const d1 = await readJsonlDelta(file, 0);
      expect(d1?.lines).toEqual([]);
      expect(d1?.nextOffset).toBe(0);

      // Complete line 1 + CRLF + partial start of line 2 (cut mid-UTF-8!)
      const partialLine2Buf = Buffer.from(line2, 'utf8').subarray(0, 14);
      await fs.writeFile(
        file,
        Buffer.concat([Buffer.from(`${line1}\r\n`, 'utf8'), partialLine2Buf]),
      );
      const d2 = await readJsonlDelta(file, d1!.nextOffset);
      expect(d2?.lines).toEqual([line1]);
      expect(d2!.nextOffset).toBe(Buffer.byteLength(`${line1}\r\n`, 'utf8'));

      // Append remaining bytes of line 2 + newline -> reads intact UTF-8 line 2
      await fs.writeFile(
        file,
        Buffer.concat([
          Buffer.from(`${line1}\r\n`, 'utf8'),
          Buffer.from(`${line2}\n`, 'utf8'),
        ]),
      );
      const d3 = await readJsonlDelta(file, d2!.nextOffset);
      expect(d3?.lines).toEqual([line2]);

      // No changes -> 0 lines returned
      const d4 = await readJsonlDelta(file, d3!.nextOffset);
      expect(d4?.lines).toEqual([]);
      expect(d4?.nextOffset).toBe(d3!.nextOffset);

      // Truncated/rewritten file -> reset = true & starts from 0
      const line3 = JSON.stringify({ text: '重置后' });
      await fs.writeFile(file, `${line3}\n`, 'utf8');
      const d5 = await readJsonlDelta(file, d4!.nextOffset);
      expect(d5?.reset).toBe(true);
      expect(d5?.lines).toEqual([line3]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('cold-starts >256KB files via head+tail slices and finds tail newline offset', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-inc-big-'));
    const file = path.join(tmpDir, 'big.jsonl');
    try {
      const headLine = JSON.stringify({ kind: 'head', msg: '首页标题' });
      const fillerLine = JSON.stringify({ kind: 'mid', pad: 'x'.repeat(500) });
      const tailLine = JSON.stringify({ kind: 'tail', msg: '最新尾部回复' });
      const midBlock = Array.from({ length: 600 }, () => fillerLine).join('\n');
      await fs.writeFile(file, `${headLine}\n${midBlock}\n${tailLine}\n`, 'utf8');

      const cold = await readJsonlColdStart(file);
      expect(cold).not.toBeNull();
      expect(cold!.headLines[0]).toBe(headLine);
      expect(cold!.tailLines[cold!.tailLines.length - 1]).toBe(tailLine);

      const tailOffset = await getTailNewlineOffset(file);
      expect(tailOffset).toBe(cold!.nextOffset);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('auto-expands tail slice on cold start when a single tail response exceeds 256KB', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-inc-huge-line-'));
    const file = path.join(tmpDir, 'huge-tail.jsonl');
    try {
      const headLine = JSON.stringify({ kind: 'head', msg: '首页' });
      const filler = Array.from({ length: 400 }, () =>
        JSON.stringify({ kind: 'mid', pad: 'm'.repeat(600) }),
      ).join('\n');
      const hugeTailLine = JSON.stringify({
        kind: 'tail',
        content: '第一章到第七章完整内容_' + 'A'.repeat(300 * 1024),
      });
      await fs.writeFile(file, `${headLine}\n${filler}\n${hugeTailLine}\n`, 'utf8');

      const cold = await readJsonlColdStart(file);
      expect(cold).not.toBeNull();
      expect(cold!.headLines[0]).toBe(headLine);
      expect(cold!.tailLines[cold!.tailLines.length - 1]).toBe(hugeTailLine);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
