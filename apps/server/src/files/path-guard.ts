import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FileProbeStatus } from '@pocket-agent/shared';

export interface ParsedFileRef {
  rawPath: string;
  isUri: boolean;
  lineStart?: number;
  lineEnd?: number;
  col?: number;
  invalidReason?: string;
}

const HASH_ANCHOR_RE = /#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i;
const COLON_ANCHOR_RE = /:(\d+)(?::(\d+)|-(\d+))?$/;

const SENSITIVE_EXACT_NAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  '.pgpass',
  '.my.cnf',
]);

const ENV_ALLOW_EXACT = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
]);

const SENSITIVE_EXTS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore']);
const SENSITIVE_SSH_NAMES = /^(?:id_rsa|id_ed25519|id_ecdsa|id_dsa)(?:\..+)?$/i;
const SENSITIVE_PATH_SEGMENTS_RE =
  /(?:^|\/)\.git\/(?:config|credentials)$|(?:^|\/)\.(?:ssh|aws|gnupg|kube)\//i;

function parseAnchorSuffix(input: string): {
  clean: string;
  lineStart?: number;
  lineEnd?: number;
  col?: number;
} {
  let clean = input.trim();
  let lineStart: number | undefined;
  let lineEnd: number | undefined;
  let col: number | undefined;

  const hashMatch = HASH_ANCHOR_RE.exec(clean);
  if (hashMatch) {
    lineStart = Number(hashMatch[1]);
    if (hashMatch[2]) {
      const parsedEnd = Number(hashMatch[2]);
      lineEnd = parsedEnd >= lineStart ? parsedEnd : lineStart;
    }
    clean = clean.slice(0, hashMatch.index);
    return { clean, lineStart, lineEnd };
  }

  // Strip optional trailing :line or :line:col / :line-lineEnd (avoid stripping C:\)
  const colonMatch = COLON_ANCHOR_RE.exec(clean);
  if (colonMatch && colonMatch.index > 1) {
    lineStart = Number(colonMatch[1]);
    if (colonMatch[2]) {
      col = Number(colonMatch[2]);
    } else if (colonMatch[3]) {
      const parsedEnd = Number(colonMatch[3]);
      lineEnd = parsedEnd >= lineStart ? parsedEnd : lineStart;
    }
    clean = clean.slice(0, colonMatch.index);
  }

  return { clean, lineStart, lineEnd, col };
}

export function parseFileReference(rawRef: string): ParsedFileRef {
  const trimmed = rawRef.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { rawPath: '', isUri: false, invalidReason: '路径为空或包含非法空字节' };
  }

  // Reject remote URLs outright
  if (/^(?:https?|ws|wss|mailto|tel):/i.test(trimmed)) {
    return { rawPath: '', isUri: false, invalidReason: '非本地文件路径' };
  }

  const isFileUri = /^file:\/\//i.test(trimmed);
  if (isFileUri) {
    try {
      const url = new URL(trimmed);
      let lineStart: number | undefined;
      let lineEnd: number | undefined;
      if (url.hash) {
        const hashRes = parseAnchorSuffix(`dummy${url.hash}`);
        lineStart = hashRes.lineStart;
        lineEnd = hashRes.lineEnd;
      }
      url.hash = '';
      url.search = '';
      const fsPath =
        process.platform === 'win32'
          ? fileURLToPath(url)
          : decodeURIComponent(url.pathname);
      if (!fsPath || fsPath.includes('\0')) {
        return { rawPath: '', isUri: true, invalidReason: '无效的 file:// URI 路径' };
      }
      const colonRes = parseAnchorSuffix(fsPath);
      return {
        rawPath: colonRes.clean,
        isUri: true,
        lineStart: lineStart ?? colonRes.lineStart,
        lineEnd: lineEnd ?? colonRes.lineEnd,
        col: colonRes.col,
      };
    } catch {
      return { rawPath: '', isUri: true, invalidReason: '无法解析 file:// 链接' };
    }
  }

  const { clean, lineStart, lineEnd, col } = parseAnchorSuffix(trimmed);
  if (!clean || clean.includes('\0')) {
    return { rawPath: '', isUri: false, invalidReason: '路径为空或包含非法字符' };
  }

  return {
    rawPath: clean,
    isUri: false,
    lineStart,
    lineEnd,
    col,
  };
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

export function isSensitivePath(realTarget: string, extraDenyGlobs: string[] = []): boolean {
  const posixPath = realTarget.replace(/\\/g, '/');
  const base = path.posix.basename(posixPath).toLowerCase();
  const ext = path.posix.extname(base);

  if (SENSITIVE_PATH_SEGMENTS_RE.test(posixPath)) {
    return true;
  }
  if (SENSITIVE_EXACT_NAMES.has(base)) {
    return true;
  }
  if (base.startsWith('.env.') && !ENV_ALLOW_EXACT.has(base)) {
    return true;
  }
  if (SENSITIVE_EXTS.has(ext) || SENSITIVE_SSH_NAMES.test(base)) {
    return true;
  }

  for (const rawGlob of extraDenyGlobs) {
    const glob = rawGlob.trim();
    if (!glob) continue;
    const rx = globToRegExp(glob);
    if (rx.test(base) || rx.test(posixPath)) {
      return true;
    }
  }

  return false;
}

