import type {
  AgentCardEvent,
  AgentOutputEvent,
  AgentResetEvent,
  AgentSnapshotPayload,
  AgentState,
  AgentStatusEvent,
  AgentToolState,
  ExternalSessionInfo,
  ExternalSessionProvider,
  FileProbeAck,
  FileProbeRequest,
  FileReadAck,
  FileReadRequest,
  SessionBootstrapAck,
  SessionBootstrapCommittedEvent,
  SessionBootstrapFailedEvent,
  SessionResumeAck,
  SyncBatchPayload,
} from '@pocket-agent/shared';
import { AuthClient, type DeviceBinding } from '../auth/auth-client.js';
import type { HostEntry } from '../auth/host-registry.js';
import { WebCryptoKeyProvider } from '../auth/web-crypto-key-provider.js';
import {
  getAgentToolId,
  isAgentRunning,
  isExternalMirroredByManaged,
  isExternalSessionActive,
} from '../components/session-utils.js';
import { SocketClient, type ConnectionStatus } from '../socket/socket-client.js';
import {
  extractSyncBatchDelta,
  markCardResolved,
  mergeCardEntries,
  type CardEntry,
  type DraftSessionState,
  type GrainPourEvent,
  type HostSummary,
  type ObservedExternalSession,
  type SyncNotice,
  type UnreadLevel,
} from './console-types.js';

export interface HostRuntimeState {
  host: HostEntry;
  paired: boolean | null;
  binding: DeviceBinding | null;
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  agents: AgentState[];
  tools: AgentToolState[];
  selectedAgentId: string;
  draftSession: DraftSessionState | null;
  cardsByAgent: Record<string, CardEntry[]>;
  rawOutputByAgent: Record<string, string>;
  syncNoticeByAgent: Record<string, SyncNotice | null>;
  lastSeqByAgent: Record<string, number>;
  externalSessions: ExternalSessionInfo[];
  observedSession: ObservedExternalSession | null;
  unreadSessions: Record<string, UnreadLevel>;
}

function deriveFallbackTools(agents: AgentState[]): AgentToolState[] {
  const byTool = new Map<string, AgentToolState>();
  for (const a of agents) {
    const toolId = getAgentToolId(a);
    const existing = byTool.get(toolId);
    const runningInc = isAgentRunning(a) ? 1 : 0;
    if (existing) {
      existing.managedCount += runningInc;
      if (a.installed !== undefined) existing.installed = a.installed;
      if (a.externalActiveCount !== undefined) {
        existing.externalActiveCount = Math.max(existing.externalActiveCount ?? 0, a.externalActiveCount);
      }
      continue;
    }
    byTool.set(toolId, {
      id: toolId,
      name: a.name,
      command: a.command ?? toolId,
      adapterType: a.adapterType,
      cwd: a.cwd,
      installed: a.installed !== false,
      slashCommands: a.slashCommands,
      managedCount: runningInc,
      externalActiveCount: a.externalActiveCount ?? 0,
    });
  }
  return Array.from(byTool.values());
}

function normalizeCwdKey(cwd?: string): string {
  return (cwd ?? '').trim().replace(/\/+$/, '').toLowerCase();
}

function isManagedAgentRunning(agent: AgentState): boolean {
  return (
    agent.status === 'running' ||
    agent.status === 'waiting_input' ||
    agent.status === 'waiting_approval'
  );
}

export function buildHostSummary(state: HostRuntimeState): HostSummary {
  const pendingApprovalCount = state.agents.filter(
    (a) => a.status === 'waiting_approval',
  ).length;
  const activeManaged = state.agents.filter((a) => isAgentRunning(a));
  const activeExternals = state.externalSessions.filter(
    (s) =>
      !s.isSubagent &&
      isExternalSessionActive(s) &&
      !isExternalMirroredByManaged(s, activeManaged),
  );
  const activeAgentIds = Array.from(
    new Set([
      ...activeManaged.map((a) => getAgentToolId(a)),
      ...activeExternals.map((s) => s.provider),
    ]),
  );
  const totalUnreadCount = Object.keys(state.unreadSessions).length;

  return {
    host: state.host,
    paired: state.paired,
    binding: state.binding,
    connectionStatus: state.connectionStatus,
    connectionError: state.connectionError,
    pendingApprovalCount,
    activeSessionCount: activeManaged.length + activeExternals.length,
    activeAgentIds,
    totalUnreadCount,
  };
}

