import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  FileProbeCandidate,
  FileProbeResultItem,
  FileReadAck,
  FileReadRequest,
  FileViewerKind,
} from '@pocket-agent/shared';
import type { FileAccessStore } from '../config/file-access.js';
import { evaluateFilePath } from './path-guard.js';

const TEXT_CHUNK_HARD_CAP = 262_144;
const BINARY_CHUNK_HARD_CAP = 524_288;
const NUL_SNIFF_BYTES = 8192;

interface FileFormatMeta {
  viewerKind: FileViewerKind;
  language?: string;
  mimeType: string;
}

const CODE_EXT_LANGUAGE: Record<string, string> = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.tsx': 'typescript',
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.ps1': 'powershell',
  '.json': 'json',
  '.jsonc': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.css': 'css',
  '.scss': 'css',
  '.html': 'xml',
  '.htm': 'xml',
  '.xml': 'xml',
  '.sql': 'sql',
  '.diff': 'diff',
  '.patch': 'diff',
  '.ini': 'ini',
  '.toml': 'ini',
  '.conf': 'ini',
  '.env.example': 'ini',
  '.env.sample': 'ini',
  '.env.template': 'ini',
};

const TEXT_EXTS = new Set(['.txt', '.log', '.csv', '.tsv', '.gitignore', '.gitattributes']);

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

export function detectFileFormat(filePath: string): FileFormatMeta {
  const baseName = path.basename(filePath).toLowerCase();
  const ext = path.extname(baseName);

  if (ext === '.md' || ext === '.markdown' || ext === '.mdx') {
    return { viewerKind: 'markdown', language: 'markdown', mimeType: 'text/markdown' };
  }
  if (ext === '.html' || ext === '.htm') {
    return { viewerKind: 'html', language: 'xml', mimeType: 'text/html' };
  }
  if (ext === '.svg') {
    return { viewerKind: 'svg', language: 'xml', mimeType: 'image/svg+xml' };
  }
  if (ext === '.pdf') {
    return { viewerKind: 'pdf', mimeType: 'application/pdf' };
  }
  if (IMAGE_MIME[ext]) {
    return { viewerKind: 'image', mimeType: IMAGE_MIME[ext] };
  }
  if (baseName === 'dockerfile' || baseName.startsWith('dockerfile.')) {
    return { viewerKind: 'code', language: 'dockerfile', mimeType: 'text/plain' };
  }
  if (CODE_EXT_LANGUAGE[ext]) {
    return { viewerKind: 'code', language: CODE_EXT_LANGUAGE[ext], mimeType: 'text/plain' };
  }
  if (TEXT_EXTS.has(ext) || baseName === 'makefile' || baseName === 'license' || baseName === 'readme') {
    return { viewerKind: 'text', mimeType: 'text/plain' };
  }

  return { viewerKind: 'binary', mimeType: 'application/octet-stream' };
}

function isBinaryBuffer(buf: Buffer): boolean {
  const len = Math.min(buf.length, NUL_SNIFF_BYTES);
  for (let i = 0; i < len; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function countNewlines(buf: Buffer): number {
  let count = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0x0a) count += 1;
  }
  return count;
}

async function countLinesBeforeOffset(filePath: string, offset: number): Promise<number> {
  if (offset <= 0) return 1;
  const fh = await fs.open(filePath, 'r');
  try {
    const chunkSize = 65_536;
    const buf = Buffer.allocUnsafe(Math.min(chunkSize, offset));
    let pos = 0;
    let lines = 1;
    while (pos < offset) {
      const toRead = Math.min(chunkSize, offset - pos);
      const { bytesRead } = await fh.read(buf, 0, toRead, pos);
      if (bytesRead <= 0) break;
      lines += countNewlines(buf.subarray(0, bytesRead));
      pos += bytesRead;
    }
    return lines;
  } finally {
    await fh.close();
  }
}

async function resolveLineStartByteOffset(
  filePath: string,
  targetLine: number,
  fileSize: number,
): Promise<{ byteOffset: number; startLineNumber: number }> {
  if (targetLine <= 1) return { byteOffset: 0, startLineNumber: 1 };

  // Load up to ~80 lines before targetLine so user sees ample context around the anchor
  const contextStartLine = Math.max(1, targetLine - 80);
  if (contextStartLine <= 1) return { byteOffset: 0, startLineNumber: 1 };

  const fh = await fs.open(filePath, 'r');
  try {
    const chunkSize = 65_536;
    const buf = Buffer.allocUnsafe(chunkSize);
    let pos = 0;
    let currentLine = 1;

    while (pos < fileSize) {
      const { bytesRead } = await fh.read(buf, 0, chunkSize, pos);
      if (bytesRead <= 0) break;
      for (let i = 0; i < bytesRead; i += 1) {
        if (buf[i] === 0x0a) {
          currentLine += 1;
          if (currentLine >= contextStartLine) {
            return {
              byteOffset: pos + i + 1,
              startLineNumber: currentLine,
            };
          }
        }
      }
      pos += bytesRead;
    }

    return { byteOffset: 0, startLineNumber: 1 };
  } finally {
    await fh.close();
  }
}

