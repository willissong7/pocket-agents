import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  readLaunchProfile,
  updateLaunchProfile,
  writeLaunchProfile,
} from './launch-profile.js';
import {
  askText,
  runWithTuiSession,
  selectMenu,
  waitAnyKey,
  type TuiInputStream,
} from './tui.js';

function createMockTtyStream(): {
  stdin: PassThrough & TuiInputStream;
  stdout: PassThrough & { isTTY?: boolean };
  rawModeCalls: boolean[];
  pauseCalls: number;
  resumeCalls: number;
} {
  const stdin = new PassThrough() as PassThrough & TuiInputStream;
  const stdout = new PassThrough() as PassThrough & { isTTY?: boolean };
  stdout.isTTY = false;

  const rawModeCalls: boolean[] = [];
  let pauseCalls = 0;
  let resumeCalls = 0;

  stdin.isTTY = true;
  stdin.isRaw = false;
  stdin.setRawMode = (flag: boolean) => {
    stdin.isRaw = flag;
    rawModeCalls.push(flag);
    return stdin;
  };
  const origPause = stdin.pause.bind(stdin);
  stdin.pause = () => {
    pauseCalls += 1;
    return origPause();
  };
  const origResume = stdin.resume.bind(stdin);
  stdin.resume = () => {
    resumeCalls += 1;
    return origResume();
  };

  return {
    stdin,
    stdout,
    rawModeCalls,
    get pauseCalls() {
      return pauseCalls;
    },
    get resumeCalls() {
      return resumeCalls;
    },
  };
}

describe('CLI launch-profile persistence and Windows-safe TUI raw session', () => {
  it('persists, updates, clears publicEndpoint, and handles corrupt JSON safely', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pa-launch-profile-'));
    try {
      expect(await readLaunchProfile(tmpDir)).toEqual({});

      await writeLaunchProfile(tmpDir, { port: 3200, publicEndpoint: 'https://pa.example.com' });
      const loaded = await readLaunchProfile(tmpDir);
      expect(loaded.port).toBe(3200);
      expect(loaded.publicEndpoint).toBe('https://pa.example.com');

      const cleared = await updateLaunchProfile(tmpDir, { publicEndpoint: undefined });
      expect(cleared.port).toBe(3200);
      expect(cleared.publicEndpoint).toBeUndefined();

      await fsp.writeFile(path.join(tmpDir, 'launch-profile.json'), '{invalid-json', 'utf8');
      expect(await readLaunchProfile(tmpDir)).toEqual({});
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps TTY raw mode continuous across nested selectMenu, askText, and waitAnyKey calls', async () => {
    const mock = createMockTtyStream();
    const outChunks: string[] = [];
    mock.stdout.on('data', (c) => outChunks.push(c.toString('utf8')));

    const result = await runWithTuiSession(async () => {
      const m1Promise = selectMenu({
        headerBox: 'header',
        title: '主菜单',
        items: [
          { value: 'lan', label: '局域网直连' },
          { value: 'public', label: '自有公网' },
        ],
        stdin: mock.stdin,
        stdout: mock.stdout as unknown as NodeJS.WriteStream,
      });
      mock.stdin.push('\x1b[B'); // Arrow down -> 'public'
      mock.stdin.push('\r');
      const m1 = await m1Promise;

      const textPromise = askText('公网域名', '', {
        stdin: mock.stdin,
        stdout: mock.stdout,
      });
      mock.stdin.push('pa.example.comx');
      mock.stdin.push('\x7f'); // backspace removes 'x'
      mock.stdin.push('\r');
      const entered = await textPromise;

      const m2Promise = selectMenu({
        headerBox: 'header2',
        title: '二级菜单',
        items: [
          { value: 'opt1', label: '项1' },
          { value: 'opt2', label: '项2' },
        ],
        stdin: mock.stdin,
        stdout: mock.stdout as unknown as NodeJS.WriteStream,
      });
      mock.stdin.push('2'); // Direct number shortcut inside secondary menu
      const m2 = await m2Promise;

      const waitPromise = waitAnyKey(
        '按任意键返回',
        mock.stdin,
        mock.stdout as unknown as NodeJS.WriteStream,
      );
      mock.stdin.push(' ');
      await waitPromise;

      // Raw mode must still be true and stdin never paused mid-session
      expect(mock.rawModeCalls).toEqual([true]);
      expect(mock.pauseCalls).toBe(0);

      return { m1, entered, m2 };
    }, mock.stdin);

    expect(result).toEqual({
      m1: 'public',
      entered: 'pa.example.com',
      m2: 'opt2',
    });
    // Restored exactly once upon leaving runWithTuiSession
    expect(mock.rawModeCalls).toEqual([true, false]);
    expect(mock.pauseCalls).toBe(1);
    expect(mock.stdin.isRaw).toBe(false);
    expect(outChunks.join('')).toContain('pa.example.com');
  });
});
