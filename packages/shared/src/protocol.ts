import { z } from 'zod';
import {
  EXTERNAL_PROVIDERS,
  type AgentState,
  type AgentStatus,
  type AgentToolState,
  type ExternalSessionInfo,
  type ExternalSessionProvider,
  type LogEntry,
  type StreamCardPayload,
} from './agent.js';

export const SIGNATURE_FORMATS = ['ieee-p1363', 'der'] as const;
export type SignatureFormat = (typeof SIGNATURE_FORMATS)[number];

export const PAIR_ACCESS_MODES = ['lan', 'public'] as const;
export type PairAccessMode = (typeof PAIR_ACCESS_MODES)[number];

export const PAIR_APPROVAL_STATUSES = [
  'pending_approval',
  'approved',
  'rejected',
  'expired',
] as const;
export type PairApprovalStatus = (typeof PAIR_APPROVAL_STATUSES)[number];

export const CLIENT_FORM_FACTORS = ['mobile', 'tablet', 'desktop'] as const;
export type ClientFormFactor = (typeof CLIENT_FORM_FACTORS)[number];

export const CLIENT_DISPLAY_MODES = ['browser', 'pwa'] as const;
export type ClientDisplayMode = (typeof CLIENT_DISPLAY_MODES)[number];

export const pairClientInfoSchema = z.object({
  os: z.string().trim().min(1).max(48).optional(),
  browser: z.string().trim().min(1).max(48).optional(),
  formFactor: z.enum(CLIENT_FORM_FACTORS).optional(),
  displayMode: z.enum(CLIENT_DISPLAY_MODES).optional(),
  screen: z.string().trim().min(1).max(32).optional(),
  language: z.string().trim().min(1).max(32).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  origin: z.string().trim().min(1).max(256).optional(),
});

export type PairClientInfo = z.infer<typeof pairClientInfoSchema>;

export const pairRequestSchema = z.object({
  pairingCode: z.string().regex(/^\d{6}$/, 'pairingCode must be 6 digits'),
  publicKeySpki: z.string().min(16).max(2048),
  sigFormat: z.enum(SIGNATURE_FORMATS),
  deviceName: z.string().trim().min(1).max(80),
  replaceDeviceId: z.string().trim().min(1).max(128).optional(),
  mode: z.enum(PAIR_ACCESS_MODES).optional(),
  clientInfo: pairClientInfoSchema.optional(),
});

export type PairRequest = z.infer<typeof pairRequestSchema>;

export interface PairResponse {
  deviceId: string;
  fingerprint: string;
}

export interface PairPendingResponse {
  status: 'pending_approval';
  requestId: string;
  requestSecret: string;
  fingerprint: string;
  expiresAt: number;
}

export interface PairStatusResponse {
  status: PairApprovalStatus;
  deviceId?: string;
  fingerprint?: string;
  expiresAt?: number;
}

export const challengeRequestSchema = z.object({
  deviceId: z.string().trim().min(1).max(128),
});

export type ChallengeRequest = z.infer<typeof challengeRequestSchema>;

export interface ChallengeResponse {
  challengeId: string;
  nonce: string;
  expiresAt: number;
}

export const qrPayloadSchema = z.object({
  endpoint: z.string().url(),
  pairingCode: z.string().regex(/^\d{6}$/),
  mode: z.enum(PAIR_ACCESS_MODES).optional(),
});

export type QrPayload = z.infer<typeof qrPayloadSchema>;

export const socketAuthSchema = z.object({
  deviceId: z.string().trim().min(1).max(128),
  challengeId: z.string().trim().min(1).max(128),
  signature: z.string().trim().min(16).max(1024),
  sigFormat: z.enum(SIGNATURE_FORMATS),
});

export type SocketAuthPayload = z.infer<typeof socketAuthSchema>;

export const agentInputSchema = z.object({
  agentId: z.string().min(1).max(64),
  text: z.string().min(1).max(16384),
});

export type AgentInputPayload = z.infer<typeof agentInputSchema>;

export const agentRawSchema = z.object({
  agentId: z.string().min(1).max(64),
  data: z.string().min(1).max(4096),
});

export type AgentRawPayload = z.infer<typeof agentRawSchema>;

export const agentSignalSchema = z.object({
  agentId: z.string().min(1).max(64),
  signal: z.enum(['SIGINT', 'SIGTERM']),
});

export type AgentSignalPayload = z.infer<typeof agentSignalSchema>;

export const agentResizeSchema = z.object({
  agentId: z.string().min(1).max(64),
  cols: z.number().int().min(10).max(500),
  rows: z.number().int().min(4).max(200),
});

export type AgentResizePayload = z.infer<typeof agentResizeSchema>;

export const agentControlSchema = z.object({
  agentId: z.string().min(1).max(64),
  action: z.enum(['start', 'stop', 'restart']),
  cwd: z.string().trim().min(1).max(512).optional(),
  initialPrompt: z.string().trim().min(1).max(4096).optional(),
});

export type AgentControlPayload = z.infer<typeof agentControlSchema>;

