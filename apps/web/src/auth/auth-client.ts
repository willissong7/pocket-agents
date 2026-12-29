import type {
  ChallengeResponse,
  PairAccessMode,
  PairClientInfo,
  PairPendingResponse,
  PairResponse,
  PairStatusResponse,
  SignatureFormat,
} from '@pocket-agent/shared';
import { collectClientInfo } from './client-info.js';
import { getBindingStorageKey, normalizeHostEndpoint } from './host-registry.js';
import type { IKeyProvider } from './key-provider.js';

export interface DeviceBinding {
  endpoint: string;
  deviceId: string;
  fingerprint: string;
  deviceName: string;
  sigFormat: SignatureFormat;
}

export interface PendingApprovalInfo {
  requestId: string;
  fingerprint: string;
  expiresAt: number;
}

export class AuthUnauthorizedError extends Error {
  constructor(message = '401 Unauthorized') {
    super(message);
    this.name = 'AuthUnauthorizedError';
  }
}

export class PairRejectedError extends Error {
  constructor(message = '电脑端已拒绝本次配对请求') {
    super(message);
    this.name = 'PairRejectedError';
  }
}

export class PairExpiredError extends Error {
  constructor(message = '电脑端 60 秒未确认，配对请求已超时失效') {
    super(message);
    this.name = 'PairExpiredError';
  }
}

export class PairCancelledError extends Error {
  constructor(message = '已取消等待电脑端审批') {
    super(message);
    this.name = 'PairCancelledError';
  }
}

export function getCurrentBaseEndpoint(): string {
  if (typeof window === 'undefined') {
    return 'http://127.0.0.1:3000';
  }
  const metaContent =
    typeof document !== 'undefined'
      ? document.querySelector('meta[name="pagt-base"]')?.getAttribute('content')
      : null;
  const normalizedMeta = metaContent ? metaContent.trim().replace(/\/+$/, '') : '';
  if (normalizedMeta && normalizedMeta !== '/' && normalizedMeta.startsWith('/')) {
    return `${window.location.origin}${normalizedMeta}`;
  }
  return window.location.origin;
}

