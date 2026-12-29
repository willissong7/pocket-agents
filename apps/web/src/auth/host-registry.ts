import type { PairAccessMode } from '@pocket-agent/shared';
import { isPrivateOrLocalHost } from '../components/qr-parser.js';

export interface HostEntry {
  hostId: string;
  label: string;
  endpoint: string;
  mode: PairAccessMode;
  createdAt: number;
}

const HOSTS_STORAGE_KEY = 'pocket-agent:hosts';
const ACTIVE_HOST_STORAGE_KEY = 'pocket-agent:active-host';
const LEGACY_BINDING_KEY = 'pocket-agent:binding';

export function normalizeHostEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('宿主机地址格式无效，请输入完整 http(s):// 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('宿主机地址必须以 http:// 或 https:// 开头');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  return cleanPath && cleanPath !== '/' ? `${parsed.origin}${cleanPath}` : parsed.origin;
}

/**
 * 基于完整归一化 endpoint（origin + optional path）生成稳定的 hostId。
 * 同一浏览器的多台电脑严格以 hostId 隔离存储，彻底兼容局域网多 IP（basePath 均为空）与自有公网反代子路径两种部署模式。
 */
export function deriveHostId(endpoint: string): string {
  const normalized = normalizeHostEndpoint(endpoint).toLowerCase();
  // Dual 32-bit FNV-1a hashes yield a deterministic 16-hex-char identifier without async WebCrypto
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `host_${hex1}${hex2}`;
}

export function inferHostAccessMode(endpoint: string, explicit?: PairAccessMode): PairAccessMode {
  if (explicit) return explicit;
  try {
    const parsed = new URL(endpoint);
    if (isPrivateOrLocalHost(parsed.hostname)) return 'lan';
    return 'public';
  } catch {
    return 'lan';
  }
}

export function deriveDefaultHostLabel(endpoint: string, mode: PairAccessMode): string {
  try {
    const parsed = new URL(endpoint);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (mode === 'lan') {
      return `局域网主机 (${parsed.hostname})`;
    }
    return cleanPath ? `${parsed.hostname}${cleanPath}` : parsed.hostname;
  } catch {
    return '我的电脑';
  }
}

export function getBindingStorageKey(hostId?: string): string {
  return hostId ? `pocket-agent:binding:${hostId}` : LEGACY_BINDING_KEY;
}

function saveHostList(hosts: HostEntry[]): void {
  try {
    localStorage.setItem(HOSTS_STORAGE_KEY, JSON.stringify(hosts));
  } catch {
    // ignore quota errors
  }
}

function readRawHostList(): HostEntry[] | null {
  try {
    const raw = localStorage.getItem(HOSTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const valid: HostEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as HostEntry).hostId === 'string' &&
        typeof (item as HostEntry).endpoint === 'string'
      ) {
        const entry = item as Partial<HostEntry>;
        const endpoint = normalizeHostEndpoint(entry.endpoint!);
        const mode = inferHostAccessMode(endpoint, entry.mode);
        valid.push({
          hostId: entry.hostId!,
          label:
            typeof entry.label === 'string' && entry.label.trim()
              ? entry.label.trim()
              : deriveDefaultHostLabel(endpoint, mode),
          endpoint,
          mode,
          createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
        });
      }
    }
    return valid;
  } catch {
    return null;
  }
}

/**
 * 加载已登记的电脑列表；若检测到历史单机版 `pocket-agent:binding` 且尚未迁移，
 * 自动平滑迁移为首台电脑并复制绑定元数据到 `pocket-agent:binding:<hostId>`。
 */
export function loadHostRegistry(fallbackEndpoint?: string): {
  hosts: HostEntry[];
  migratedHostId?: string;
} {
  const existing = readRawHostList();
  if (existing && existing.length > 0) {
    return { hosts: existing };
  }

  // Try one-time migration from legacy single-host binding
  try {
    const legacyRaw = localStorage.getItem(LEGACY_BINDING_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as { endpoint?: string; deviceId?: string };
      if (typeof legacy.endpoint === 'string' && typeof legacy.deviceId === 'string') {
        const endpoint = normalizeHostEndpoint(legacy.endpoint);
        const hostId = deriveHostId(endpoint);
        const mode = inferHostAccessMode(endpoint);
        const entry: HostEntry = {
          hostId,
          label: deriveDefaultHostLabel(endpoint, mode),
          endpoint,
          mode,
          createdAt: Date.now(),
        };
        const targetKey = getBindingStorageKey(hostId);
        if (!localStorage.getItem(targetKey)) {
          localStorage.setItem(targetKey, legacyRaw);
        }
        saveHostList([entry]);
        return { hosts: [entry], migratedHostId: hostId };
      }
    }
  } catch {
    // Ignore malformed legacy storage
  }

  if (fallbackEndpoint) {
    try {
      const endpoint = normalizeHostEndpoint(fallbackEndpoint);
      const mode = inferHostAccessMode(endpoint);
      const entry: HostEntry = {
        hostId: deriveHostId(endpoint),
        label: deriveDefaultHostLabel(endpoint, mode),
        endpoint,
        mode,
        createdAt: Date.now(),
      };
      return { hosts: [entry] };
    } catch {
      return { hosts: [] };
    }
  }

  return { hosts: [] };
}

export function upsertHostEntry(params: {
  endpoint: string;
  mode?: PairAccessMode;
  label?: string;
}): { host: HostEntry; hosts: HostEntry[] } {
  const endpoint = normalizeHostEndpoint(params.endpoint);
  const hostId = deriveHostId(endpoint);
  const mode = inferHostAccessMode(endpoint, params.mode);
  const current = readRawHostList() ?? [];
  const existing = current.find((h) => h.hostId === hostId);
  const label =
    params.label?.trim() || existing?.label || deriveDefaultHostLabel(endpoint, mode);

  const nextEntry: HostEntry = existing
    ? { ...existing, endpoint, mode, label }
    : { hostId, label, endpoint, mode, createdAt: Date.now() };

  const nextList = existing
    ? current.map((h) => (h.hostId === hostId ? nextEntry : h))
    : [...current, nextEntry];

  saveHostList(nextList);
  return { host: nextEntry, hosts: nextList };
}

export function renameHostEntry(hostId: string, newLabel: string): HostEntry[] {
  const trimmed = newLabel.trim();
  const current = readRawHostList() ?? [];
  if (!trimmed) return current;
  const next = current.map((h) => (h.hostId === hostId ? { ...h, label: trimmed } : h));
  saveHostList(next);
  return next;
}

export function removeHostEntry(hostId: string): HostEntry[] {
  const current = readRawHostList() ?? [];
  const next = current.filter((h) => h.hostId !== hostId);
  saveHostList(next);
  if (getActiveHostId() === hostId) {
    setActiveHostId(next[0]?.hostId ?? null);
  }
  return next;
}

export function getActiveHostId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_HOST_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setActiveHostId(hostId: string | null): void {
  try {
    if (hostId) {
      localStorage.setItem(ACTIVE_HOST_STORAGE_KEY, hostId);
    } else {
      localStorage.removeItem(ACTIVE_HOST_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}
