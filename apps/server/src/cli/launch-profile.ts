import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

const launchProfileSchema = z.object({
  port: z.number().int().min(1).max(65535).optional(),
  host: z.string().min(1).optional(),
  publicEndpoint: z.string().url().optional(),
  updatedAt: z.number().optional(),
});

export type LaunchProfile = z.infer<typeof launchProfileSchema>;

export function getLaunchProfilePath(dataDir: string): string {
  return path.join(dataDir, 'launch-profile.json');
}

export async function readLaunchProfile(dataDir: string): Promise<LaunchProfile> {
  try {
    const raw = await fs.readFile(getLaunchProfilePath(dataDir), 'utf8');
    const parsed = launchProfileSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export async function writeLaunchProfile(
  dataDir: string,
  profile: LaunchProfile,
): Promise<LaunchProfile> {
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const normalized: LaunchProfile = {
    ...(typeof profile.port === 'number' ? { port: profile.port } : {}),
    ...(profile.host ? { host: profile.host } : {}),
    ...(profile.publicEndpoint ? { publicEndpoint: profile.publicEndpoint } : {}),
    updatedAt: Date.now(),
  };
  const target = getLaunchProfilePath(dataDir);
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, `${JSON.stringify(normalized, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  await fs.rename(tmp, target);
  await fs.chmod(target, 0o600).catch(() => undefined);
  return normalized;
}

export async function updateLaunchProfile(
  dataDir: string,
  patch: Partial<Pick<LaunchProfile, 'port' | 'host' | 'publicEndpoint'>>,
): Promise<LaunchProfile> {
  const current = await readLaunchProfile(dataDir);
  const next: LaunchProfile = {
    port: patch.port !== undefined ? patch.port : current.port,
    host: patch.host !== undefined ? patch.host : current.host,
    publicEndpoint:
      'publicEndpoint' in patch ? patch.publicEndpoint : current.publicEndpoint,
  };
  return writeLaunchProfile(dataDir, next);
}
