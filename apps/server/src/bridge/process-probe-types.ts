import type { ExternalSessionProvider } from '@pocket-agent/shared';

export interface DetectedProcess {
  pid: number;
  ppid: number;
  provider: ExternalSessionProvider;
  tty: string;
  cwd?: string;
  resumeSessionId?: string;
  /** OS 句柄层面持有的活跃会话 ID（按精确度排序），用于优先绑定真正打开的会话 */
  openSessionIds?: string[];
}

export interface ProcessOsDetails {
  cwdByPid: Map<number, string>;
  openSessionIdsByPid: Map<number, string[]>;
}

export interface ProcessProbeSnapshot {
  externalByProvider: Record<ExternalSessionProvider, number>;
  processes: DetectedProcess[];
}

export interface RawProcessRow {
  pid: number;
  ppid: number;
  tty: string;
  comm: string;
  args: string;
}

export type CommandRunner = (file: string, args: string[]) => Promise<string>;

/**
 * 跨平台进程探测策略接口：
 * - POSIX（macOS / Linux）：ps + lsof
 * - Windows（win32）：PowerShell Get-CimInstance Win32_Process
 */
export interface IProcessProbeStrategy {
  readonly name: 'posix' | 'win32';
  listRawProcesses(runner: CommandRunner): Promise<RawProcessRow[]>;
  resolveProcessCwds(runner: CommandRunner, pids: number[]): Promise<Map<number, string>>;
  resolveProcessDetails?(runner: CommandRunner, pids: number[]): Promise<ProcessOsDetails>;
}

/**
 * 拆分命令行参数（兼容带空格的双引号路径，如 `"C:\Program Files\nodejs\node.exe" ...`）。
 */
export function tokenizeCommandLine(args: string): string[] {
  const tokens: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(args)) !== null) {
    const token = match[1] ?? match[2] ?? match[3] ?? '';
    if (token) tokens.push(token);
  }
  return tokens;
}

/**
 * 提取跨平台可执行文件名（兼容 `/` 与 `\` 分隔符，并剥离 Windows `.exe/.cmd/.bat/.ps1` 后缀）。
 */
export function normalizeExecutableBaseName(token: string): string {
  const trimmed = token.trim().replace(/^['"]|['"]$/g, '');
  const lastSlash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const base = (lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed).toLowerCase();
  return base.replace(/\.(exe|cmd|bat|ps1|mjs|cjs|js)$/i, '');
}

export function classifyProvider(comm: string, args: string): ExternalSessionProvider | null {
  const tokens = tokenizeCommandLine(args);
  const cmdBase = normalizeExecutableBaseName(comm);
  const firstBase = tokens[0] ? normalizeExecutableBaseName(tokens[0]) : '';
  const isWrapper =
    firstBase === 'node' ||
    firstBase === 'env' ||
    firstBase === 'cmd' ||
    firstBase === 'powershell' ||
    firstBase === 'pwsh';
  const secondBase = tokens[1] ? normalizeExecutableBaseName(tokens[1]) : '';
  const exe = isWrapper ? secondBase || firstBase : firstBase || cmdBase;

  if (exe === 'agy' || cmdBase === 'agy') {
    return 'agy';
  }
  if (exe === 'claude' || cmdBase === 'claude') {
    return 'claude';
  }
  if (exe === 'opencode' || cmdBase === 'opencode') {
    return 'opencode';
  }
  if (exe === 'pi' || cmdBase === 'pi') {
    return 'pi';
  }
  if (exe === 'codex' || cmdBase === 'codex') {
    // Exclude Desktop / VSCode background app-server helper daemons
    if (
      tokens.some((t) => normalizeExecutableBaseName(t) === 'app-server') ||
      args.includes('daemon pid-update-loop')
    ) {
      return null;
    }
    return 'codex';
  }
  return null;
}

export function extractResumeSessionId(args: string): string | undefined {
  const match =
    /(?:^|\s)(?:--resume|resume|--session|--conversation|-s)\s+([0-9a-f]{8}-[0-9a-f-]{12,}|[a-zA-Z0-9._-]{8,})(?:\s|$)/i.exec(
      args,
    );
  return match?.[1];
}