async function readByteSlice(
  filePath: string,
  byteOffset: number,
  maxBytes: number,
): Promise<{ buffer: Buffer; bytesRead: number }> {
  const fh = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await fh.read(buf, 0, maxBytes, byteOffset);
    return { buffer: buf.subarray(0, bytesRead), bytesRead };
  } finally {
    await fh.close();
  }
}

function alignUtf8Slice(buf: Buffer, hasMore: boolean): { text: string; validBytes: number } {
  if (buf.length === 0) return { text: '', validBytes: 0 };

  let end = buf.length;
  // Trim trailing incomplete UTF-8 multi-byte sequence when slicing mid-file
  if (hasMore) {
    let probe = Math.max(0, end - 4);
    while (probe < end) {
      const b = buf[probe]!;
      let seqLen = 1;
      if ((b & 0x80) === 0) seqLen = 1;
      else if ((b & 0xe0) === 0xc0) seqLen = 2;
      else if ((b & 0xf0) === 0xe0) seqLen = 3;
      else if ((b & 0xf8) === 0xf0) seqLen = 4;
      if (probe + seqLen > end) {
        end = probe;
        break;
      }
      probe += seqLen;
    }

    // Prefer snapping backward to last newline so we don't split a code line in half
    const lastNl = buf.subarray(0, end).lastIndexOf(0x0a);
    if (lastNl > 0 && end - lastNl < 8192) {
      end = lastNl + 1;
    }
  }

  return {
    text: buf.subarray(0, end).toString('utf8'),
    validBytes: end,
  };
}

export class FileViewerService {
  constructor(private readonly fileAccessStore: FileAccessStore) {}

  async probeFiles(
    sessionCwd: string | undefined,
    candidates: FileProbeCandidate[],
  ): Promise<FileProbeResultItem[]> {
    const config = await this.fileAccessStore.load();
    const results: FileProbeResultItem[] = [];

    for (const candidate of candidates) {
      let validatedBase: string | undefined;
      if (candidate.baseFilePath) {
        const baseCheck = await evaluateFilePath({
          rawRef: candidate.baseFilePath,
          sessionCwd,
          allowedDirs: config.allowedDirs,
          extraDenyGlobs: config.extraDenyGlobs,
        });
        if (baseCheck.status === 'ok') {
          validatedBase = baseCheck.resolvedPath;
        }
      }

      const evaluated = await evaluateFilePath({
        rawRef: candidate.rawRef,
        sessionCwd,
        allowedDirs: config.allowedDirs,
        extraDenyGlobs: config.extraDenyGlobs,
        baseFilePath: validatedBase,
      });

      if (evaluated.status !== 'ok') {
        // Prevent untrusted inline_code heuristics from leaking filesystem layout
        if (candidate.source === 'inline_code') {
          results.push({
            rawRef: candidate.rawRef,
            status: evaluated.status,
          });
        } else {
          results.push({
            rawRef: candidate.rawRef,
            status: evaluated.status,
            fileName: evaluated.fileName,
            resolvedPath: evaluated.resolvedPath,
            lineStart: evaluated.lineStart,
            lineEnd: evaluated.lineEnd,
            suggestedAllowDir:
              candidate.source === 'explicit_uri' ? evaluated.suggestedAllowDir : undefined,
            reason: evaluated.reason,
          });
        }
        continue;
      }

      const format = detectFileFormat(evaluated.resolvedPath!);
      const sizeBytes = evaluated.sizeBytes ?? 0;
      const isBinaryAsset =
        format.viewerKind === 'image' || format.viewerKind === 'pdf';

      if (isBinaryAsset && sizeBytes > config.maxBinaryBytes) {
        results.push({
          rawRef: candidate.rawRef,
          status: 'too_large',
          fileName: evaluated.fileName,
          resolvedPath: evaluated.resolvedPath,
          viewerKind: format.viewerKind,
          sizeBytes,
          reason: `文件体积 (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB) 超过移动端二进制预览上限 (${(config.maxBinaryBytes / (1024 * 1024)).toFixed(1)} MB)`,
        });
        continue;
      }

      results.push({
        rawRef: candidate.rawRef,
        status: 'ok',
        fileName: evaluated.fileName,
        resolvedPath: evaluated.resolvedPath,
        viewerKind: format.viewerKind,
        language: format.language,
        sizeBytes,
        lineStart: evaluated.lineStart,
        lineEnd: evaluated.lineEnd,
      });
    }

    return results;
  }

