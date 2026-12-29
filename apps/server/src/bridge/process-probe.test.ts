import { describe, expect, it } from 'vitest';
import {
  ProcessProbe,
  createProcessProbeStrategy,
  parseLsofCwdOutput,
  parseLsofProcessDetails,
  parsePsOutput,
  parseWindowsProcessJson,
} from './process-probe.js';

describe('ProcessProbe', () => {
  it('filters out Codex app-server daemons and counts real CLI processes cleanly', () => {
    const psOut = [
      '40317 40100 s015 agy agy --dangerously-skip-permissions',
      '51481 51000 s011 agy agy --dangerously-skip-permissions',
      '65876 1 ?? codex /Users/alice/.codex/app-server --listen unix://',
      '65902 1 ?? codex /Users/alice/.codex/codex app-server daemon pid-update-loop',
      '68899 68789 ttys021 codex /usr/local/bin/codex resume 01a27538-0155-7a00-b05f-98e5a4fa55e3',
      '71000 70000 ttys022 codex codex',
      '72000 70001 ttys023 claude claude --resume abcdef12-3456-7890-abcd-ef1234567890',
    ].join('\n');

    const parsed = parsePsOutput(psOut);
    expect(parsed).toHaveLength(5);
    expect(parsed.map((p) => `${p.provider}:${p.pid}`)).toEqual([
      'agy:40317',
      'agy:51481',
      'codex:68899',
      'codex:71000',
      'claude:72000',
    ]);
    expect(parsed.find((p) => p.pid === 68899)?.resumeSessionId).toBe(
      '01a27538-0155-7a00-b05f-98e5a4fa55e3',
    );
    expect(parsed.find((p) => p.pid === 72000)?.resumeSessionId).toBe(
      'abcdef12-3456-7890-abcd-ef1234567890',
    );
  });

  it('parses lsof -a -d cwd -Fn output and excludes managed PIDs / self children', async () => {
    const psOut = [
      '40317 100 s015 agy agy --dangerously-skip-permissions',
      '68899 99999 ttys021 codex codex resume 01a27538-0155-7a00-b05f-98e5a4fa55e3',
      '71000 500 ttys022 codex codex',
    ].join('\n');
    const lsofOut = [
      'p40317',
      'fcwd',
      'n/Users/alice/projects/demo-app/',
      'p71000',
      'fcwd',
      'n/Users/alice/projects/other-repo',
    ].join('\n');

    expect(parseLsofCwdOutput(lsofOut).get(40317)).toBe('/Users/alice/projects/demo-app');

    const probe = new ProcessProbe(async (cmd) => (cmd === 'ps' ? psOut : lsofOut));
    const snap = await probe.snapshot({
      managedPids: new Set([68899]),
      selfPid: 99999,
      maxAgeMs: 0,
    });

    expect(snap.externalByProvider).toEqual({ agy: 1, codex: 1, claude: 0, opencode: 0, pi: 0 });
    expect(snap.processes.map((p) => p.pid)).toEqual([40317, 71000]);
    expect(snap.processes.find((p) => p.pid === 40317)?.cwd).toBe('/Users/alice/projects/demo-app');
    expect(snap.processes.find((p) => p.pid === 71000)?.cwd).toBe('/Users/alice/projects/other-repo');
  });

  it('deduplicates parent wrapper and child binary of the same CLI session', async () => {
    const psOut = [
      '39439 61006 ttys024 node /usr/local/bin/node /usr/local/bin/codex',
      '39440 39439 ttys024 codex /opt/codex/bin/codex resume 01a27a2c-eb30-7470-942f-6116d229866e',
    ].join('\n');
    const lsofOut = ['p39439', 'fcwd', 'n/Users/alice/projects/demo-app'].join('\n');

    const probe = new ProcessProbe(async (cmd) => (cmd === 'ps' ? psOut : lsofOut));
    const snap = await probe.snapshot({ maxAgeMs: 0 });
    expect(snap.externalByProvider).toEqual({ agy: 0, codex: 1, claude: 0, opencode: 0, pi: 0 });
    expect(snap.processes).toHaveLength(1);
    expect(snap.processes[0]?.pid).toBe(39439);
    expect(snap.processes[0]?.resumeSessionId).toBe('01a27a2c-eb30-7470-942f-6116d229866e');
  });

  it('WindowsProcessProbeStrategy parses Get-CimInstance JSON and classifies Windows CLI processes', async () => {
    const winJson = JSON.stringify([
      {
        ProcessId: 28984,
        ParentProcessId: 20400,
        Name: 'agy.exe',
        CommandLine: '"C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe" --dangerously-skip-permissions',
      },
      {
        ProcessId: 9632,
        ParentProcessId: 13628,
        Name: 'agy.exe',
        CommandLine:
          '"C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe" --conversation 6802b112-f096-4f27-9e51-cd267c64e81d',
      },
      {
        ProcessId: 4000,
        ParentProcessId: 1000,
        Name: 'node.exe',
        CommandLine: '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\alice\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js"',
      },
      {
        ProcessId: 4001,
        ParentProcessId: 4000,
        Name: 'codex.exe',
        CommandLine: '"C:\\Users\\alice\\AppData\\Roaming\\npm\\codex.exe" resume 01a27538-0155-7a00-b05f-98e5a4fa55e3',
      },
      {
        ProcessId: 5000,
        ParentProcessId: 1000,
        Name: 'explorer.exe',
        CommandLine: 'C:\\Windows\\Explorer.EXE',
      },
    ]);

    expect(parseWindowsProcessJson(winJson)).toHaveLength(5);

    const strategy = createProcessProbeStrategy('win32');
    expect(strategy.name).toBe('win32');
    expect(createProcessProbeStrategy('darwin').name).toBe('posix');

    const probe = new ProcessProbe(async () => winJson, strategy);
    const snap = await probe.snapshot({ maxAgeMs: 0 });
    expect(snap.externalByProvider).toEqual({ agy: 2, codex: 1, claude: 0, opencode: 0, pi: 0 });
    expect(snap.processes.find((p) => p.pid === 9632)?.resumeSessionId).toBe(
      '6802b112-f096-4f27-9e51-cd267c64e81d',
    );
    expect(snap.processes.find((p) => p.pid === 4000)?.resumeSessionId).toBe(
      '01a27538-0155-7a00-b05f-98e5a4fa55e3',
    );
  });

  it('extracts active conversation DB and brain dir session hints from lsof -Fn without false txt matches', async () => {
    const lsofOut = [
      'p9103',
      'fcwd',
      'n/Users/alice',
      'ftxt',
      'n/Users/alice/.gemini/antigravity-cli/conversations/a6bdb2ed-4cc3-49ea-ae78-f1efa3dcf849.db-shm',
      'f99',
      'n/Users/alice/.gemini/antigravity-cli/brain/0529d984-de4f-4a8f-af88-2665d7bea4ba',
      'f155',
      'n/Users/alice/.gemini/antigravity-cli/brain/a6bdb2ed-4cc3-49ea-ae78-f1efa3dcf849',
      'p10737',
      'fcwd',
      'n/Users/alice',
      'f15',
      'n/Users/alice/.gemini/antigravity-cli/brain/d98e6746-4388-401e-856b-e0b66948fc61',
    ].join('\n');

    const details = parseLsofProcessDetails(lsofOut);
    expect(details.cwdByPid.get(9103)).toBe('/Users/alice');
    expect(details.openSessionIdsByPid.get(9103)).toEqual([
      'a6bdb2ed-4cc3-49ea-ae78-f1efa3dcf849',
      '0529d984-de4f-4a8f-af88-2665d7bea4ba',
    ]);
    expect(details.openSessionIdsByPid.get(10737)).toEqual([
      'd98e6746-4388-401e-856b-e0b66948fc61',
    ]);
  });
});