export interface EvaluatedPathResult {
  status: FileProbeStatus;
  resolvedPath?: string;
  fileName?: string;
  sizeBytes?: number;
  mtimeMs?: number;
  lineStart?: number;
  lineEnd?: number;
  suggestedAllowDir?: string;
  reason?: string;
}

async function resolveRealRoots(rawRoots: Array<string | undefined>): Promise<string[]> {
  const seen = new Set<string>();
  const realRoots: string[] = [];

  for (const root of rawRoots) {
    if (!root) continue;
    try {
      const real = await fs.realpath(path.resolve(root));
      if (!seen.has(real)) {
        seen.add(real);
        realRoots.push(real);
      }
    } catch {
      // Skip non-existent configured roots safely
    }
  }

  return realRoots;
}

function isInsideAnyRoot(realTarget: string, realRoots: string[]): boolean {
  return realRoots.some((root) => {
    if (realTarget === root) return true;
    const withSep = root.endsWith(path.sep) ? root : root + path.sep;
    return realTarget.startsWith(withSep);
  });
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch {
    return false;
  }
}

export async function evaluateFilePath(params: {
  rawRef: string;
  sessionCwd?: string;
  allowedDirs: string[];
  extraDenyGlobs?: string[];
  baseFilePath?: string;
}): Promise<EvaluatedPathResult> {
  const parsed = parseFileReference(params.rawRef);
  if (parsed.invalidReason || !parsed.rawPath) {
    return {
      status: 'invalid_path',
      reason: parsed.invalidReason ?? '无效的文件路径',
    };
  }

  const candidatePaths: string[] = [];
  if (path.isAbsolute(parsed.rawPath)) {
    candidatePaths.push(path.normalize(parsed.rawPath));
  } else {
    if (params.baseFilePath) {
      candidatePaths.push(path.resolve(path.dirname(params.baseFilePath), parsed.rawPath));
    }
    if (params.sessionCwd) {
      const cwdCandidate = path.resolve(params.sessionCwd, parsed.rawPath);
      if (!candidatePaths.includes(cwdCandidate)) {
        candidatePaths.push(cwdCandidate);
      }
    }
    if (candidatePaths.length === 0) {
      return {
        status: 'outside_whitelist',
        reason: '当前会话缺少工作区基准目录，无法解析相对路径',
      };
    }
  }

  let chosenCandidate: string | undefined;
  for (const candidate of candidatePaths) {
    if (await pathExists(candidate)) {
      chosenCandidate = candidate;
      break;
    }
  }
  if (!chosenCandidate) {
    return {
      status: 'not_found',
      resolvedPath: candidatePaths[0],
      fileName: path.basename(candidatePaths[0] ?? parsed.rawPath),
      lineStart: parsed.lineStart,
      lineEnd: parsed.lineEnd,
      reason: '目标文件不存在或已被移动',
    };
  }

  let realTarget: string;
  let stat;
  try {
    realTarget = await fs.realpath(chosenCandidate);
    stat = await fs.stat(realTarget);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EACCES' || code === 'EPERM') {
      return {
        status: 'outside_whitelist',
        resolvedPath: chosenCandidate,
        fileName: path.basename(chosenCandidate),
        reason: '宿主机系统权限拒绝访问该路径',
      };
    }
    return {
      status: 'not_found',
      resolvedPath: chosenCandidate,
      fileName: path.basename(chosenCandidate),
      lineStart: parsed.lineStart,
      lineEnd: parsed.lineEnd,
      reason: '目标文件不存在或软链接目标无效',
    };
  }

  if (!stat.isFile()) {
    return {
      status: 'not_a_file',
      resolvedPath: realTarget,
      fileName: path.basename(realTarget),
      reason: '目标路径是目录或特殊设备文件，而非普通文件',
    };
  }

  const realRoots = await resolveRealRoots([params.sessionCwd, ...params.allowedDirs]);
  if (!isInsideAnyRoot(realTarget, realRoots)) {
    return {
      status: 'outside_whitelist',
      resolvedPath: realTarget,
      fileName: path.basename(realTarget),
      suggestedAllowDir: path.dirname(realTarget),
      lineStart: parsed.lineStart,
      lineEnd: parsed.lineEnd,
      reason: '该文件位于当前会话工作区与 CLI 文件白名单之外',
    };
  }

  if (isSensitivePath(realTarget, params.extraDenyGlobs)) {
    return {
      status: 'sensitive_blocked',
      resolvedPath: realTarget,
      fileName: path.basename(realTarget),
      lineStart: parsed.lineStart,
      lineEnd: parsed.lineEnd,
      reason: '命中宿主机敏感凭据文件保护黑名单，默认禁止远程读取',
    };
  }

  return {
    status: 'ok',
    resolvedPath: realTarget,
    fileName: path.basename(realTarget),
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs,
    lineStart: parsed.lineStart,
    lineEnd: parsed.lineEnd,
  };
}
