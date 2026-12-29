import { io, type Socket } from 'socket.io-client';
import {
  SOCKET_EVENTS,
  type AgentCardEvent,
  type AgentControlPayload,
  type AgentInputPayload,
  type AgentOutputEvent,
  type AgentRawPayload,
  type AgentResetEvent,
  type AgentResizePayload,
  type AgentSignalPayload,
  type AgentSnapshotPayload,
  type AgentStatusEvent,
  type ExternalSessionCardsPayload,
  type FileProbeAck,
  type FileProbeRequest,
  type FileReadAck,
  type FileReadRequest,
  type SessionBootstrapAck,
  type SessionBootstrapCommittedEvent,
  type SessionBootstrapFailedEvent,
  type SessionBootstrapPayload,
  type SessionCancelPendingPayload,
  type SessionRefPayload,
  type SessionResumeAck,
  type SessionsListPayload,
  type SyncBatchPayload,
  type SyncPullPayload,
} from '@pocket-agent/shared';
import { AuthUnauthorizedError, type AuthClient } from '../auth/auth-client.js';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'auth_error';

export interface SocketClientCallbacks {
  onConnectionChange: (status: ConnectionStatus, detail?: string) => void;
  onSnapshot: (payload: AgentSnapshotPayload) => void;
  onOutput: (event: AgentOutputEvent) => void;
  onStatus: (event: AgentStatusEvent) => void;
  onCard: (event: AgentCardEvent) => void;
  onSyncBatch: (batch: SyncBatchPayload) => void;
  onReset?: (event: AgentResetEvent) => void;
  onSessionsList?: (payload: SessionsListPayload) => void;
  onSessionCards?: (payload: ExternalSessionCardsPayload) => void;
  onBootstrapCommitted?: (event: SessionBootstrapCommittedEvent) => void;
  onBootstrapFailed?: (event: SessionBootstrapFailedEvent) => void;
}

const INITIAL_RETRY_MS = 1500;
const MAX_RETRY_MS = 8000;

export class SocketClient {
  private socket: Socket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = INITIAL_RETRY_MS;
  private manualDisconnect = false;
  private readonly authClient: AuthClient;
  private readonly callbacks: SocketClientCallbacks;
  private readonly ioFactory: typeof io;

  constructor(
    authClient: AuthClient,
    callbacks: SocketClientCallbacks,
    ioFactory: typeof io = io,
  ) {
    this.authClient = authClient;
    this.callbacks = callbacks;
    this.ioFactory = ioFactory;
  }

  connect(): void {
    this.clearRetryTimer();
    this.teardownSocket();
    this.manualDisconnect = false;

    const binding = this.authClient.getBinding();
    if (!binding) {
      this.callbacks.onConnectionChange('disconnected');
      return;
    }

    this.callbacks.onConnectionChange('connecting');

    const parsedEndpoint = new URL(binding.endpoint);
    const basePath = parsedEndpoint.pathname.replace(/\/+$/, '');
    const socketPath = basePath && basePath !== '/' ? `${basePath}/socket.io` : '/socket.io';

    const socket = this.ioFactory(parsedEndpoint.origin, {
      path: socketPath,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: INITIAL_RETRY_MS,
      reconnectionDelayMax: MAX_RETRY_MS,
      auth: (cb) => {
        void this.authClient
          .prepareSocketAuth()
          .then((payload) => {
            if (this.socket !== socket || this.manualDisconnect) return;
            cb(payload);
          })
          .catch((err) => {
            if (this.socket !== socket || this.manualDisconnect) return;
            const msg = err instanceof Error ? err.message : String(err);
            const isUnauthorized = err instanceof AuthUnauthorizedError || msg.includes('401');
            // Never call cb({}) — avoid sending invalid handshake & burning rate-limit tokens
            this.teardownSocket();
            if (isUnauthorized) {
              this.callbacks.onConnectionChange('auth_error', '401 Unauthorized · 设备凭证失效或已吊销');
              return;
            }
            this.callbacks.onConnectionChange('reconnecting', msg);
            this.scheduleReconnect();
          });
      },
    });

    socket.on('connect', () => {
      this.retryDelayMs = INITIAL_RETRY_MS;
      this.callbacks.onConnectionChange('connected');
    });

    socket.on('disconnect', (reason) => {
      if (reason === 'io client disconnect') {
        this.callbacks.onConnectionChange('disconnected');
      } else if (reason === 'io server disconnect') {
        this.callbacks.onConnectionChange('auth_error', '服务端已主动断开（设备可能已被吊销）');
      } else {
        this.callbacks.onConnectionChange('reconnecting', reason);
      }
    });

    socket.on('connect_error', (err) => {
      if (err.message.includes('401')) {
        this.callbacks.onConnectionChange('auth_error', '401 Unauthorized · 验签未通过或设备已吊销');
        this.teardownSocket();
      } else {
        this.callbacks.onConnectionChange('reconnecting', err.message);
      }
    });

    socket.on(SOCKET_EVENTS.AGENT_SNAPSHOT, (payload: AgentSnapshotPayload) => {
      this.callbacks.onSnapshot(payload);
    });
    socket.on(SOCKET_EVENTS.AGENT_OUTPUT, (ev: AgentOutputEvent) => {
      this.callbacks.onOutput(ev);
    });
    socket.on(SOCKET_EVENTS.AGENT_STATUS, (ev: AgentStatusEvent) => {
      this.callbacks.onStatus(ev);
    });
    socket.on(SOCKET_EVENTS.AGENT_CARD, (ev: AgentCardEvent) => {
      this.callbacks.onCard(ev);
    });
    socket.on(SOCKET_EVENTS.SYNC_BATCH, (batch: SyncBatchPayload) => {
      this.callbacks.onSyncBatch(batch);
    });
    socket.on(SOCKET_EVENTS.AGENT_RESET, (ev: AgentResetEvent) => {
      this.callbacks.onReset?.(ev);
    });
    socket.on(SOCKET_EVENTS.SESSIONS_LIST, (payload: SessionsListPayload) => {
      this.callbacks.onSessionsList?.(payload);
    });
    socket.on(SOCKET_EVENTS.SESSION_CARDS, (payload: ExternalSessionCardsPayload) => {
      this.callbacks.onSessionCards?.(payload);
    });
    socket.on(SOCKET_EVENTS.SESSION_BOOTSTRAP_COMMITTED, (ev: SessionBootstrapCommittedEvent) => {
      this.callbacks.onBootstrapCommitted?.(ev);
    });
    socket.on(SOCKET_EVENTS.SESSION_BOOTSTRAP_FAILED, (ev: SessionBootstrapFailedEvent) => {
      this.callbacks.onBootstrapFailed?.(ev);
    });

    this.socket = socket;
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.clearRetryTimer();
    this.teardownSocket();
    this.callbacks.onConnectionChange('disconnected');
  }

