import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IPty } from 'node-pty';

export interface ResolvedPtySpawnSpec {
  file: string;
  args: string[];
  env: Record<string, string>;
}

export interface PtySpawnResolveInput {
  command: string;
  args: string[];
  baseEnv?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface IPtySpawnStrategy {
  readonly platform: 'posix' | 'win32';
  resolveSpawn(input: PtySpawnResolveInput): ResolvedPtySpawnSpec;
  isCommandInstalled(
    command: string,
    options?: { baseEnv?: NodeJS.ProcessEnv; homeDir?: string },
  ): boolean;
  terminate(proc: Pick<IPty, 'kill'>): void;
}

function cloneStringEnv(baseEnv: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, val] of Object.entries(baseEnv)) {
    if (typeof val === 'string') {
      env[key] = val;
    }
  }
  return env;
}

function getEnvCaseInsensitive(env: Record<string, string>, targetKey: string): string | undefined {
  const lower = targetKey.toLowerCase();
  for (const [key, val] of Object.entries(env)) {
    if (key.toLowerCase() === lower && val.trim().length > 0) {
      return val;
    }
  }
  return undefined;
}

function defaultIsFile(filePath: string): boolean {
  try {
    return fsSync.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function defaultIsExecutable(filePath: string): boolean {
  try {
    const stat = fsSync.statSync(filePath);
    if (!stat.isFile()) return false;
    fsSync.accessSync(filePath, fsSync.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export class PosixPtySpawnStrategy implements IPtySpawnStrategy {
  readonly platform = 'posix' as const;
  private readonly isExecutable: (filePath: string) => boolean;

  constructor(deps?: { isExecutable?: (filePath: string) => boolean }) {
    this.isExecutable = deps?.isExecutable ?? defaultIsExecutable;
  }

  resolveSpawn(input: PtySpawnResolveInput): ResolvedPtySpawnSpec {
    const env = cloneStringEnv(input.baseEnv ?? process.env);
    const homeDir = input.homeDir ?? os.homedir();
    const localBin = path.posix.join(homeDir, '.local', 'bin');
    const existingPath = env.PATH ?? '/usr/local/bin:/usr/bin:/bin';
    if (!existingPath.split(':').includes(localBin)) {
      env.PATH = `${localBin}:${existingPath}`;
    }
    env.TERM = 'xterm-256color';
    env.COLORTERM = 'truecolor';

    return {
      file: input.command,
      args: [...input.args],
      env,
    };
  }

  isCommandInstalled(
    command: string,
    options?: { baseEnv?: NodeJS.ProcessEnv; homeDir?: string },
  ): boolean {
    const trimmed = command.trim();
    if (!trimmed) return false;
    if (trimmed.includes('/')) {
      return this.isExecutable(trimmed);
    }
    const env = cloneStringEnv(options?.baseEnv ?? process.env);
    const homeDir = options?.homeDir ?? os.homedir();
    const dirs = this.buildSearchDirs(env, homeDir);
    for (const dir of dirs) {
      if (this.isExecutable(path.posix.join(dir, trimmed))) {
        return true;
      }
    }
    return false;
  }

  terminate(proc: Pick<IPty, 'kill'>): void {
    proc.kill('SIGTERM');
  }

  private buildSearchDirs(env: Record<string, string>, homeDir: string): string[] {
    const localBin = path.posix.join(homeDir, '.local', 'bin');
    const existingParts = (env.PATH ?? '/usr/local/bin:/usr/bin:/bin').split(':');
    const fallbackDirs = [
      localBin,
      '/opt/homebrew/bin',
      '/usr/local/bin',
      path.posix.join(homeDir, '.npm-global', 'bin'),
      path.posix.join(homeDir, '.bun', 'bin'),
      path.posix.join(homeDir, '.cargo', 'bin'),
    ];

    const dirs: string[] = [];
    const seen = new Set<string>();
    const add = (dir: string) => {
      const cleaned = dir.trim();
      if (!cleaned || seen.has(cleaned)) return;
      seen.add(cleaned);
      dirs.push(cleaned);
    };

    // 保留原 ~/.local/bin 置顶语义，兼容用户本地覆盖安装
    add(localBin);
    for (const part of existingParts) add(part);
    for (const dir of fallbackDirs) add(dir);
    return dirs;
  }
}

export class WindowsPtySpawnStrategy implements IPtySpawnStrategy {
  readonly platform = 'win32' as const;
  private readonly isFile: (filePath: string) => boolean;

  constructor(deps?: { isFile?: (filePath: string) => boolean }) {
    this.isFile = deps?.isFile ?? defaultIsFile;
  }

  resolveSpawn(input: PtySpawnResolveInput): ResolvedPtySpawnSpec {
    const env = cloneStringEnv(input.baseEnv ?? process.env);
    const homeDir = input.homeDir ?? os.homedir();

    // Windows 环境变量键名常为 Path（非 PATH），必须大小写不敏感合并并避免产生冲突副本
    const pathKeys = Object.keys(env).filter((k) => k.toLowerCase() === 'path');
    const primaryPathKey = pathKeys[0] ?? 'Path';
    const rawPathParts: string[] = [];
    for (const key of pathKeys) {
      const value = env[key];
      if (value) {
        rawPathParts.push(...value.split(';'));
      }
      if (key !== primaryPathKey) {
        delete env[key];
      }
    }

    const localAppData =
      getEnvCaseInsensitive(env, 'LOCALAPPDATA') ??
      path.win32.join(homeDir, 'AppData', 'Local');
    const appData =
      getEnvCaseInsensitive(env, 'APPDATA') ??
      path.win32.join(homeDir, 'AppData', 'Roaming');

    const fallbackDirs = [
      path.win32.join(localAppData, 'agy', 'bin'),
      path.win32.join(appData, 'npm'),
      path.win32.join(homeDir, '.local', 'bin'),
    ];

    const mergedDirs: string[] = [];
    const seen = new Set<string>();
    const addDir = (raw: string) => {
      const cleaned = raw.trim().replace(/^"+|"+$/g, '');
      if (!cleaned) return;
      const norm = cleaned.replace(/[\\/]+$/, '').toLowerCase();
      if (!norm || seen.has(norm)) return;
      seen.add(norm);
      mergedDirs.push(cleaned);
    };

    for (const part of rawPathParts) addDir(part);
    for (const dir of fallbackDirs) addDir(dir);

    env[primaryPathKey] = mergedDirs.join(';');
    env.TERM = env.TERM || 'xterm-256color';
    env.COLORTERM = env.COLORTERM || 'truecolor';

    const resolvedFile = this.resolveCommandPath(input.command, mergedDirs, env);
    const ext = path.win32.extname(resolvedFile).toLowerCase();
    if (ext === '.cmd' || ext === '.bat') {
      const comSpec = getEnvCaseInsensitive(env, 'ComSpec') ?? 'cmd.exe';
      return {
        file: comSpec,
        args: ['/d', '/c', resolvedFile, ...input.args],
        env,
      };
    }

    return {
      file: resolvedFile,
      args: [...input.args],
      env,
    };
  }

  isCommandInstalled(
    command: string,
    options?: { baseEnv?: NodeJS.ProcessEnv; homeDir?: string },
  ): boolean {
    const trimmed = command.trim();
    if (!trimmed) return false;
    const spec = this.resolveSpawn({
      command: trimmed,
      args: [],
      baseEnv: options?.baseEnv,
      homeDir: options?.homeDir,
    });
    // .cmd/.bat 会被 resolveSpawn 包装到 cmd.exe /d /c <resolvedFile>
    const target =
      spec.args.length >= 3 && spec.args[0] === '/d' && spec.args[1] === '/c'
        ? (spec.args[2] ?? spec.file)
        : spec.file;
    return this.isFile(target);
  }

  terminate(proc: Pick<IPty, 'kill'>): void {
    // node-pty 的 WindowsTerminal.kill(signal) 传入信号名会抛错，必须无参调用
    proc.kill();
  }

  private resolveCommandPath(
    command: string,
    searchDirs: string[],
    env: Record<string, string>,
  ): string {
    const trimmed = command.trim();
    if (!trimmed) return command;

    const exts = this.buildCandidateExtensions(env);
    const hasPathSeparator =
      trimmed.includes('\\') || trimmed.includes('/') || trimmed.includes(':');
    const explicitExt = path.win32.extname(trimmed).toLowerCase();

    if (hasPathSeparator) {
      if (this.isFile(trimmed)) return trimmed;
      if (!explicitExt) {
        for (const ext of exts) {
          const candidate = `${trimmed}${ext}`;
          if (this.isFile(candidate)) return candidate;
        }
      }
      return trimmed;
    }

    for (const dir of searchDirs) {
      if (explicitExt) {
        const direct = path.win32.join(dir, trimmed);
        if (this.isFile(direct)) return direct;
        continue;
      }
      for (const ext of exts) {
        const candidate = path.win32.join(dir, `${trimmed}${ext}`);
        if (this.isFile(candidate)) return candidate;
      }
    }

    return trimmed;
  }

  private buildCandidateExtensions(env: Record<string, string>): string[] {
    const raw = getEnvCaseInsensitive(env, 'PATHEXT') ?? '.EXE;.COM;.CMD;.BAT';
    const parsed = raw
      .split(';')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.startsWith('.'));

    // 优先匹配原生可执行文件 (.exe/.com)，再匹配批处理包装脚本 (.cmd/.bat)
    const prioritized = ['.exe', '.com', '.cmd', '.bat', ...parsed];
    const result: string[] = [];
    const seen = new Set<string>();
    for (const ext of prioritized) {
      if (seen.has(ext)) continue;
      seen.add(ext);
      result.push(ext);
    }
    return result;
  }
}

export function createPtySpawnStrategy(
  platform: NodeJS.Platform = process.platform,
): IPtySpawnStrategy {
  return platform === 'win32'
    ? new WindowsPtySpawnStrategy()
    : new PosixPtySpawnStrategy();
}