  async readFile(sessionCwd: string | undefined, req: FileReadRequest): Promise<FileReadAck> {
    const config = await this.fileAccessStore.load();

    let validatedBase: string | undefined;
    if (req.baseFilePath) {
      const baseCheck = await evaluateFilePath({
        rawRef: req.baseFilePath,
        sessionCwd,
        allowedDirs: config.allowedDirs,
        extraDenyGlobs: config.extraDenyGlobs,
      });
      if (baseCheck.status === 'ok') {
        validatedBase = baseCheck.resolvedPath;
      }
    }

    const evaluated = await evaluateFilePath({
      rawRef: req.rawRef,
      sessionCwd,
      allowedDirs: config.allowedDirs,
      extraDenyGlobs: config.extraDenyGlobs,
      baseFilePath: validatedBase,
    });

    if (evaluated.status !== 'ok' || !evaluated.resolvedPath) {
      return {
        ok: false,
        status: evaluated.status,
        reason: evaluated.reason,
        suggestedAllowDir: evaluated.suggestedAllowDir,
      };
    }

    const filePath = evaluated.resolvedPath;
    const fileName = evaluated.fileName ?? path.basename(filePath);
    const extension = path.extname(fileName).toLowerCase();
    const sizeBytes = evaluated.sizeBytes ?? 0;
    const mtimeMs = evaluated.mtimeMs ?? Date.now();
    let format = detectFileFormat(filePath);

    try {
      // Sniff unknown extensions with initial 8 KB so extensionless text files (e.g. README, config) preview cleanly
      if (format.viewerKind === 'binary' && sizeBytes > 0) {
        const sniff = await readByteSlice(filePath, 0, Math.min(NUL_SNIFF_BYTES, sizeBytes));
        if (!isBinaryBuffer(sniff.buffer)) {
          format = { viewerKind: 'text', mimeType: 'text/plain' };
        }
      } else if (format.viewerKind === 'binary' && sizeBytes === 0) {
        format = { viewerKind: 'text', mimeType: 'text/plain' };
      }

      const isBinaryKind =
        format.viewerKind === 'image' ||
        format.viewerKind === 'pdf' ||
        format.viewerKind === 'binary';

      if (isBinaryKind) {
        if (sizeBytes > config.maxBinaryBytes) {
          return {
            ok: false,
            status: 'too_large',
            reason: `文件体积 (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB) 超过移动端预览上限 (${(config.maxBinaryBytes / (1024 * 1024)).toFixed(1)} MB)`,
          };
        }

        const chunkCap = Math.min(req.maxBytes, BINARY_CHUNK_HARD_CAP);
        const offset = Math.min(req.byteOffset, sizeBytes);
        const { buffer, bytesRead } = await readByteSlice(filePath, offset, chunkCap);
        const hasMore = offset + bytesRead < sizeBytes;

        return {
          ok: true,
          status: 'ok',
          file: {
            resolvedPath: filePath,
            fileName,
            extension,
            viewerKind: format.viewerKind,
            language: format.language,
            mimeType: format.mimeType,
            sizeBytes,
            mtimeMs,
            lineStart: evaluated.lineStart,
            lineEnd: evaluated.lineEnd,
            base64Content: buffer.toString('base64'),
            byteOffset: offset,
            chunkBytes: bytesRead,
            hasMore,
            nextByteOffset: hasMore ? offset + bytesRead : undefined,
          },
        };
      }

      // SVG can serve both Base64/render and raw XML text cleanly when within text limit
      const textCap = Math.min(req.maxBytes, TEXT_CHUNK_HARD_CAP);
      let startByte = Math.min(req.byteOffset, sizeBytes);
      let startLineNumber = 1;
      const targetAnchorLine = req.targetLine ?? evaluated.lineStart;

      if (
        req.mode !== 'chunk' &&
        req.byteOffset === 0 &&
        sizeBytes > textCap &&
        targetAnchorLine &&
        targetAnchorLine > 1
      ) {
        const located = await resolveLineStartByteOffset(filePath, targetAnchorLine, sizeBytes);
        startByte = located.byteOffset;
        startLineNumber = located.startLineNumber;
      } else if (startByte > 0) {
        startLineNumber = await countLinesBeforeOffset(filePath, startByte);
      }

      const { buffer, bytesRead } = await readByteSlice(filePath, startByte, textCap);
      const rawHasMore = startByte + bytesRead < sizeBytes;
      const { text, validBytes } = alignUtf8Slice(buffer, rawHasMore);
      const hasMore = startByte + validBytes < sizeBytes;

      return {
        ok: true,
        status: 'ok',
        file: {
          resolvedPath: filePath,
          fileName,
          extension,
          viewerKind: format.viewerKind,
          language: format.language,
          mimeType: format.mimeType,
          sizeBytes,
          mtimeMs,
          lineStart: evaluated.lineStart,
          lineEnd: evaluated.lineEnd,
          textContent: text,
          startLineNumber,
          ...(format.viewerKind === 'svg' && sizeBytes <= config.maxBinaryBytes
            ? { base64Content: buffer.subarray(0, validBytes).toString('base64') }
            : {}),
          byteOffset: startByte,
          chunkBytes: validBytes,
          hasMore,
          nextByteOffset: hasMore ? startByte + validBytes : undefined,
          truncated: hasMore || startByte > 0,
        },
      };
    } catch (err) {
      return {
        ok: false,
        status: 'read_error',
        reason: err instanceof Error ? err.message : '读取宿主机文件失败',
      };
    }
  }
}