export interface HostRuntimeCallbacks {
  onStateChange: () => void;
  getViewingKeyForHost: (hostId: string) => string | null;
  onTerminal: (hostId: string, agentId: string, mode: 'reset' | 'append', data: string) => void;
  onGrainPour: (
    hostId: string,
    agentId: string,
    text: string | undefined,
    tone: GrainPourEvent['tone'],
    sessionKey?: string,
  ) => void;
}

/**
 * 单台电脑的独立运行时（封装专属 hostId 的 AuthClient + SocketClient + 会话状态），
 * 由 MultiHostPool 统一托管，切换电脑时无需断开后台 WebSocket。
 */
export class HostRuntimeController {
  readonly keyProvider: WebCryptoKeyProvider;
  readonly authClient: AuthClient;
  readonly socketClient: SocketClient;
  state: HostRuntimeState;

  observedTarget: { provider: ExternalSessionProvider; sessionId: string } | null = null;
  private lastSeq: Record<string, number> = {};
  private externalBaselineLoaded = false;
  private prevExternalMeta: Record<string, { updatedAt: number; snippet: string }> = {};
  private disposed = false;
  private readonly callbacks: HostRuntimeCallbacks;

  constructor(host: HostEntry, callbacks: HostRuntimeCallbacks) {
    this.callbacks = callbacks;
    this.keyProvider = new WebCryptoKeyProvider(host.hostId);
    this.authClient = new AuthClient(this.keyProvider, host.hostId);

    this.state = {
      host,
      paired: null,
      binding: this.authClient.getBinding(),
      connectionStatus: 'disconnected',
      connectionError: null,
      agents: [],
      tools: [],
      selectedAgentId: '',
      draftSession: null,
      cardsByAgent: {},
      rawOutputByAgent: {},
      syncNoticeByAgent: {},
      lastSeqByAgent: {},
      externalSessions: [],
      observedSession: null,
      unreadSessions: {},
    };

    this.socketClient = new SocketClient(this.authClient, {
      onConnectionChange: (status, detail) => {
        if (this.disposed) return;
        this.state = {
          ...this.state,
          connectionStatus: status,
          connectionError: detail ?? null,
        };
        if (status === 'connected' && this.observedTarget) {
          this.socketClient.observeSession(this.observedTarget);
        }
        this.callbacks.onStateChange();
      },
      onSnapshot: (payload) => this.handleSnapshot(payload),
      onOutput: (ev) => this.handleOutput(ev),
      onStatus: (ev) => this.handleStatus(ev),
      onCard: (ev) => this.handleCard(ev),
      onSyncBatch: (batch) => this.handleSyncBatch(batch),
      onReset: (ev) => this.handleReset(ev),
      onSessionsList: (p) => this.handleSessionsList(p.sessions),
      onSessionCards: (p) => {
        if (this.disposed) return;
        if (
          this.observedTarget &&
          (this.observedTarget.provider !== p.provider || this.observedTarget.sessionId !== p.sessionId)
        ) {
          return;
        }
        const prevSame =
          this.state.observedSession?.provider === p.provider &&
          this.state.observedSession.sessionId === p.sessionId;
        this.state = {
          ...this.state,
          observedSession: {
            ...p,
            loading: false,
            resuming: prevSame ? this.state.observedSession?.resuming : false,
          },
        };
        this.callbacks.onStateChange();
      },
      onBootstrapCommitted: (ev) => this.handleBootstrapCommitted(ev),
      onBootstrapFailed: (ev) => this.handleBootstrapFailed(ev),
    });
  }

  get hostId(): string {
    return this.state.host.hostId;
  }

  updateHostMeta(host: HostEntry): void {
    this.state = { ...this.state, host };
    this.callbacks.onStateChange();
  }

  async bootstrap(options?: { migrateLegacy?: boolean; skipAutoConnect?: boolean }): Promise<void> {
    if (options?.migrateLegacy) {
      await this.keyProvider.migrateFromLegacyIfMissing().catch(() => false);
    }
    const ok = await this.authClient.isPaired();
    if (this.disposed) return;
    this.state = {
      ...this.state,
      paired: ok,
      binding: this.authClient.getBinding(),
    };
    this.callbacks.onStateChange();
    if (ok && !options?.skipAutoConnect) {
      this.socketClient.connect();
    }
  }

