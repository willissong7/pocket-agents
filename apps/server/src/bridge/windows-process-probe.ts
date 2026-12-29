import type {
  CommandRunner,
  IProcessProbeStrategy,
  RawProcessRow,
} from './process-probe-types.js';

interface Win32ProcessJsonRow {
  ProcessId?: unknown;
  ParentProcessId?: unknown;
  Name?: unknown;
  CommandLine?: unknown;
}

const WIN_CIM_SCRIPT =
  'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress';

export function parseWindowsProcessJson(stdout: string): RawProcessRow[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const rows: RawProcessRow[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Win32ProcessJsonRow;
    const pid = typeof row.ProcessId === 'number' ? row.ProcessId : Number(row.ProcessId);
    const ppid =
      typeof row.ParentProcessId === 'number' ? row.ParentProcessId : Number(row.ParentProcessId);
    const name = typeof row.Name === 'string' ? row.Name.trim() : '';
    const cmdLine = typeof row.CommandLine === 'string' ? row.CommandLine.trim() : name;
    if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !name) continue;
    rows.push({
      pid,
      ppid,
      tty: 'win',
      comm: name,
      args: cmdLine || name,
    });
  }
  return rows;
}

export class WindowsProcessProbeStrategy implements IProcessProbeStrategy {
  readonly name = 'win32' as const;

  async listRawProcesses(runner: CommandRunner): Promise<RawProcessRow[]> {
    const args = ['-NoProfile', '-NonInteractive', '-Command', WIN_CIM_SCRIPT];
    try {
      const stdout = await runner('powershell.exe', args);
      return parseWindowsProcessJson(stdout);
    } catch {
      const stdout = await runner('pwsh', args);
      return parseWindowsProcessJson(stdout);
    }
  }

  async resolveProcessCwds(_runner: CommandRunner, _pids: number[]): Promise<Map<number, string>> {
    // Windows does not expose arbitrary process cwd without elevated native handle inspection
    return new Map();
  }
}
