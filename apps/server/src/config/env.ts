import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

export function getPocketAgentHome(rawEnv: NodeJS.ProcessEnv = process.env): string {
  return rawEnv.PAGT_HOME
    ? path.resolve(rawEnv.PAGT_HOME)
    : path.join(os.homedir(), '.pocket-agent');
}

export function normalizePublicEndpoint(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const cleaned = withScheme.replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error(`公网域名格式无效: ${raw}`);
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new Error(`公网域名必须为有效的 http(s) 地址: ${raw}`);
  }
  return cleaned;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_ENDPOINT: z.string().url().optional(),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  TRUST_PROXY: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  DEV_BYPASS_AUTH: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  DEV_LAN_MODE: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  LAN_LISTEN: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  PAGT_HOME: z.string().optional(),
});

export interface ServerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  publicEndpoint: string;
  explicitPublicEndpoint?: string;
  corsOrigins: string[];
  trustProxy: boolean;
  devBypassAuth: boolean;
  devLanMode: boolean;
  lanListen: boolean;
  lanEndpoint?: string;
  homeDir: string;
  dataDir: string;
  agentsConfigPath: string;
  fileAccessConfigPath?: string;
}

const VIRTUAL_NIC_PATTERN =
  /^(utun|tun|tap|docker|br-|veth|vmnet|vboxnet|virbr|awdl|llw|lo|tailscale|wg|zt|feth|bridge|vnic|anpi)/i;
const PRIMARY_NIC_PATTERN = /^(en0|wlan0|wi-?fi)$/i;
const PHYSICAL_NIC_PATTERN = /^(en\d+|wlan\d+|wlp\S+|eth\d+|enp\S+|ethernet)/i;

function isVirtualInterface(name: string, entry: os.NetworkInterfaceInfo): boolean {
  if (VIRTUAL_NIC_PATTERN.test(name)) return true;
  if (entry.mac === '00:00:00:00:00:00') return true;
  if (entry.netmask === '255.255.255.252' || entry.netmask === '255.255.255.255') return true;
  if (entry.address.startsWith('169.254.')) return true;
  return false;
}

function getNicPriority(name: string): number {
  if (PRIMARY_NIC_PATTERN.test(name)) return 0;
  if (PHYSICAL_NIC_PATTERN.test(name)) return 1;
  return 2;
}

function getIpPriority(ip: string): number {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  return 3;
}

export function detectLanIpv4(): string | undefined {
  const ifaces = os.networkInterfaces();
  const physicalCandidates: Array<{ name: string; address: string }> = [];
  const allCandidates: Array<{ name: string; address: string }> = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        const item = { name, address: entry.address };
        allCandidates.push(item);
        if (!isVirtualInterface(name, entry)) {
          physicalCandidates.push(item);
        }
      }
    }
  }

  const pool = physicalCandidates.length > 0 ? physicalCandidates : allCandidates;
  if (pool.length === 0) return undefined;

  pool.sort((a, b) => {
    const nicDiff = getNicPriority(a.name) - getNicPriority(b.name);
    if (nicDiff !== 0) return nicDiff;
    return getIpPriority(a.address) - getIpPriority(b.address);
  });

  return pool[0]?.address;
}

export function resolveLiveEndpoints(
  config: Pick<ServerConfig, 'lanListen' | 'port' | 'explicitPublicEndpoint'>,
): { publicEndpoint: string; lanEndpoint?: string } {
  const lanIp = config.lanListen ? detectLanIpv4() : undefined;
  const lanEndpoint = lanIp ? `http://${lanIp}:${config.port}` : undefined;
  const publicEndpoint =
    config.explicitPublicEndpoint ?? lanEndpoint ?? `http://127.0.0.1:${config.port}`;
  return { publicEndpoint, lanEndpoint };
}

function isAllowedLanBindHost(host: string): boolean {
  if (host === '0.0.0.0' || host === '127.0.0.1') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

export function loadServerConfig(
  rawEnv: NodeJS.ProcessEnv = process.env,
  serverRoot: string = path.resolve(import.meta.dirname, '../..'),
): ServerConfig {
  const normalizedPublic = normalizePublicEndpoint(rawEnv.PUBLIC_ENDPOINT);
  const parsed = envSchema.parse({
    ...rawEnv,
    ...(normalizedPublic ? { PUBLIC_ENDPOINT: normalizedPublic } : { PUBLIC_ENDPOINT: undefined }),
  });

  if (parsed.DEV_BYPASS_AUTH && parsed.NODE_ENV !== 'development') {
    throw new Error(
      'Security violation: DEV_BYPASS_AUTH is strictly forbidden outside NODE_ENV=development',
    );
  }

  if (parsed.DEV_LAN_MODE && parsed.NODE_ENV !== 'development') {
    throw new Error(
      'Security violation: DEV_LAN_MODE is strictly forbidden outside NODE_ENV=development',
    );
  }

  const devLanMode = Boolean(parsed.DEV_LAN_MODE);
  const lanListen = Boolean(parsed.LAN_LISTEN) || devLanMode;
  const requestedHost = parsed.HOST ?? (lanListen ? '0.0.0.0' : '127.0.0.1');

  if (lanListen) {
    if (!isAllowedLanBindHost(requestedHost)) {
      throw new Error(
        `Security violation: invalid HOST=${requestedHost} (only 127.0.0.1, 0.0.0.0, or RFC1918 private IPv4 allowed)`,
      );
    }
  } else if (requestedHost !== '127.0.0.1') {
    throw new Error(
      `Security violation: server MUST bind strictly to 127.0.0.1 (got HOST=${requestedHost})`,
    );
  }

  const explicitPublicEndpoint = parsed.PUBLIC_ENDPOINT;
  const { publicEndpoint, lanEndpoint } = resolveLiveEndpoints({
    lanListen,
    port: parsed.PORT,
    explicitPublicEndpoint,
  });
  const corsOrigins = parsed.CORS_ORIGIN.split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const homeDir = getPocketAgentHome(rawEnv);
  const localDevAgentsConfig = path.join(serverRoot, 'agents.config.json');
  const resolvedAgentsConfigPath =
    parsed.PAGT_HOME || rawEnv.POCKET_AGENT_CLI_MODE === '1' || !fs.existsSync(localDevAgentsConfig)
      ? path.join(homeDir, 'agents.config.json')
      : localDevAgentsConfig;

  return {
    nodeEnv: parsed.NODE_ENV,
    host: requestedHost,
    port: parsed.PORT,
    publicEndpoint,
    explicitPublicEndpoint,
    corsOrigins,
    trustProxy: parsed.TRUST_PROXY,
    devBypassAuth: Boolean(parsed.DEV_BYPASS_AUTH),
    devLanMode,
    lanListen,
    lanEndpoint,
    homeDir,
    dataDir: path.join(homeDir, 'data'),
    agentsConfigPath: resolvedAgentsConfigPath,
    fileAccessConfigPath: path.join(homeDir, 'file-access.json'),
  };
}
