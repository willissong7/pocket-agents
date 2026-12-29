import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ExternalSessionProvider } from '@pocket-agent/shared';
import { PosixProcessProbeStrategy } from './posix-process-probe.js';
import {
  classifyProvider,
  extractResumeSessionId,
  type CommandRunner,
  type DetectedProcess,
  type IProcessProbeStrategy,
  type ProcessProbeSnapshot,
} from './process-probe-types.js';
import { WindowsProcessProbeStrategy } from './windows-process-probe.js';

export type {
  CommandRunner,
  DetectedProcess,
  IProcessProbeStrategy,
  ProcessProbeSnapshot,
} from './process-probe-types.js';
export { parseLsofCwdOutput, parseLsofProcessDetails, parsePsOutput } from './posix-process-probe.js';
export { parseWindowsProcessJson } from './windows-process-probe.js';

const execFileAsync = promisify(execFile);

async function defaultCommandRunner(file: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync(file, args, {
    timeout: 3500,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export function createProcessProbeStrategy(
  platform: NodeJS.Platform = process.platform,
): IProcessProbeStrategy {
  return platform === 'win32'
    ? new WindowsProcessProbeStrategy()
    : new PosixProcessProbeStrategy();
}

export class ProcessProbe {
  private readonly runner: CommandRunner;
  private readonly strategy: IProcessProbeStrategy;
  private cached: { at: number; snapshot: ProcessProbeSnapshot } | null = null;

  constructor(
    runner: CommandRunner = defaultCommandRunner,
    strategy: IProcessProbeStrategy = createProcessProbeStrategy(),
  ) {
    this.runner = runner;
    this.strategy = strategy;
  }

  async snapshot(options?: {
    managedPids?: Set<number>;
    selfPid?: number;
    maxAgeMs?: number;
  }): Promise<ProcessProbeSnapshot> {
    const now = Date.now();
    const maxAgeMs = options?.maxAgeMs ?? 2000;
    if (this.cached && now - this.cached.at < maxAgeMs) {
      return this.cached.snapshot;
    }

    const managedPids = options?.managedPids ?? new Set<number>();
    const selfPid = options?.selfPid ?? process.pid;

    let rawRows;
    try {
      rawRows = await this.strategy.listRawProcesses(this.runner);
    } catch {
      return {
        externalByProvider: { codex: 0, claude: 0, agy: 0, opencode: 0, pi: 0 },
        processes: [],
      };
    }

    const classified: Omit<DetectedProcess, 'cwd'>[] = [];
    for (const row of rawRows) {
      const provider = classifyProvider(row.comm, row.args);
      if (!provider) continue;
      if (managedPids.has(row.pid) || row.ppid === selfPid) continue;
      classified.push({
        pid: row.pid,
        ppid: row.ppid,
        tty: row.tty,
        provider,
        resumeSessionId: extractResumeSessionId(row.args),
      });
    }

    // Deduplicate same-provider wrapper -> binary child pairs (e.g. node wrapper + codex binary)
    const byPid = new Map<number, Omit<DetectedProcess, 'cwd'>>(
      classified.map((p) => [p.pid, p]),
    );
    const resumeByParent = new Map<number, string>();
    for (const proc of classified) {
      if (proc.resumeSessionId && byPid.get(proc.ppid)?.provider === proc.provider) {
        resumeByParent.set(proc.ppid, proc.resumeSessionId);
      }
    }
    const deduped = classified
      .filter((proc) => byPid.get(proc.ppid)?.provider !== proc.provider)
      .map((proc) => ({
        ...proc,
        resumeSessionId: proc.resumeSessionId ?? resumeByParent.get(proc.pid),
      }));

    const pids = deduped.map((p) => p.pid);
    const details = this.strategy.resolveProcessDetails
      ? await this.strategy.resolveProcessDetails(this.runner, pids)
      : {
          cwdByPid: await this.strategy.resolveProcessCwds(this.runner, pids),
          openSessionIdsByPid: new Map<number, string[]>(),
        };

    const externalByProvider: Record<ExternalSessionProvider, number> = {
      codex: 0,
      claude: 0,
      agy: 0,
      opencode: 0,
      pi: 0,
    };
    const processes: DetectedProcess[] = deduped.map((proc) => {
      externalByProvider[proc.provider] += 1;
      const openSessionIds = details.openSessionIdsByPid.get(proc.pid);
      return {
        ...proc,
        cwd: details.cwdByPid.get(proc.pid),
        ...(openSessionIds && openSessionIds.length > 0 ? { openSessionIds } : {}),
      };
    });

    const snapshot: ProcessProbeSnapshot = { externalByProvider, processes };
    this.cached = { at: now, snapshot };
    return snapshot;
  }
}