  applyPairedBinding(binding: DeviceBinding): void {
    this.state = {
      ...this.state,
      paired: true,
      binding,
    };
    this.callbacks.onStateChange();
  }

  reconnectWithEndpoint(endpoint: string): void {
    const updated = this.authClient.updateEndpoint(endpoint);
    this.state = { ...this.state, binding: updated };
    this.callbacks.onStateChange();
    this.socketClient.connect();
  }

  async unbind(): Promise<void> {
    this.socketClient.disconnect();
    await this.authClient.unbind();
    this.lastSeq = {};
    this.externalBaselineLoaded = false;
    this.prevExternalMeta = {};
    this.observedTarget = null;
    this.state = {
      ...this.state,
      paired: false,
      binding: null,
      connectionStatus: 'disconnected',
      connectionError: null,
      agents: [],
      tools: [],
      selectedAgentId: '',
      draftSession: null,
      cardsByAgent: {},
      rawOutputByAgent: {},
      syncNoticeByAgent: {},
      lastSeqByAgent: {},
      externalSessions: [],
      observedSession: null,
      unreadSessions: {},
    };
    this.callbacks.onStateChange();
  }

  selectAgent(agentId: string): void {
    this.cancelPendingIfNeeded();
    this.state = { ...this.state, selectedAgentId: agentId, draftSession: null };
    this.callbacks.onStateChange();
  }

  openDraftSession(toolId: string, cwd: string): void {
    this.cancelPendingIfNeeded();
    this.observedTarget = null;
    const tool =
      this.state.tools.find((t) => t.id === toolId) ??
      deriveFallbackTools(this.state.agents).find((t) => t.id === toolId);
    const resolvedCwd = cwd.trim() || tool?.cwd || '';
    this.state = {
      ...this.state,
      observedSession: null,
      draftSession: {
        draftId: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        toolId,
        toolName: tool?.name ?? toolId,
        cwd: resolvedCwd,
      },
    };
    this.callbacks.onStateChange();
  }

  clearDraftSession(): void {
    const hadDraft = this.state.draftSession !== null;
    this.cancelPendingIfNeeded();
    if (!hadDraft) return;
    this.state = { ...this.state, draftSession: null };
    this.callbacks.onStateChange();
  }

  cancelPendingDraft(): void {
    const draft = this.state.draftSession;
    if (!draft) return;
    this.cancelPendingIfNeeded();
    this.state = {
      ...this.state,
      draftSession: {
        ...draft,
        pendingRequestId: undefined,
        pendingInstanceId: undefined,
        isBlankTerminal: false,
      },
    };
    this.callbacks.onStateChange();
  }

  async bootstrapDraftSession(initialPrompt: string): Promise<SessionBootstrapAck> {
    const draft = this.state.draftSession;
    const trimmed = initialPrompt.trim();
    if (!draft || !trimmed) {
      return {
        ok: false,
        code: 'UNKNOWN_TOOL',
        error: '未选择有效对话',
      };
    }

    // If user already spawned a blank pending terminal, send first prompt into it to promote
    if (draft.isBlankTerminal && draft.pendingInstanceId) {
      const targetId = draft.pendingInstanceId;
      this.state = {
        ...this.state,
        draftSession: {
          ...draft,
          isBlankTerminal: false,
          pendingPrompt: trimmed,
          errorMessage: undefined,
        },
      };
      this.callbacks.onStateChange();
      this.socketClient.sendInput({ agentId: targetId, text: trimmed });
      return {
        ok: true,
        instanceId: targetId,
      };
    }

    const clientRequestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.state = {
      ...this.state,
      draftSession: {
        ...draft,
        pendingRequestId: clientRequestId,
        pendingInstanceId: undefined,
        isBlankTerminal: false,
        pendingPrompt: trimmed,
        errorMessage: undefined,
      },
    };
    this.callbacks.onStateChange();

    const ack = await this.socketClient.bootstrapSession({
      clientRequestId,
      toolId: draft.toolId,
      cwd: draft.cwd || undefined,
      mode: 'prompt',
      initialPrompt: trimmed,
    });
    if (this.disposed) return ack;

    const current = this.state.draftSession;
    if (!current || current.pendingRequestId !== clientRequestId) {
      return ack;
    }

    if (!ack.ok) {
      this.state = {
        ...this.state,
        draftSession: {
          ...current,
          pendingRequestId: undefined,
          pendingInstanceId: undefined,
          isBlankTerminal: false,
          errorMessage: ack.error || '启动失败，请重试',
        },
      };
      this.callbacks.onStateChange();
      return ack;
    }

    if (ack.instanceId) {
      this.state = {
        ...this.state,
        draftSession: {
          ...current,
          pendingInstanceId: ack.instanceId,
        },
      };
      this.callbacks.onStateChange();
    }
    return ack;
  }

