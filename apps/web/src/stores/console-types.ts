import type {
  AgentControlPayload,
  AgentState,
  AgentToolState,
  ExternalSessionCardsPayload,
  ExternalSessionInfo,
  ExternalSessionProvider,
  FileProbeAck,
  FileProbeRequest,
  FileReadAck,
  FileReadRequest,
  PairAccessMode,
  SessionBootstrapAck,
  SessionResumeAck,
  StreamCardPayload,
  SyncBatchPayload,
} from '@pocket-agent/shared';
import type { DeviceBinding, PendingApprovalInfo } from '../auth/auth-client.js';
import type { HostEntry } from '../auth/host-registry.js';
import type { ConnectionStatus } from '../socket/socket-client.js';

export interface CardEntry {
  seq: number;
  timestamp: number;
  card: StreamCardPayload;
  isHistory?: boolean;
}

export interface SyncNotice {
  count: number;
  fromSeq: number;
  toSeq: number;
  truncated: boolean;
}

export type InboxViewMode = 'status' | 'project' | 'client';
export type CollapsedGroupsMap = Record<InboxViewMode, Record<string, boolean>>;
export type UnreadLevel = 'info' | 'approval';

export interface ObservedExternalSession extends ExternalSessionCardsPayload {
  loading?: boolean;
  resuming?: boolean;
}

export interface GrainPourEvent {
  id: number;
  agentId: string;
  text: string;
  tone: 'cyan' | 'emerald' | 'amber';
}

export type GrainPourListener = (ev: GrainPourEvent) => void;
export type TerminalListener = (agentId: string, mode: 'reset' | 'append', data: string) => void;

export interface HostSummary {
  host: HostEntry;
  paired: boolean | null;
  binding: DeviceBinding | null;
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  pendingApprovalCount: number;
  activeSessionCount: number;
  activeAgentIds: string[];
  totalUnreadCount: number;
}

export interface PairDeviceParams {
  endpoint: string;
  pairingCode: string;
  deviceName: string;
  mode?: PairAccessMode;
  label?: string;
  onPendingApproval?: (info: PendingApprovalInfo) => void;
  signal?: AbortSignal;
}

export interface DraftSessionState {
  draftId: string;
  toolId: string;
  toolName: string;
  cwd: string;
  pendingRequestId?: string;
  pendingInstanceId?: string;
  isBlankTerminal?: boolean;
  pendingPrompt?: string;
  errorMessage?: string;
}

export interface ConsoleContextValue {
  hosts: HostSummary[];
  activeHostId: string;
  activeHost: HostSummary | null;
  otherHostsPendingApprovalCount: number;
  selectHost: (hostId: string) => void;
  renameHost: (hostId: string, label: string) => void;
  removeHost: (hostId: string) => Promise<void>;
  reconnectHost: (hostId: string) => void;
  paired: boolean | null;
  binding: DeviceBinding | null;
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  agents: AgentState[];
  tools: AgentToolState[];
  selectedAgentId: string;
  draftSession: DraftSessionState | null;
  inboxViewMode: InboxViewMode;
  collapsedGroupsByMode: CollapsedGroupsMap;
  inboxShowSubagents: boolean;
  inboxQuery: string;
  setInboxViewMode: (mode: InboxViewMode) => void;
  toggleInboxGroup: (mode: InboxViewMode, groupKey: string) => void;
  setAllInboxGroupsCollapsed: (mode: InboxViewMode, groupKeys: string[], collapsed: boolean) => void;
  setInboxShowSubagents: (show: boolean | ((prev: boolean) => boolean)) => void;
  setInboxQuery: (query: string) => void;
  unreadSessions: Record<string, UnreadLevel>;
  markSessionRead: (sessionKey: string) => void;
  setConsoleOpen: (open: boolean) => void;
  grainEffectEnabled: boolean;
  setGrainEffectEnabled: (enabled: boolean) => void;
  subscribeGrainPour: (listener: GrainPourListener) => () => void;
  cardsByAgent: Record<string, CardEntry[]>;
  rawOutputByAgent: Record<string, string>;
  syncNoticeByAgent: Record<string, SyncNotice | null>;
  lastSeqByAgent: Record<string, number>;
  externalSessions: ExternalSessionInfo[];
  observedSession: ObservedExternalSession | null;
  pairDevice: (params: PairDeviceParams) => Promise<DeviceBinding>;
  connectSocket: () => void;
  disconnectSocket: () => void;
  reconnectWithEndpoint: (endpoint: string) => void;
  unbindDevice: () => Promise<void>;
  selectAgent: (agentId: string) => void;
  controlAgent: (
    agentId: string,
    action: AgentControlPayload['action'],
    options?: { cwd?: string; initialPrompt?: string },
  ) => void;
  sendInput: (agentId: string, text: string) => void;
  sendRaw: (agentId: string, data: string) => void;
  sendSignal: (agentId: string, signal: 'SIGINT' | 'SIGTERM') => void;
  resizeTerminal: (agentId: string, cols: number, rows: number) => void;
  dismissSyncNotice: (agentId: string) => void;
  subscribeTerminal: (listener: TerminalListener) => () => void;
  observeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  clearObservedSession: () => void;
  resumeSession: (
    provider: ExternalSessionProvider,
    sessionId: string,
  ) => Promise<SessionResumeAck>;
  openDraftSession: (toolId: string, cwd: string) => void;
  clearDraftSession: () => void;
  bootstrapDraftSession: (initialPrompt: string) => Promise<SessionBootstrapAck>;
  spawnBlankPendingTerminal: () => Promise<SessionBootstrapAck>;
  cancelPendingDraft: () => void;
  recheckInstalledAgents: () => Promise<AgentToolState[]>;
  probeFiles: (payload: FileProbeRequest) => Promise<FileProbeAck>;
  readFile: (payload: FileReadRequest) => Promise<FileReadAck>;
}

export function mergeCardEntries(existing: CardEntry[], incoming: CardEntry[]): CardEntry[] {
  const seen = new Set(existing.map((c) => c.seq));
  const additions = incoming.filter((c) => !seen.has(c.seq));
  if (additions.length === 0) return existing;
  return [...existing, ...additions].slice(-200);
}

export function markCardResolved(
  cards: CardEntry[],
  targetSeq: number,
  resolution: 'approved' | 'rejected',
): CardEntry[] {
  return cards.map((item) =>
    item.seq === targetSeq && item.card.kind === 'approval'
      ? { ...item, card: { ...item.card, resolved: resolution } }
      : item,
  );
}

export function extractSyncBatchDelta(batch: SyncBatchPayload): {
  newCards: CardEntry[];
  appendedRaw: string;
} {
  const newCards: CardEntry[] = [];
  let appendedRaw = '';
  for (const entry of batch.entries) {
    if (entry.type === 'card' && 'kind' in entry.payload) {
      newCards.push({ seq: entry.seq, timestamp: entry.timestamp, card: entry.payload });
    } else if (entry.type === 'output' && 'chunk' in entry.payload) {
      appendedRaw += entry.payload.chunk;
    }
  }
  return { newCards, appendedRaw };
}