export const syncPullSchema = z.object({
  agentId: z.string().min(1).max(64),
  lastSeq: z.number().int().min(0),
});

export type SyncPullPayload = z.infer<typeof syncPullSchema>;

export const sessionRefSchema = z.object({
  provider: z.enum(EXTERNAL_PROVIDERS),
  sessionId: z.string().min(4).max(128).regex(/^[a-zA-Z0-9._-]+$/),
});

export type SessionRefPayload = z.infer<typeof sessionRefSchema>;

export const sessionBootstrapSchema = z.object({
  clientRequestId: z.string().trim().min(1).max(64),
  toolId: z.string().trim().min(1).max(64),
  cwd: z.string().trim().min(1).max(512).optional(),
  mode: z.enum(['prompt', 'blank_terminal']).default('prompt'),
  initialPrompt: z.string().trim().min(1).max(16384).optional(),
});

export type SessionBootstrapPayload = z.infer<typeof sessionBootstrapSchema>;

export const sessionCancelPendingSchema = z.object({
  clientRequestId: z.string().trim().min(1).max(64).optional(),
  instanceId: z.string().trim().min(1).max(96).optional(),
});

export type SessionCancelPendingPayload = z.infer<typeof sessionCancelPendingSchema>;

export interface SessionBootstrapAck {
  ok: boolean;
  instanceId?: string;
  state?: AgentState;
  code?: 'UNKNOWN_TOOL' | 'NOT_INSTALLED' | 'MAX_SESSIONS_REACHED' | 'INVALID_PAYLOAD';
  error?: string;
}

export interface SessionBootstrapCommittedEvent {
  clientRequestId: string;
  instanceId: string;
  session: AgentState;
}

export interface SessionBootstrapFailedEvent {
  clientRequestId: string;
  instanceId?: string;
  code: 'SPAWN_FAILED' | 'EXITED_BEFORE_COMMIT' | 'TIMEOUT';
  message: string;
}

export interface SessionResumeAck {
  ok: boolean;
  instanceId?: string;
  reused?: boolean;
  code?: 'UNKNOWN_TOOL' | 'NOT_INSTALLED' | 'MAX_SESSIONS_REACHED' | 'INVALID_PAYLOAD';
  error?: string;
}

export const SOCKET_EVENTS = {
  AGENT_SNAPSHOT: 'agent:snapshot',
  AGENT_OUTPUT: 'agent:output',
  AGENT_STATUS: 'agent:status',
  AGENT_CARD: 'agent:card',
  AGENT_INPUT: 'agent:input',
  AGENT_RAW: 'agent:raw',
  AGENT_SIGNAL: 'agent:signal',
  AGENT_RESIZE: 'agent:resize',
  AGENT_CONTROL: 'agent:control',
  AGENT_RESET: 'agent:reset',
  AGENT_PROBE_INSTALL: 'agent:probe_install',
  SYNC_PULL: 'sync:pull',
  SYNC_BATCH: 'sync:batch',
  SESSIONS_LIST: 'sessions:list',
  SESSION_OBSERVE: 'session:observe',
  SESSION_CARDS: 'session:cards',
  SESSION_RESUME: 'session:resume',
  SESSION_BOOTSTRAP: 'session:bootstrap',
  SESSION_BOOTSTRAP_COMMITTED: 'session:bootstrap_committed',
  SESSION_BOOTSTRAP_FAILED: 'session:bootstrap_failed',
  SESSION_CANCEL_PENDING: 'session:cancel_pending',
  FILE_PROBE: 'file:probe',
  FILE_READ: 'file:read',
} as const;

export interface AgentSnapshotPayload {
  agents: AgentState[];
  tools?: AgentToolState[];
}

export interface AgentOutputEvent {
  agentId: string;
  seq: number;
  chunk: string;
  timestamp: number;
}

export interface AgentStatusEvent {
  agentId: string;
  seq: number;
  status: AgentStatus;
  exitCode?: number | null;
  pid?: number;
  timestamp: number;
  pendingApproval?: AgentState['pendingApproval'];
}

export interface AgentCardEvent {
  agentId: string;
  seq: number;
  timestamp: number;
  card: StreamCardPayload;
  /** 接管旧会话冷启动回放的历史上下文卡片；前端静默渲染，不触发新消息提示与动效 */
  isHistory?: boolean;
}

export interface SyncBatchPayload {
  agentId: string;
  fromSeq: number;
  toSeq: number;
  truncated: boolean;
  entries: LogEntry[];
  rawTail: string;
  agent: AgentState;
}

export interface SessionsListPayload {
  sessions: ExternalSessionInfo[];
}

export interface ExternalSessionCardItem {
  id: string;
  timestamp: number;
  card: StreamCardPayload;
}

export interface AgentResetEvent {
  agentId: string;
  reason: 'resume' | 'session_switched' | 'restart';
  timestamp: number;
}

export interface ExternalSessionCardsPayload {
  sessionId: string;
  provider: ExternalSessionProvider;
  title: string;
  cwd: string;
  cards: ExternalSessionCardItem[];
}
