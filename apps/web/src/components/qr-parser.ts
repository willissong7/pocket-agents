import {
  PAIR_ACCESS_MODES,
  qrPayloadSchema,
  type PairAccessMode,
  type QrPayload,
} from '@pocket-agent/shared';

export interface ParsedPairHash {
  pairingCode: string;
  mode?: PairAccessMode;
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

function parseModeValue(raw: string | null | undefined): PairAccessMode | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  return (PAIR_ACCESS_MODES as readonly string[]).includes(lower)
    ? (lower as PairAccessMode)
    : undefined;
}

/**
 * 解析 URL Hash 中的统一双模式配对参数：
 * - `#pair=123456&mode=lan|public`
 * - 向下兼容旧版 `#pair=123456`
 */
export function parsePairHash(hash: string): ParsedPairHash | null {
  const cleaned = hash.trim();
  if (!cleaned) return null;
  const pairMatch = cleaned.match(/(?:^#|&)pair=(\d{6})(?:&|$)/);
  if (!pairMatch?.[1]) return null;
  const modeMatch = cleaned.match(/(?:^#|&)mode=([a-zA-Z]+)(?:&|$)/);
  const mode = parseModeValue(modeMatch?.[1]);
  return mode ? { pairingCode: pairMatch[1], mode } : { pairingCode: pairMatch[1] };
}

function normalizeUrlEndpoint(url: URL): string {
  const basePath = url.pathname.replace(/\/+$/, '');
  return basePath && basePath !== '/' ? `${url.origin}${basePath}` : url.origin;
}

function preserveHttpsGatewayOrigin(payload: QrPayload, currentOrigin?: string): QrPayload {
  if (!currentOrigin) return payload;
  try {
    const currentUrl = new URL(currentOrigin);
    if (currentUrl.protocol !== 'https:') return payload;
    const targetUrl = new URL(payload.endpoint);
    if (isPrivateOrLocalHost(targetUrl.hostname)) {
      const next: QrPayload = {
        endpoint: normalizeUrlEndpoint(currentUrl),
        pairingCode: payload.pairingCode,
      };
      if (payload.mode) {
        next.mode = payload.mode === 'lan' ? 'public' : payload.mode;
      }
      return next;
    }
  } catch {
    return payload;
  }
  return payload;
}

/**
 * 解析终端配对二维码内容：
 * - 支持统一双模式 URL：`http(s)://<origin>/#pair=<6位配对码>&mode=lan|public`
 * - 兼容旧版 URL：`http(s)://<origin>/#pair=<6位配对码>` 与 JSON 格式
 * - 当在 HTTPS 公网网关下使用应用内扫码扫到局域网私有 IP 时，自动保留当前 HTTPS 网关 origin
 */
export function parseQrPayloadContent(raw: string, currentOrigin?: string): QrPayload {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('二维码内容为空');
  }

  let candidate: unknown;
  if (trimmed.startsWith('{')) {
    candidate = JSON.parse(trimmed);
  } else {
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      parsedUrl = null;
    }
    if (parsedUrl && (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:')) {
      const hashParsed = parsePairHash(parsedUrl.hash);
      const searchCode = parsedUrl.searchParams.get('pair');
      const pairingCode =
        hashParsed?.pairingCode ??
        (searchCode && /^\d{6}$/.test(searchCode) ? searchCode : undefined);
      if (!pairingCode) {
        throw new Error('配对链接中缺少 6 位配对码 (#pair=123456)');
      }
      const mode = hashParsed?.mode ?? parseModeValue(parsedUrl.searchParams.get('mode'));
      candidate = mode
        ? { endpoint: normalizeUrlEndpoint(parsedUrl), pairingCode, mode }
        : { endpoint: normalizeUrlEndpoint(parsedUrl), pairingCode };
    } else {
      candidate = JSON.parse(trimmed);
    }
  }

  const parsed = qrPayloadSchema.parse(candidate);
  return preserveHttpsGatewayOrigin(parsed, currentOrigin);
}