export function normalizeEndpoint(raw: string): string {
  return normalizeHostEndpoint(raw);
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PairCancelledError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PairCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isPendingResponse(data: unknown): data is PairPendingResponse {
  return (
    Boolean(data) &&
    typeof data === 'object' &&
    (data as PairPendingResponse).status === 'pending_approval' &&
    typeof (data as PairPendingResponse).requestId === 'string' &&
    typeof (data as PairPendingResponse).requestSecret === 'string'
  );
}

export class AuthClient {
  private readonly keyProvider: IKeyProvider;
  private readonly storageKey: string;

  constructor(keyProvider: IKeyProvider, hostId?: string) {
    this.keyProvider = keyProvider;
    this.storageKey = getBindingStorageKey(hostId);
  }

  getBinding(): DeviceBinding | null {
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<DeviceBinding>;
      if (
        typeof parsed.endpoint === 'string' &&
        typeof parsed.deviceId === 'string' &&
        typeof parsed.fingerprint === 'string' &&
        typeof parsed.deviceName === 'string'
      ) {
        return {
          endpoint: parsed.endpoint,
          deviceId: parsed.deviceId,
          fingerprint: parsed.fingerprint,
          deviceName: parsed.deviceName,
          sigFormat: parsed.sigFormat ?? 'ieee-p1363',
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  async isPaired(): Promise<boolean> {
    const binding = this.getBinding();
    if (!binding) return false;
    return this.keyProvider.hasKey();
  }

  async pair(params: {
    endpoint: string;
    pairingCode: string;
    deviceName: string;
    mode?: PairAccessMode;
    clientInfo?: PairClientInfo;
    onPendingApproval?: (info: PendingApprovalInfo) => void;
    signal?: AbortSignal;
    pollIntervalMs?: number;
  }): Promise<DeviceBinding> {
    const endpoint = normalizeEndpoint(params.endpoint);
    const previous = this.getBinding();
    const replaceDeviceId =
      previous && previous.endpoint.replace(/\/+$/, '') === endpoint
        ? previous.deviceId
        : undefined;
    const keyInfo = await this.keyProvider.generateKeyPair();
    const clientInfo = params.clientInfo ?? collectClientInfo();

    try {
      const res = await fetch(`${endpoint}/auth/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: params.signal,
        body: JSON.stringify({
          pairingCode: params.pairingCode.trim(),
          publicKeySpki: keyInfo.publicKeySpki,
          sigFormat: keyInfo.sigFormat,
          deviceName: params.deviceName.trim(),
          ...(replaceDeviceId ? { replaceDeviceId } : {}),
          ...(params.mode ? { mode: params.mode } : {}),
          ...(clientInfo ? { clientInfo } : {}),
        }),
      });

      if (!res.ok) {
        throw new Error(
          res.status === 401
            ? '配对失败（401 Unauthorized）：配对码无效、已过期或已超过重试次数'
            : `配对请求失败（HTTP ${res.status}）`,
        );
      }

      const payload = (await res.json()) as PairResponse | PairPendingResponse;

      if (res.status === 202 || isPendingResponse(payload)) {
        if (!isPendingResponse(payload)) {
          throw new Error('服务端返回了异常的待审批响应');
        }

        params.onPendingApproval?.({
          requestId: payload.requestId,
          fingerprint: payload.fingerprint,
          expiresAt: payload.expiresAt,
        });

        const pollIntervalMs = params.pollIntervalMs ?? 1000;
        const approved = await this.pollPairApproval({
          endpoint,
          requestId: payload.requestId,
          requestSecret: payload.requestSecret,
          expiresAt: payload.expiresAt,
          pollIntervalMs,
          signal: params.signal,
        });

        const binding: DeviceBinding = {
          endpoint,
          deviceId: approved.deviceId,
          fingerprint: approved.fingerprint,
          deviceName: params.deviceName.trim(),
          sigFormat: keyInfo.sigFormat,
        };
        localStorage.setItem(this.storageKey, JSON.stringify(binding));
        return binding;
      }

      const binding: DeviceBinding = {
        endpoint,
        deviceId: payload.deviceId,
        fingerprint: payload.fingerprint,
        deviceName: params.deviceName.trim(),
        sigFormat: keyInfo.sigFormat,
      };
      localStorage.setItem(this.storageKey, JSON.stringify(binding));
      return binding;
    } catch (err) {
      await this.keyProvider.clear().catch(() => undefined);
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new PairCancelledError();
      }
      throw err;
    }
  }

  private async pollPairApproval(params: {
    endpoint: string;
    requestId: string;
    requestSecret: string;
    expiresAt: number;
    pollIntervalMs: number;
    signal?: AbortSignal;
  }): Promise<{ deviceId: string; fingerprint: string }> {
    while (true) {
      if (params.signal?.aborted) {
        throw new PairCancelledError();
      }

      await sleepWithAbort(params.pollIntervalMs, params.signal);

      const statusRes = await fetch(
        `${params.endpoint}/auth/pair/${encodeURIComponent(params.requestId)}`,
        {
          method: 'GET',
          headers: { 'x-pair-secret': params.requestSecret },
          signal: params.signal,
        },
      );

      if (statusRes.status === 401) {
        throw new PairExpiredError('配对审核状态已失效或凭证不匹配，请重新扫码');
      }
      if (!statusRes.ok) {
        throw new Error(`查询配对审批状态失败（HTTP ${statusRes.status}）`);
      }

      const data = (await statusRes.json()) as PairStatusResponse;
      if (data.status === 'approved' && data.deviceId && data.fingerprint) {
        return { deviceId: data.deviceId, fingerprint: data.fingerprint };
      }
      if (data.status === 'rejected') {
        throw new PairRejectedError();
      }
      if (data.status === 'expired') {
        throw new PairExpiredError();
      }

      if (Date.now() > params.expiresAt + 5_000) {
        throw new PairExpiredError();
      }
    }
  }

  async prepareSocketAuth(): Promise<{
    deviceId: string;
    challengeId: string;
    signature: string;
    sigFormat: SignatureFormat;
  }> {
    const binding = this.getBinding();
    if (!binding) {
      throw new Error('设备尚未绑定');
    }

    const res = await fetch(`${binding.endpoint}/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: binding.deviceId }),
    });

    if (!res.ok) {
      if (res.status === 401) {
        throw new AuthUnauthorizedError('401 Unauthorized');
      }
      throw new Error(`Challenge failed (${res.status})`);
    }

    const challenge = (await res.json()) as ChallengeResponse;
    const signed = await this.keyProvider.sign(challenge.nonce);

    return {
      deviceId: binding.deviceId,
      challengeId: challenge.challengeId,
      signature: signed.signature,
      sigFormat: signed.sigFormat,
    };
  }

  updateEndpoint(newEndpoint: string): DeviceBinding | null {
    const binding = this.getBinding();
    if (!binding) return null;
    const updated: DeviceBinding = {
      ...binding,
      endpoint: normalizeEndpoint(newEndpoint),
    };
    localStorage.setItem(this.storageKey, JSON.stringify(updated));
    return updated;
  }

  async unbind(): Promise<void> {
    localStorage.removeItem(this.storageKey);
    await this.keyProvider.clear();
  }
}