  controlAgent(payload: AgentControlPayload): void {
    this.socket?.emit(SOCKET_EVENTS.AGENT_CONTROL, payload);
  }

  sendInput(payload: AgentInputPayload): void {
    this.socket?.emit(SOCKET_EVENTS.AGENT_INPUT, payload);
  }

  sendRaw(payload: AgentRawPayload): void {
    this.socket?.emit(SOCKET_EVENTS.AGENT_RAW, payload);
  }

  sendSignal(payload: AgentSignalPayload): void {
    this.socket?.emit(SOCKET_EVENTS.AGENT_SIGNAL, payload);
  }

  resize(payload: AgentResizePayload): void {
    this.socket?.emit(SOCKET_EVENTS.AGENT_RESIZE, payload);
  }

  pullSync(payload: SyncPullPayload): void {
    this.socket?.emit(SOCKET_EVENTS.SYNC_PULL, payload);
  }

  observeSession(payload: SessionRefPayload): void {
    this.socket?.emit(SOCKET_EVENTS.SESSION_OBSERVE, payload);
  }

  bootstrapSession(payload: SessionBootstrapPayload): Promise<SessionBootstrapAck> {
    return new Promise((resolve) => {
      const sock = this.socket;
      if (!sock || !sock.connected) {
        resolve({
          ok: false,
          error: '当前未连接到电脑端，请稍后重试',
        });
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({
          ok: false,
          error: '启动请求超时，请检查电脑端连接后重试',
        });
      }, 5000);
      sock.emit(SOCKET_EVENTS.SESSION_BOOTSTRAP, payload, (ack?: SessionBootstrapAck) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(
          ack ?? {
            ok: false,
            error: '服务端未返回确认信息',
          },
        );
      });
    });
  }

  cancelPendingSession(payload: SessionCancelPendingPayload): void {
    this.socket?.emit(SOCKET_EVENTS.SESSION_CANCEL_PENDING, payload);
  }

  resumeSession(payload: SessionRefPayload): Promise<SessionResumeAck> {
    return new Promise((resolve) => {
      const sock = this.socket;
      if (!sock || !sock.connected) {
        resolve({ ok: false, error: '当前未连接到电脑端' });
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: '接管请求超时，请重试' });
      }, 6000);
      sock.emit(SOCKET_EVENTS.SESSION_RESUME, payload, (ack?: SessionResumeAck) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ack ?? { ok: true, instanceId: payload.provider });
      });
    });
  }

  probeInstalledAgents(): Promise<AgentSnapshotPayload> {
    return new Promise((resolve) => {
      const sock = this.socket;
      if (!sock || !sock.connected) {
        resolve({ agents: [], tools: [] });
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ agents: [], tools: [] });
      }, 3000);
      sock.emit(SOCKET_EVENTS.AGENT_PROBE_INSTALL, (payload?: AgentSnapshotPayload) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(payload ?? { agents: [], tools: [] });
      });
    });
  }

  probeFiles(payload: FileProbeRequest): Promise<FileProbeAck> {
    return new Promise((resolve) => {
      const sock = this.socket;
      if (!sock || !sock.connected) {
        resolve({ ok: false, results: [], error: '宿主机未连接，无法探测文件' });
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, results: [], error: '文件探测请求超时' });
      }, 5000);
      sock.emit(SOCKET_EVENTS.FILE_PROBE, payload, (ack?: FileProbeAck) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ack ?? { ok: false, results: [], error: '宿主机未返回探测结果' });
      });
    });
  }

  readFile(payload: FileReadRequest): Promise<FileReadAck> {
    return new Promise((resolve) => {
      const sock = this.socket;
      if (!sock || !sock.connected) {
        resolve({ ok: false, status: 'read_error', reason: '宿主机未连接，无法读取文件' });
        return;
      }
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, status: 'read_error', reason: '读取文件超时，请检查网络连接后重试' });
      }, 10_000);
      sock.emit(SOCKET_EVENTS.FILE_READ, payload, (ack?: FileReadAck) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ack ?? { ok: false, status: 'read_error', reason: '宿主机未返回文件内容' });
      });
    });
  }

  private teardownSocket(): void {
    if (!this.socket) return;
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = null;
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || this.retryTimer !== null) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(this.retryDelayMs * 2, MAX_RETRY_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.manualDisconnect) {
        this.connect();
      }
    }, delay);
  }
}