  async spawnBlankPendingTerminal(): Promise<SessionBootstrapAck> {
    const draft = this.state.draftSession;
    if (!draft) {
      return {
        ok: false,
        code: 'UNKNOWN_TOOL',
        error: '未选择有效对话',
      };
    }
    if (draft.pendingInstanceId) {
      return {
        ok: true,
        instanceId: draft.pendingInstanceId,
      };
    }

    const clientRequestId = `blank_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.state = {
      ...this.state,
      draftSession: {
        ...draft,
        pendingRequestId: clientRequestId,
        isBlankTerminal: true,
        errorMessage: undefined,
      },
    };
    this.callbacks.onStateChange();

    const ack = await this.socketClient.bootstrapSession({
      clientRequestId,
      toolId: draft.toolId,
      cwd: draft.cwd || undefined,
      mode: 'blank_terminal',
    });
    if (this.disposed) return ack;

    const current = this.state.draftSession;
    if (!current || current.pendingRequestId !== clientRequestId) {
      return ack;
    }

    if (!ack.ok) {
      this.state = {
        ...this.state,
        draftSession: {
          ...current,
          pendingRequestId: undefined,
          pendingInstanceId: undefined,
          isBlankTerminal: false,
          errorMessage: ack.error || '打开终端失败，请重试',
        },
      };
      this.callbacks.onStateChange();
      return ack;
    }

    if (ack.instanceId) {
      this.state = {
        ...this.state,
        draftSession: {
          ...current,
          pendingInstanceId: ack.instanceId,
        },
      };
      this.callbacks.onStateChange();
    }
    return ack;
  }

  async recheckInstalledAgents(): Promise<AgentToolState[]> {
    const snap = await this.socketClient.probeInstalledAgents();
    if (this.disposed) return snap.tools ?? [];
    const nextTools =
      snap.tools && snap.tools.length > 0 ? snap.tools : deriveFallbackTools(snap.agents);
    if (snap.agents.length > 0 || nextTools.length > 0) {
      this.state = {
        ...this.state,
        agents: snap.agents.length > 0 ? snap.agents : this.state.agents,
        tools: nextTools.length > 0 ? nextTools : this.state.tools,
      };
      this.callbacks.onStateChange();
    }
    return nextTools;
  }

  probeFiles(payload: FileProbeRequest): Promise<FileProbeAck> {
    return this.socketClient.probeFiles(payload);
  }

  readFile(payload: FileReadRequest): Promise<FileReadAck> {
    return this.socketClient.readFile(payload);
  }

  sendInput(agentId: string, text: string): void {
    const trimmed = text.trim();
    const current = this.state.agents.find((a) => a.id === agentId);
    const isActive = current && current.status !== 'stopped' && current.status !== 'error';
    if (isActive && current.pendingApproval && /^(y|yes|n|no)$/i.test(trimmed)) {
      const targetSeq = current.pendingApproval.seq;
      const resolution = /^y/i.test(trimmed) ? 'approved' : 'rejected';
      this.state = {
        ...this.state,
        cardsByAgent: {
          ...this.state.cardsByAgent,
          [agentId]: markCardResolved(this.state.cardsByAgent[agentId] ?? [], targetSeq, resolution),
        },
      };
      this.callbacks.onStateChange();
    }
    this.socketClient.sendInput({ agentId, text });
  }

  dismissSyncNotice(agentId: string): void {
    this.state = {
      ...this.state,
      syncNoticeByAgent: { ...this.state.syncNoticeByAgent, [agentId]: null },
    };
    this.callbacks.onStateChange();
  }

  private buildObservedPlaceholder(
    provider: ExternalSessionProvider,
    sessionId: string,
    flags: { loading?: boolean; resuming?: boolean },
  ): ObservedExternalSession {
    const prevSame =
      this.state.observedSession?.provider === provider &&
      this.state.observedSession.sessionId === sessionId
        ? this.state.observedSession
        : null;
    const ext = this.state.externalSessions.find(
      (s) => s.provider === provider && s.sessionId === sessionId,
    );
    return {
      provider,
      sessionId,
      title: prevSame?.title ?? ext?.title ?? `${provider.toUpperCase()} 会话`,
      cwd: prevSame?.cwd ?? ext?.cwd ?? '',
      cards: prevSame?.cards ?? [],
      ...flags,
    };
  }

  observeSession(provider: ExternalSessionProvider, sessionId: string): void {
    this.observedTarget = { provider, sessionId };
    this.state = {
      ...this.state,
      draftSession: null,
      observedSession: this.buildObservedPlaceholder(provider, sessionId, { loading: true }),
    };
    this.callbacks.onStateChange();
    this.socketClient.observeSession({ provider, sessionId });
  }

  clearObservedSession(): void {
    this.observedTarget = null;
    this.state = { ...this.state, observedSession: null };
    this.callbacks.onStateChange();
  }

  async resumeSession(
    provider: ExternalSessionProvider,
    sessionId: string,
  ): Promise<SessionResumeAck> {
    this.cancelPendingIfNeeded();
    this.observedTarget = null;
    // 在等待宿主机拉起目标 CLI ACK 期间保留当前目标会话过渡态，避免 ConsolePage 瞬时回退到 agents[0] (Codex CLI) 产生闪烁
    this.state = {
      ...this.state,
      draftSession: null,
      observedSession: this.buildObservedPlaceholder(provider, sessionId, { resuming: true }),
    };
    this.callbacks.onStateChange();

    const ack = await this.socketClient.resumeSession({ provider, sessionId });
    if (this.disposed) return ack;
    if (ack.ok && ack.instanceId) {
      const targetId = ack.instanceId;
      this.state = {
        ...this.state,
        selectedAgentId: targetId,
        observedSession: null,
        syncNoticeByAgent: { ...this.state.syncNoticeByAgent, [targetId]: null },
      };
      this.callbacks.onStateChange();
      const knownSeq = this.lastSeq[targetId] ?? 0;
      const agent = this.state.agents.find((a) => a.id === targetId);
      if (agent && agent.lastSeq > knownSeq) {
        this.socketClient.pullSync({ agentId: targetId, lastSeq: knownSeq });
      }
    } else if (this.state.observedSession?.resuming) {
      this.state = {
        ...this.state,
        observedSession: { ...this.state.observedSession, resuming: false },
      };
      this.callbacks.onStateChange();
    }
    return ack;
  }

  markSessionRead(sessionKey: string): void {
    const keysToRemove = new Set<string>([sessionKey]);
    if (sessionKey.startsWith('managed:')) {
      const agentId = sessionKey.slice('managed:'.length);
      const managedAgent = this.state.agents.find((a) => a.id === agentId);
      const toolId = managedAgent ? getAgentToolId(managedAgent) : agentId;
      const managedCwd = normalizeCwdKey(managedAgent?.cwd);
      for (const ext of this.state.externalSessions) {
        if (ext.provider !== toolId) continue;
        if (
          (managedAgent?.sessionId && ext.sessionId === managedAgent.sessionId) ||
          (managedCwd && normalizeCwdKey(ext.cwd) === managedCwd)
        ) {
          keysToRemove.add(`ext:${ext.provider}:${ext.sessionId}`);
        }
      }
    }
    let changed = false;
    const next = { ...this.state.unreadSessions };
    for (const k of keysToRemove) {
      if (next[k]) {
        delete next[k];
        changed = true;
      }
    }
    if (changed) {
      this.state = { ...this.state, unreadSessions: next };
      this.callbacks.onStateChange();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.socketClient.disconnect();
  }

  private recordSeq(agentId: string, seq: number): void {
    this.lastSeq[agentId] = Math.max(this.lastSeq[agentId] ?? 0, seq);
    this.state = {
      ...this.state,
      lastSeqByAgent: { ...this.lastSeq },
    };
  }

  private cancelPendingIfNeeded(): void {
    const draft = this.state.draftSession;
    if (!draft) return;
    if (draft.pendingInstanceId || draft.pendingRequestId) {
      this.socketClient.cancelPendingSession({
        instanceId: draft.pendingInstanceId,
        clientRequestId: draft.pendingRequestId,
      });
      if (draft.pendingInstanceId) {
        const nextCards = { ...this.state.cardsByAgent };
        const nextRaw = { ...this.state.rawOutputByAgent };
        delete nextCards[draft.pendingInstanceId];
        delete nextRaw[draft.pendingInstanceId];
        this.state = {
          ...this.state,
          cardsByAgent: nextCards,
          rawOutputByAgent: nextRaw,
        };
      }
    }
  }

  private handleBootstrapCommitted(ev: SessionBootstrapCommittedEvent): void {
    if (this.disposed) return;
    const exists = this.state.agents.some((a) => a.id === ev.instanceId);
    const nextAgents = exists
      ? this.state.agents.map((a) => (a.id === ev.instanceId ? ev.session : a))
      : [ev.session, ...this.state.agents];

    const draft = this.state.draftSession;
    const matchesDraft = Boolean(
      draft &&
        (draft.pendingRequestId === ev.clientRequestId ||
          (draft.pendingInstanceId && draft.pendingInstanceId === ev.instanceId)),
    );

    this.state = {
      ...this.state,
      agents: nextAgents,
      ...(matchesDraft
        ? {
            draftSession: null,
            selectedAgentId: ev.instanceId,
          }
        : {}),
    };
    this.callbacks.onStateChange();

    const knownSeq = this.lastSeq[ev.instanceId] ?? 0;
    if (ev.session.lastSeq > knownSeq) {
      this.socketClient.pullSync({ agentId: ev.instanceId, lastSeq: knownSeq });
    }
  }

  private handleBootstrapFailed(ev: SessionBootstrapFailedEvent): void {
    if (this.disposed) return;
    const draft = this.state.draftSession;
    const matchesDraft = Boolean(
      draft &&
        (draft.pendingRequestId === ev.clientRequestId ||
          (ev.instanceId && draft.pendingInstanceId === ev.instanceId)),
    );
    if (!matchesDraft || !draft) return;

    const nextCards = { ...this.state.cardsByAgent };
    const nextRaw = { ...this.state.rawOutputByAgent };
    if (ev.instanceId) {
      delete nextCards[ev.instanceId];
      delete nextRaw[ev.instanceId];
    }

    this.state = {
      ...this.state,
      cardsByAgent: nextCards,
      rawOutputByAgent: nextRaw,
      draftSession: {
        ...draft,
        pendingRequestId: undefined,
        pendingInstanceId: undefined,
        isBlankTerminal: false,
        errorMessage: ev.message || '未能建立对话，请重试',
      },
    };
    this.callbacks.onStateChange();
  }

  private handleSnapshot(payload: AgentSnapshotPayload): void {
    if (this.disposed) return;
    const prevSelected = this.state.selectedAgentId;
    const prevAgent = prevSelected
      ? this.state.agents.find((a) => a.id === prevSelected)
      : undefined;
    const stillPresent = prevSelected && payload.agents.some((a) => a.id === prevSelected);

    let selectedAgentId = prevSelected;
    let fallbackNoticeTarget: string | null = null;
    if (!stillPresent) {
      const prevToolId = prevAgent ? getAgentToolId(prevAgent) : undefined;
      const sameToolCandidate = prevToolId
        ? (payload.agents.find((a) => getAgentToolId(a) === prevToolId && isAgentRunning(a)) ??
          payload.agents.find((a) => getAgentToolId(a) === prevToolId))
        : undefined;
      selectedAgentId =
        sameToolCandidate?.id ??
        payload.agents.find((a) => isAgentRunning(a))?.id ??
        payload.agents[0]?.id ??
        '';
      if (prevSelected && selectedAgentId && selectedAgentId !== prevSelected) {
        fallbackNoticeTarget = selectedAgentId;
      }
    }

    const nextTools =
      payload.tools && payload.tools.length > 0
        ? payload.tools
        : deriveFallbackTools(payload.agents);
    const nextCardsByAgent = { ...this.state.cardsByAgent };
    if (fallbackNoticeTarget) {
      const existingCards = nextCardsByAgent[fallbackNoticeTarget] ?? [];
      nextCardsByAgent[fallbackNoticeTarget] = [
        ...existingCards,
        {
          seq: Date.now(),
          timestamp: Date.now(),
          card: {
            kind: 'system',
            title: '原会话实例已结束或被移除',
            body: '原观测的动态会话已停止或被移除，已为你切回对应工具视图（不会静默丢失提醒）。',
          },
        },
      ];
    }

    this.state = {
      ...this.state,
      agents: payload.agents,
      tools: nextTools,
      selectedAgentId,
      cardsByAgent: nextCardsByAgent,
    };
    this.callbacks.onStateChange();

    for (const agent of payload.agents) {
      const knownSeq = this.lastSeq[agent.id] ?? 0;
      if (agent.lastSeq > knownSeq) {
        this.socketClient.pullSync({ agentId: agent.id, lastSeq: knownSeq });
      }
    }
  }

  private handleOutput(ev: AgentOutputEvent): void {
    if (this.disposed) return;
    this.recordSeq(ev.agentId, ev.seq);
    const nextRaw = ((this.state.rawOutputByAgent[ev.agentId] ?? '') + ev.chunk).slice(-65_536);
    // Keep latest raw snapshot for TerminalView initial mount without forcing a full React re-render on every PTY chunk
    this.state.rawOutputByAgent[ev.agentId] = nextRaw;
    this.callbacks.onTerminal(this.hostId, ev.agentId, 'append', ev.chunk);
  }

  private handleStatus(ev: AgentStatusEvent): void {
    if (this.disposed) return;
    this.recordSeq(ev.agentId, ev.seq);
    this.state = {
      ...this.state,
      agents: this.state.agents.map((a) =>
        a.id === ev.agentId
          ? {
              ...a,
              status: ev.status,
              exitCode: ev.exitCode,
              pid: ev.pid,
              lastSeq: Math.max(a.lastSeq, ev.seq),
              updatedAt: ev.timestamp,
              pendingApproval: ev.pendingApproval,
            }
          : a,
      ),
    };
    this.callbacks.onStateChange();
  }

  private handleCard(ev: AgentCardEvent): void {
    if (this.disposed) return;
    this.recordSeq(ev.agentId, ev.seq);
    const rawSnippet = ev.card.commandPreview || ev.card.body || ev.card.title;
    const snippet = rawSnippet ? rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 96) : undefined;
    let nextAgents = this.state.agents;
    if (snippet) {
      nextAgents = nextAgents.map((a) =>
        a.id === ev.agentId
          ? { ...a, lastSnippet: snippet, lastSeq: Math.max(a.lastSeq, ev.seq), updatedAt: ev.timestamp }
          : a,
      );
    }

    const nextCards = mergeCardEntries(this.state.cardsByAgent[ev.agentId] ?? [], [
      {
        seq: ev.seq,
        timestamp: ev.timestamp,
        card: ev.card,
        ...(ev.isHistory ? { isHistory: true } : {}),
      },
    ]);
    let nextUnread = this.state.unreadSessions;

    const isPendingDraftEvent = this.state.draftSession?.pendingInstanceId === ev.agentId;
    if (!ev.isHistory && !isPendingDraftEvent && ev.card.kind !== 'user' && ev.card.kind !== 'system') {
      const key = `managed:${ev.agentId}`;
      if (this.callbacks.getViewingKeyForHost(this.hostId) !== key) {
        const level: UnreadLevel = ev.card.kind === 'approval' ? 'approval' : 'info';
        nextUnread = {
          ...nextUnread,
          [key]: nextUnread[key] === 'approval' ? 'approval' : level,
        };
      }
      const matchedAgent = nextAgents.find((a) => a.id === ev.agentId);
      const grainTargetId = matchedAgent ? getAgentToolId(matchedAgent) : ev.agentId;
      this.callbacks.onGrainPour(
        this.hostId,
        grainTargetId,
        snippet ?? ev.card.body,
        ev.card.kind === 'approval' ? 'amber' : 'cyan',
        key,
      );
    }

    this.state = {
      ...this.state,
      agents: nextAgents,
      cardsByAgent: { ...this.state.cardsByAgent, [ev.agentId]: nextCards },
      unreadSessions: nextUnread,
    };
    this.callbacks.onStateChange();
  }

  private handleSyncBatch(batch: SyncBatchPayload): void {
    if (this.disposed) return;
    if (batch.toSeq > 0) this.recordSeq(batch.agentId, batch.toSeq);
    const nextAgents = this.state.agents.map((a) => (a.id === batch.agentId ? batch.agent : a));
    const { newCards, appendedRaw } = extractSyncBatchDelta(batch);
    const nextCardsByAgent =
      newCards.length > 0
        ? {
            ...this.state.cardsByAgent,
            [batch.agentId]: mergeCardEntries(this.state.cardsByAgent[batch.agentId] ?? [], newCards),
          }
        : this.state.cardsByAgent;

    let nextRawByAgent = this.state.rawOutputByAgent;
    if (batch.rawTail) {
      nextRawByAgent = { ...nextRawByAgent, [batch.agentId]: batch.rawTail };
      this.callbacks.onTerminal(this.hostId, batch.agentId, 'reset', batch.rawTail);
    } else if (appendedRaw) {
      nextRawByAgent = {
        ...nextRawByAgent,
        [batch.agentId]: ((nextRawByAgent[batch.agentId] ?? '') + appendedRaw).slice(-65_536),
      };
      this.callbacks.onTerminal(this.hostId, batch.agentId, 'append', appendedRaw);
    }

    const nextSyncNotice =
      batch.entries.length > 0 || batch.truncated
        ? {
            ...this.state.syncNoticeByAgent,
            [batch.agentId]: {
              count: batch.entries.length,
              fromSeq: batch.fromSeq,
              toSeq: batch.toSeq,
              truncated: batch.truncated,
            },
          }
        : this.state.syncNoticeByAgent;

    this.state = {
      ...this.state,
      agents: nextAgents,
      cardsByAgent: nextCardsByAgent,
      rawOutputByAgent: nextRawByAgent,
      syncNoticeByAgent: nextSyncNotice,
    };
    this.callbacks.onStateChange();
  }

  private handleReset(ev: AgentResetEvent): void {
    if (this.disposed) return;
    let nextRaw = this.state.rawOutputByAgent;
    if (ev.reason === 'resume' || ev.reason === 'restart') {
      nextRaw = { ...nextRaw, [ev.agentId]: '' };
      this.callbacks.onTerminal(this.hostId, ev.agentId, 'reset', '');
    }
    this.state = {
      ...this.state,
      cardsByAgent: { ...this.state.cardsByAgent, [ev.agentId]: [] },
      syncNoticeByAgent: { ...this.state.syncNoticeByAgent, [ev.agentId]: null },
      rawOutputByAgent: nextRaw,
    };
    this.callbacks.onStateChange();
  }

  private handleSessionsList(sessions: ExternalSessionInfo[]): void {
    if (this.disposed) return;
    const nextMeta: Record<string, { updatedAt: number; snippet: string }> = {};
    if (!this.externalBaselineLoaded) {
      for (const s of sessions) {
        nextMeta[`ext:${s.provider}:${s.sessionId}`] = {
          updatedAt: s.updatedAt,
          snippet: s.lastSnippet ?? '',
        };
      }
      this.prevExternalMeta = nextMeta;
      this.externalBaselineLoaded = true;
      this.state = { ...this.state, externalSessions: sessions };
      this.callbacks.onStateChange();
      return;
    }

    const newlyUnread: string[] = [];
    const viewingKey = this.callbacks.getViewingKeyForHost(this.hostId);
    for (const s of sessions) {
      const key = `ext:${s.provider}:${s.sessionId}`;
      const prev = this.prevExternalMeta[key];
      const snippet = s.lastSnippet ?? '';
      nextMeta[key] = { updatedAt: s.updatedAt, snippet };
      if (!s.isSubagent && prev && (s.updatedAt > prev.updatedAt || (snippet && snippet !== prev.snippet))) {
        const sCwd = normalizeCwdKey(s.cwd);
        const mirroredByRunningManaged = this.state.agents.some(
          (a) =>
            getAgentToolId(a) === s.provider &&
            isManagedAgentRunning(a) &&
            ((a.sessionId && a.sessionId === s.sessionId) ||
              (sCwd !== '' && normalizeCwdKey(a.cwd) === sCwd)),
        );
        if (viewingKey !== key && !mirroredByRunningManaged) {
          newlyUnread.push(key);
        }
        this.callbacks.onGrainPour(this.hostId, s.provider, snippet || s.title, 'emerald', key);
      }
    }
    this.prevExternalMeta = nextMeta;

    let nextUnread = this.state.unreadSessions;
    if (newlyUnread.length > 0) {
      const copy = { ...nextUnread };
      for (const k of newlyUnread) {
        if (!copy[k]) copy[k] = 'info';
      }
      nextUnread = copy;
    }

    this.state = {
      ...this.state,
      externalSessions: sessions,
      unreadSessions: nextUnread,
    };
    this.callbacks.onStateChange();
  }
}
