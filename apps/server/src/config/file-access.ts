import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

export const DEFAULT_MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_BINARY_BYTES = 4 * 1024 * 1024;

export const fileAccessConfigSchema = z.object({
  version: z.literal(1).default(1),
  allowedDirs: z.array(z.string().trim().min(1)).default([]),
  extraDenyGlobs: z.array(z.string().trim().min(1)).default([]),
  maxTextBytes: z
    .number()
    .int()
    .min(65_536)
    .max(50 * 1024 * 1024)
    .default(DEFAULT_MAX_TEXT_BYTES),
  maxBinaryBytes: z
    .number()
    .int()
    .min(65_536)
    .max(20 * 1024 * 1024)
    .default(DEFAULT_MAX_BINARY_BYTES),
});

export type FileAccessConfig = z.infer<typeof fileAccessConfigSchema>;

export interface AllowedDirStatus {
  dir: string;
  exists: boolean;
}

export function createDefaultFileAccessConfig(): FileAccessConfig {
  return {
    version: 1,
    allowedDirs: [],
    extraDenyGlobs: [],
    maxTextBytes: DEFAULT_MAX_TEXT_BYTES,
    maxBinaryBytes: DEFAULT_MAX_BINARY_BYTES,
  };
}

export function isForbiddenRootDir(resolvedDir: string): boolean {
  const parsed = path.parse(resolvedDir);
  return resolvedDir === parsed.root;
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await fs.rename(tmpPath, filePath);
}

export class FileAccessStore {
  private cachedMtimeMs = -1;
  private cachedConfig: FileAccessConfig = createDefaultFileAccessConfig();

  constructor(private readonly configPath: string) {}

  getPath(): string {
    return this.configPath;
  }

  async load(): Promise<FileAccessConfig> {
    let stat;
    try {
      stat = await fs.stat(this.configPath);
    } catch {
      this.cachedMtimeMs = -1;
      this.cachedConfig = createDefaultFileAccessConfig();
      return this.cachedConfig;
    }

    if (stat.mtimeMs === this.cachedMtimeMs) {
      return this.cachedConfig;
    }

    try {
      const raw = await fs.readFile(this.configPath, 'utf8');
      const parsed = fileAccessConfigSchema.parse(JSON.parse(raw));
      this.cachedMtimeMs = stat.mtimeMs;
      this.cachedConfig = parsed;
      return parsed;
    } catch {
      this.cachedMtimeMs = stat.mtimeMs;
      this.cachedConfig = createDefaultFileAccessConfig();
      return this.cachedConfig;
    }
  }

  async listDirs(): Promise<{ config: FileAccessConfig; items: AllowedDirStatus[] }> {
    const config = await this.load();
    const items = await Promise.all(
      config.allowedDirs.map(async (dir) => {
        try {
          const st = await fs.stat(dir);
          return { dir, exists: st.isDirectory() };
        } catch {
          return { dir, exists: false };
        }
      }),
    );
    return { config, items };
  }

  async addDir(rawDir: string): Promise<{ added: boolean; normalizedDir: string; config: FileAccessConfig }> {
    const trimmed = rawDir.trim();
    if (!trimmed) {
      throw new Error('目录路径不能为空');
    }

    const candidate = path.resolve(trimmed);
    let stat;
    try {
      stat = await fs.stat(candidate);
    } catch {
      throw new Error(`目录不存在: ${candidate}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`目标路径不是目录: ${candidate}`);
    }

    const normalizedDir = await fs.realpath(candidate);
    if (isForbiddenRootDir(normalizedDir)) {
      throw new Error(`安全拦截：禁止将磁盘根目录 ${normalizedDir} 加入远程阅读白名单`);
    }

    const current = await this.load();
    if (current.allowedDirs.includes(normalizedDir)) {
      return { added: false, normalizedDir, config: current };
    }

    const next: FileAccessConfig = {
      ...current,
      allowedDirs: [...current.allowedDirs, normalizedDir],
    };
    await atomicWriteJson(this.configPath, next);
    this.cachedMtimeMs = -1;
    this.cachedConfig = next;
    return { added: true, normalizedDir, config: next };
  }

  async removeDir(targetOrIndex: string): Promise<{ removedDir: string | null; config: FileAccessConfig }> {
    const current = await this.load();
    const trimmed = targetOrIndex.trim();
    if (!trimmed) {
      return { removedDir: null, config: current };
    }

    let matchIndex = -1;
    if (/^\d+$/.test(trimmed)) {
      const idx = Number(trimmed) - 1;
      if (idx >= 0 && idx < current.allowedDirs.length) {
        matchIndex = idx;
      }
    }

    if (matchIndex === -1) {
      const absCandidate = path.resolve(trimmed);
      const realCandidate = await fs.realpath(absCandidate).catch(() => absCandidate);
      matchIndex = current.allowedDirs.findIndex(
        (dir) => dir === trimmed || dir === absCandidate || dir === realCandidate,
      );
    }

    if (matchIndex === -1) {
      return { removedDir: null, config: current };
    }

    const removedDir = current.allowedDirs[matchIndex] ?? null;
    const next: FileAccessConfig = {
      ...current,
      allowedDirs: current.allowedDirs.filter((_, idx) => idx !== matchIndex),
    };
    await atomicWriteJson(this.configPath, next);
    this.cachedMtimeMs = -1;
    this.cachedConfig = next;
    return { removedDir, config: next };
  }

  async clearDirs(): Promise<FileAccessConfig> {
    const current = await this.load();
    const next: FileAccessConfig = {
      ...current,
      allowedDirs: [],
    };
    await atomicWriteJson(this.configPath, next);
    this.cachedMtimeMs = -1;
    this.cachedConfig = next;
    return next;
  }
}
