import { describe, expect, it, vi } from 'vitest';
import {
  createPtySpawnStrategy,
  PosixPtySpawnStrategy,
  WindowsPtySpawnStrategy,
} from './pty-spawn-strategy.js';

describe('PtySpawnStrategy', () => {
  it('selects platform-appropriate strategy via factory', () => {
    expect(createPtySpawnStrategy('darwin').platform).toBe('posix');
    expect(createPtySpawnStrategy('linux').platform).toBe('posix');
    expect(createPtySpawnStrategy('win32').platform).toBe('win32');
  });

  it('PosixPtySpawnStrategy prepends ~/.local/bin with colon and kills with SIGTERM', () => {
    const strategy = new PosixPtySpawnStrategy();
    const spec = strategy.resolveSpawn({
      command: 'agy',
      args: ['--conversation', 'abc-123'],
      homeDir: '/home/alice',
      baseEnv: { PATH: '/usr/local/bin:/usr/bin' },
    });

    expect(spec.file).toBe('agy');
    expect(spec.args).toEqual(['--conversation', 'abc-123']);
    expect(spec.env.PATH).toBe('/home/alice/.local/bin:/usr/local/bin:/usr/bin');
    expect(spec.env.TERM).toBe('xterm-256color');

    const kill = vi.fn();
    strategy.terminate({ kill });
    expect(kill).toHaveBeenCalledWith('SIGTERM');
  });

  it('WindowsPtySpawnStrategy preserves Path casing, resolves agy.exe directly, and kills without signal', () => {
    const existingFiles = new Set([
      'C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe',
    ]);
    const strategy = new WindowsPtySpawnStrategy({
      isFile: (p) => existingFiles.has(p),
    });

    const spec = strategy.resolveSpawn({
      command: 'agy',
      args: ['--conversation', 'conv-001'],
      homeDir: 'C:\\Users\\alice',
      baseEnv: {
        Path: 'C:\\Windows\\System32;C:\\Program Files\\nodejs',
        LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local',
        APPDATA: 'C:\\Users\\alice\\AppData\\Roaming',
      },
    });

    // Must not introduce duplicate PATH or POSIX paths
    expect(spec.env.PATH).toBeUndefined();
    expect(spec.env.Path).toContain('C:\\Windows\\System32');
    expect(spec.env.Path).toContain('C:\\Users\\alice\\AppData\\Local\\agy\\bin');
    expect(spec.env.Path).not.toContain('/usr/local/bin');
    expect(spec.env.Path?.includes(':')).toBe(true); // Drive letters only, separated by ;
    expect(spec.file).toBe('C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe');
    expect(spec.args).toEqual(['--conversation', 'conv-001']);

    const kill = vi.fn();
    strategy.terminate({ kill });
    expect(kill).toHaveBeenCalledWith();
  });

  it('WindowsPtySpawnStrategy wraps .cmd shims via ComSpec and prefers .exe over .cmd', () => {
    const existingFiles = new Set([
      'C:\\Users\\alice\\AppData\\Roaming\\npm\\claude.cmd',
      'C:\\Tools\\dual.exe',
      'C:\\Tools\\dual.cmd',
    ]);
    const strategy = new WindowsPtySpawnStrategy({
      isFile: (p) => existingFiles.has(p),
    });

    const claudeSpec = strategy.resolveSpawn({
      command: 'claude',
      args: ['--resume', 'ses-1'],
      homeDir: 'C:\\Users\\alice',
      baseEnv: {
        Path: 'C:\\Tools',
        PATH: 'C:\\Windows\\System32',
        APPDATA: 'C:\\Users\\alice\\AppData\\Roaming',
        ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      },
    });

    expect(claudeSpec.file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(claudeSpec.args).toEqual([
      '/d',
      '/c',
      'C:\\Users\\alice\\AppData\\Roaming\\npm\\claude.cmd',
      '--resume',
      'ses-1',
    ]);
    // Duplicate Path + PATH keys merged cleanly into a single key
    const pathKeys = Object.keys(claudeSpec.env).filter((k) => k.toLowerCase() === 'path');
    expect(pathKeys).toHaveLength(1);

    const dualSpec = strategy.resolveSpawn({
      command: 'dual',
      args: ['--version'],
      homeDir: 'C:\\Users\\alice',
      baseEnv: { Path: 'C:\\Tools' },
    });
    expect(dualSpec.file).toBe('C:\\Tools\\dual.exe');
    expect(dualSpec.args).toEqual(['--version']);
  });

  it('detects command installation dynamically on POSIX and Windows strategies', () => {
    const posixFiles = new Set(['/home/alice/.local/bin/agy', '/opt/homebrew/bin/codex']);
    const posix = new PosixPtySpawnStrategy({
      isExecutable: (p) => posixFiles.has(p),
    });
    expect(
      posix.isCommandInstalled('agy', {
        homeDir: '/home/alice',
        baseEnv: { PATH: '/usr/bin' },
      }),
    ).toBe(true);
    expect(
      posix.isCommandInstalled('codex', {
        homeDir: '/home/alice',
        baseEnv: { PATH: '/usr/bin' },
      }),
    ).toBe(true);
    expect(
      posix.isCommandInstalled('opencode', {
        homeDir: '/home/alice',
        baseEnv: { PATH: '/usr/bin' },
      }),
    ).toBe(false);

    const winFiles = new Set([
      'C:\\Users\\alice\\AppData\\Local\\agy\\bin\\agy.exe',
      'C:\\Users\\alice\\AppData\\Roaming\\npm\\claude.cmd',
    ]);
    const win = new WindowsPtySpawnStrategy({
      isFile: (p) => winFiles.has(p),
    });
    const winOpts = {
      homeDir: 'C:\\Users\\alice',
      baseEnv: {
        Path: 'C:\\Windows\\System32',
        LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local',
        APPDATA: 'C:\\Users\\alice\\AppData\\Roaming',
      },
    };
    expect(win.isCommandInstalled('agy', winOpts)).toBe(true);
    expect(win.isCommandInstalled('claude', winOpts)).toBe(true);
    expect(win.isCommandInstalled('pi', winOpts)).toBe(false);
  });
});
