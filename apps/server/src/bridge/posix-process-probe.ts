import {
  classifyProvider,
  extractResumeSessionId,
  type CommandRunner,
  type DetectedProcess,
  type IProcessProbeStrategy,
  type ProcessOsDetails,
  type RawProcessRow,
} from './process-probe-types.js';

export function parsePsRawRows(stdout: string): RawProcessRow[] {
  const rows: RawProcessRow[] = [];
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\s\S]+)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue;
    rows.push({
      pid,
      ppid,
      tty: match[3] ?? '??',
      comm: match[4] ?? '',
      args: match[5] ?? '',
    });
  }
  return rows;
}

export function parsePsOutput(stdout: string): Omit<DetectedProcess, 'cwd'>[] {
  const results: Omit<DetectedProcess, 'cwd'>[] = [];
  for (const row of parsePsRawRows(stdout)) {
    const provider = classifyProvider(row.comm, row.args);
    if (!provider) continue;
    results.push({
      pid: row.pid,
      ppid: row.ppid,
      tty: row.tty,
      provider,
      resumeSessionId: extractResumeSessionId(row.args),
    });
  }
  return results;
}

const AGY_CONVERSATION_DB_RE = /[/\\]conversations[/\\]([0-9a-f]{8}-[0-9a-f-]{12,})\.db(?:-wal|-shm)?$/i;
const CLAUDE_JSONL_RE = /[/\\]\.claude[/\\]projects[/\\][^/\\]+[/\\]([0-9a-f]{8}-[0-9a-f-]{12,})\.jsonl$/i;
const CODEX_ROLLOUT_RE = /[/\\]sessions[/\\].*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const AGY_BRAIN_DIR_RE = /[/\\]brain[/\\]([0-9a-f]{8}-[0-9a-f-]{12,})(?:[/\\]|$)/i;

export function parseLsofProcessDetails(stdout: string): ProcessOsDetails {
  const cwdByPid = new Map<number, string>();
  const tier1ByPid = new Map<number, string[]>();
  const tier2ByPid = new Map<number, string[]>();

  const pushUnique = (store: Map<number, string[]>, pid: number, id: string) => {
    const list = store.get(pid) ?? [];
    if (!list.includes(id)) {
      list.push(id);
      store.set(pid, list);
    }
  };

  let currentPid: number | undefined;
  let expectingCwd = false;
  let isRegularOrDirFd = false;

  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    const prefix = line[0];
    const value = line.slice(1);
    if (prefix === 'p') {
      const parsed = Number(value);
      currentPid = Number.isFinite(parsed) ? parsed : undefined;
      expectingCwd = false;
      isRegularOrDirFd = false;
    } else if (prefix === 'f') {
      expectingCwd = value === 'cwd';
      isRegularOrDirFd = value !== 'txt' && /^\d+$/.test(value);
    } else if (prefix === 'n' && currentPid !== undefined && value) {
      if (expectingCwd) {
        cwdByPid.set(currentPid, value.replace(/\/+$/, '') || '/');
        expectingCwd = false;
      } else {
        const dbMatch = AGY_CONVERSATION_DB_RE.exec(value);
        if (dbMatch?.[1]) {
          pushUnique(tier1ByPid, currentPid, dbMatch[1]);
          continue;
        }
        const claudeMatch = CLAUDE_JSONL_RE.exec(value);
        if (claudeMatch?.[1]) {
          pushUnique(tier1ByPid, currentPid, claudeMatch[1]);
          continue;
        }
        const codexMatch = CODEX_ROLLOUT_RE.exec(value);
        if (codexMatch?.[1]) {
          pushUnique(tier1ByPid, currentPid, codexMatch[1]);
          continue;
        }
        if (isRegularOrDirFd) {
          const brainMatch = AGY_BRAIN_DIR_RE.exec(value);
          if (brainMatch?.[1]) {
            pushUnique(tier2ByPid, currentPid, brainMatch[1]);
          }
        }
      }
    }
  }

  const openSessionIdsByPid = new Map<number, string[]>();
  const allPids = new Set([...tier1ByPid.keys(), ...tier2ByPid.keys()]);
  for (const pid of allPids) {
    const combined = [...(tier1ByPid.get(pid) ?? [])];
    for (const id of tier2ByPid.get(pid) ?? []) {
      if (!combined.includes(id)) combined.push(id);
    }
    if (combined.length > 0) {
      openSessionIdsByPid.set(pid, combined);
    }
  }

  return { cwdByPid, openSessionIdsByPid };
}

export function parseLsofCwdOutput(stdout: string): Map<number, string> {
  return parseLsofProcessDetails(stdout).cwdByPid;
}

export class PosixProcessProbeStrategy implements IProcessProbeStrategy {
  readonly name = 'posix' as const;

  async listRawProcesses(runner: CommandRunner): Promise<RawProcessRow[]> {
    const psOut = await runner('ps', ['-eo', 'pid=,ppid=,tty=,comm=,args=']);
    return parsePsRawRows(psOut);
  }

  async resolveProcessCwds(runner: CommandRunner, pids: number[]): Promise<Map<number, string>> {
    const details = await this.resolveProcessDetails(runner, pids);
    return details.cwdByPid;
  }

  async resolveProcessDetails(runner: CommandRunner, pids: number[]): Promise<ProcessOsDetails> {
    if (pids.length === 0) {
      return { cwdByPid: new Map(), openSessionIdsByPid: new Map() };
    }
    try {
      const lsofOut = await runner('lsof', ['-Fn', '-p', pids.join(',')]);
      return parseLsofProcessDetails(lsofOut);
    } catch {
      return { cwdByPid: new Map(), openSessionIdsByPid: new Map() };
    }
  }
}
