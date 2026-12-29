import crypto from 'node:crypto';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'socket.io';
import type {
  AgentConfigItem,
  AgentState,
  AgentStatus,
  AgentToolState,
  ExternalSessionProvider,
  SessionBootstrapAck,
  SessionBootstrapPayload,
  SessionCancelPendingPayload,
  SessionResumeAck,
  StreamCardPayload,
  SyncBatchPayload,
} from '@pocket-agent/shared';
import { AgentBroadcaster, type ManagedAgent } from './agent-broadcaster.js';
import { LogBuffer } from './log-buffer.js';
import { getProviderStrategy, isExternalProviderId } from './providers/registry.js';
import {
  discoverProviderSlashCommands,
  isLocalOnlySlashCommand,
} from './providers/slash-commands.js';
import { PtyAgentAdapter, type IAgentAdapter } from './pty-adapter.js';
import { createPtySpawnStrategy, type IPtySpawnStrategy } from './pty-spawn-strategy.js';
import { isTranscriptProvider, ManagedTranscriptTailer } from './session-tailer.js';
import type { SessionWatcher } from './session-watcher.js';
import { SessionWatcher as SessionWatcherClass } from './session-watcher.js';
import { StateParser, stripAnsi } from './state-parser.js';
import { TranscriptClaimRegistry } from './transcript-claim-registry.js';

export type AdapterFactory = (
  config: AgentConfigItem,
  callbacks: {
    onData: (chunk: string) => void;
    onExit: (exitCode: number | null) => void;
    onError: (err: Error) => void;
  },
) => IAgentAdapter;

interface StartupInputGate {
  ready: boolean;
  pending: string[];
  settleTimer: NodeJS.Timeout | null;
  fallbackTimer: NodeJS.Timeout | null;
}

interface PendingManagedAgent extends ManagedAgent {
  toolId: string;
  clientRequestId: string;
  isBlankTerminal: boolean;
  initialPrompt?: string;
  hasClaimedSessionId: boolean;
  hasValidResponse: boolean;
  timeoutTimer: NodeJS.Timeout | null;
}

const DEFAULT_STARTUP_SETTLE_MS = 500;
const DEFAULT_STARTUP_FALLBACK_MS = 3500;
const INSTALL_PROBE_TTL_MS = 5000;
const DEFAULT_MAX_MANAGED_SESSIONS = 6;
const DEFAULT_PENDING_TIMEOUT_MS = 60_000;

function parseEnvMaxManagedSessions(): number {
  const raw = Number(process.env.PAGT_MAX_MANAGED_SESSIONS);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 16) return raw;
  return DEFAULT_MAX_MANAGED_SESSIONS;
}

function isRunningStatus(status: AgentStatus): boolean {
  return status === 'running' || status === 'waiting_input' || status === 'waiting_approval';
}

export class AgentManager {
  private readonly toolConfigs = new Map<string, AgentConfigItem>();
  private readonly toolExternalCounts = new Map<string, number>();
  private readonly agents = new Map<string, ManagedAgent>();
  private readonly activeInstances = new Map<string, ManagedAgent>();
  private readonly pendingInstances = new Map<string, PendingManagedAgent>();
  private readonly startupGates = new Map<string, StartupInputGate>();
  private readonly pendingMenuApprovals = new Set<string>();
  private readonly suppressedTrustUntil = new Map<string, number>();
  private readonly suppressResumeScrollbackUntil = new Map<string, number>();
  private readonly switchEnterConfirmedAt = new Map<string, number>();
  private readonly ptySwitchProbeInFlight = new Set<string>();
  private readonly recentErrorFingerprint = new Map<string, { body: string; at: number }>();
  private readonly startupSettleMs: number;
  private readonly startupFallbackMs: number;
  private readonly pendingTimeoutMs: number;
  private readonly maxManagedSessions: number;
  private readonly logBuffer: LogBuffer;
  private readonly broadcaster: AgentBroadcaster;
  private readonly sessionWatcher: SessionWatcher;
  private readonly claimRegistry: TranscriptClaimRegistry;
  private readonly tailer: ManagedTranscriptTailer;
  private readonly spawnStrategy: IPtySpawnStrategy;
  private readonly createAdapter: AdapterFactory;
  private readonly customAdapterFactory: boolean;
  private readonly explicitSpawnStrategy: boolean;
  private lastInstallProbeAt = 0;

  constructor(
    configs: AgentConfigItem[],
    options?: {
      logBuffer?: LogBuffer;
      adapterFactory?: AdapterFactory;
      sessionWatcher?: SessionWatcher;
      spawnStrategy?: IPtySpawnStrategy;
      startupSettleMs?: number;
      startupFallbackMs?: number;
      pendingTimeoutMs?: number;
      maxManagedSessions?: number;
    },
  ) {
    this.startupSettleMs = options?.startupSettleMs ?? DEFAULT_STARTUP_SETTLE_MS;
    this.startupFallbackMs = options?.startupFallbackMs ?? DEFAULT_STARTUP_FALLBACK_MS;
    this.pendingTimeoutMs = options?.pendingTimeoutMs ?? DEFAULT_PENDING_TIMEOUT_MS;
    this.maxManagedSessions = options?.maxManagedSessions ?? parseEnvMaxManagedSessions();
    this.logBuffer = options?.logBuffer ?? new LogBuffer();
    this.broadcaster = new AgentBroadcaster(this.logBuffer);
    this.sessionWatcher = options?.sessionWatcher ?? new SessionWatcherClass();
    this.claimRegistry = new TranscriptClaimRegistry();
    this.spawnStrategy = options?.spawnStrategy ?? createPtySpawnStrategy();
    this.customAdapterFactory = Boolean(options?.adapterFactory);
    this.explicitSpawnStrategy = Boolean(options?.spawnStrategy);
    this.createAdapter =
      options?.adapterFactory ?? ((cfg, cb) => new PtyAgentAdapter(cfg, cb));

    this.tailer = new ManagedTranscriptTailer(
      this.sessionWatcher,
      (agentId, card, meta) => {
        const managed = this.resolveManaged(agentId);
        if (!managed) return;
        this.broadcaster.emitCard(managed, card, meta);
        this.handleTailerCard(agentId, card, meta?.sessionId);
      },
      (agentId, nextSession) => {
        const managed = this.resolveManaged(agentId);
        if (!managed) return;
        this.switchEnterConfirmedAt.delete(agentId);
        this.suppressResumeScrollbackUntil.set(agentId, Date.now() + 8000);
        this.broadcaster.emitReset(managed, 'session_switched');
        managed.state.sessionId = nextSession.sessionId;
        managed.state.sessionTitle = nextSession.title;
        if (nextSession.cwd) {
          managed.state.cwd = nextSession.cwd;
        }
        this.emitFullSnapshot();
        this.broadcaster.emitCard(managed, {
          kind: 'system',
          title: `🔄 已切换追踪至新会话 (${nextSession.provider})`,
          body: nextSession.title || `Session ID: ${nextSession.sessionId}`,
        });
      },
      {
        claimRegistry: this.claimRegistry,
        onFileClaimed: (agentId, _filePath, sessionId) => {
          const managed = this.resolveManaged(agentId);
          if (!managed) return;
          if (managed.state.sessionId !== sessionId) {
            managed.state.sessionId = sessionId;
            if (!this.pendingInstances.has(agentId)) {
              this.emitFullSnapshot();
            }
          }
          const pending = this.pendingInstances.get(agentId);
          if (pending) {
            pending.hasClaimedSessionId = true;
            this.maybeCommitPending(agentId);
          }
        },
      },
    );

    for (const config of configs) {
      this.toolConfigs.set(config.id, config);
      const installed = this.probeCommandInstalled(config.command);
      const state: AgentState = {
        id: config.id,
        toolId: config.id,
        name: config.name,
        command: config.command,
        installed,
        adapterType: config.adapterType,
        cwd: config.cwd,
        status: 'stopped',
        lastSeq: 0,
        updatedAt: Date.now(),
      };

      const parser = new StateParser();
      const adapter = this.createAdapter(config, {
        onData: (chunk) => this.handleOutput(config.id, chunk),
        onExit: (exitCode) => this.handleExit(config.id, exitCode),
        onError: (err) => this.handleError(config.id, err),
      });

      this.agents.set(config.id, { config, state, adapter, parser });
    }
  }

  attachServer(io: Server): void {
    this.broadcaster.attachServer(io);
  }

  getToolsSnapshot(): AgentToolState[] {
    const result: AgentToolState[] = [];
    for (const [toolId, cfg] of this.toolConfigs.entries()) {
      const base = this.agents.get(toolId);
      const installed = base?.state.installed ?? this.probeCommandInstalled(cfg.command);
      let managedCount = 0;
      for (const inst of this.activeInstances.values()) {
        if ((inst.state.toolId ?? inst.config.id) === toolId && isRunningStatus(inst.state.status)) {
          managedCount += 1;
        }
      }
      if (base && isRunningStatus(base.state.status)) {
        managedCount += 1;
      }
      const slashCommands = isExternalProviderId(toolId)
        ? discoverProviderSlashCommands(toolId)
        : undefined;
      result.push({
        id: toolId,
        name: cfg.name,
        command: cfg.command,
        cwd: cfg.cwd,
        adapterType: cfg.adapterType,
        installed,
        managedCount,
        externalActiveCount: this.toolExternalCounts.get(toolId) ?? 0,
        ...(slashCommands ? { slashCommands } : {}),
      });
    }
    return result;
  }

  getSnapshot(): AgentState[] {
    const activeDynamic = Array.from(this.activeInstances.values()).map((item) =>
      this.buildAgentStateSnapshot(item),
    );
    const baseSlots = Array.from(this.agents.values()).map((item) =>
      this.buildAgentStateSnapshot(item),
    );
    return [...activeDynamic, ...baseSlots];
  }

  getAgent(agentId: string): AgentState | undefined {
    const item = this.resolveManaged(agentId);
    return item ? this.buildAgentStateSnapshot(item) : undefined;
  }

  private resolveManaged(agentId: string): ManagedAgent | undefined {
    return (
      this.activeInstances.get(agentId) ??
      this.pendingInstances.get(agentId) ??
      this.agents.get(agentId)
    );
  }

  private getToolIdFor(managed: ManagedAgent): string {
    return managed.state.toolId ?? managed.config.id;
  }

  private buildAgentStateSnapshot(item: ManagedAgent): AgentState {
    const toolId = this.getToolIdFor(item);
    const slashCommands = isExternalProviderId(toolId)
      ? discoverProviderSlashCommands(toolId)
      : undefined;
    return slashCommands ? { ...item.state, slashCommands } : { ...item.state };
  }

  private emitFullSnapshot(): void {
    this.broadcaster.emitSnapshot(this.getSnapshot(), this.getToolsSnapshot());
  }

  private getActiveAndPendingCount(): number {
    let count = this.pendingInstances.size;
    for (const inst of this.activeInstances.values()) {
      if (isRunningStatus(inst.state.status)) count += 1;
    }
    for (const base of this.agents.values()) {
      if (isRunningStatus(base.state.status)) count += 1;
    }
    return count;
  }

  getManagedPids(): Set<number> {
    const pids = new Set<number>();
    for (const item of [
      ...this.activeInstances.values(),
      ...this.pendingInstances.values(),
      ...this.agents.values(),
    ]) {
      const pid = item.adapter.getPid();
      if (typeof pid === 'number') pids.add(pid);
    }
    return pids;
  }

  getActiveManagedSessionKeys(): Set<string> {
    const keys = new Set<string>();
    for (const item of [...this.activeInstances.values(), ...this.agents.values()]) {
      const toolId = this.getToolIdFor(item);
      if (isRunningStatus(item.state.status) && item.state.sessionId) {
        keys.add(`${toolId}:${item.state.sessionId}`);
      }
    }
    return keys;
  }

  updateExternalCounts(counts: Partial<Record<ExternalSessionProvider, number>>): boolean {
    let changed = false;
    for (const [toolId, item] of this.agents.entries()) {
      const next = isExternalProviderId(toolId) ? (counts[toolId] ?? 0) : 0;
      if ((this.toolExternalCounts.get(toolId) ?? 0) !== next) {
        this.toolExternalCounts.set(toolId, next);
        item.state.externalActiveCount = next;
        changed = true;
      }
    }
    return changed;
  }

  syncManagedSessionTitles(
    sessions: Array<{
      provider: ExternalSessionProvider;
      sessionId: string;
      title: string;
      filePath?: string;
      isSubagent?: boolean;
    }>,
  ): boolean {
    let changed = false;
    const candidates = [...this.activeInstances.values(), ...this.agents.values()];
    for (const item of candidates) {
      if (item.state.status === 'stopped' || item.state.status === 'error') continue;
      const toolId = this.getToolIdFor(item);
      if (!isExternalProviderId(toolId)) continue;

      const trackedFile = this.tailer.getTrackedFilePath(item.config.id);
      if (trackedFile && !item.state.sessionId) {
        item.state.sessionId = getProviderStrategy(toolId).extractFallbackSessionId(trackedFile);
      }

      const matched = sessions.find((s) => {
        if (s.provider !== toolId || s.isSubagent) return false;
        if (item.state.sessionId && s.sessionId === item.state.sessionId) return true;
        if (trackedFile && s.filePath && s.filePath === trackedFile) return true;
        return false;
      });
      if (!matched) continue;

      if (item.state.sessionId !== matched.sessionId) {
        item.state.sessionId = matched.sessionId;
        changed = true;
      }
      const nextTitle = matched.title.trim();
      if (nextTitle && item.state.sessionTitle !== nextTitle) {
        item.state.sessionTitle = nextTitle;
        changed = true;
      }
    }
    return changed;
  }

  private probeCommandInstalled(command: string): boolean {
    if (this.customAdapterFactory && !this.explicitSpawnStrategy) {
      return true;
    }
    return this.spawnStrategy.isCommandInstalled(command);
  }

  refreshInstalledStatus(force = false): boolean {
    const now = Date.now();
    if (!force && now - this.lastInstallProbeAt < INSTALL_PROBE_TTL_MS) {
      return false;
    }
    this.lastInstallProbeAt = now;
    let changed = false;
    for (const item of this.agents.values()) {
      const next = this.probeCommandInstalled(item.config.command);
      if (item.state.installed !== next) {
        item.state.installed = next;
        changed = true;
      }
    }
    return changed;
  }

  /**
   * 三段式新建托管会话（Draft -> Pending -> Active / Rollback）：
   * 先拉起临时 Pending 进程（不入首页），待确认真实 sessionId 与有效返回后再正式转正。
   */
  bootstrapSession(payload: SessionBootstrapPayload): SessionBootstrapAck {
    const toolCfg = this.toolConfigs.get(payload.toolId);
    if (!toolCfg) {
      return { ok: false, code: 'UNKNOWN_TOOL', error: `未知的 Agent 工具: ${payload.toolId}` };
    }

    const isInstalled = this.probeCommandInstalled(toolCfg.command);
    const baseSlot = this.agents.get(payload.toolId);
    if (baseSlot && baseSlot.state.installed !== isInstalled) {
      baseSlot.state.installed = isInstalled;
      this.emitFullSnapshot();
    }
    if (!isInstalled) {
      return {
        ok: false,
        code: 'NOT_INSTALLED',
        error: `宿主机未检测到命令 ${toolCfg.command}`,
      };
    }

    if (this.getActiveAndPendingCount() >= this.maxManagedSessions) {
      return {
        ok: false,
        code: 'MAX_SESSIONS_REACHED',
        error: `当前电脑已达最大同时托管会话上限（${this.maxManagedSessions} 个），请先结束闲置会话`,
      };
    }

    const isBlankTerminal = payload.mode === 'blank_terminal';
    const initialPrompt = isBlankTerminal ? undefined : payload.initialPrompt?.trim();
    if (!isBlankTerminal && !initialPrompt) {
      return { ok: false, code: 'INVALID_PAYLOAD', error: '首条消息不能为空' };
    }

    const instanceId = `${toolCfg.id}:inst_${crypto.randomBytes(3).toString('hex')}`;
    const resolvedCwd = this.resolveValidCwd(payload.cwd, toolCfg.cwd);
    const instanceConfig: AgentConfigItem = {
      ...toolCfg,
      id: instanceId,
      cwd: resolvedCwd,
    };

    const state: AgentState = {
      id: instanceId,
      toolId: toolCfg.id,
      phase: 'pending',
      clientRequestId: payload.clientRequestId,
      name: toolCfg.name,
      command: toolCfg.command,
      installed: true,
      adapterType: toolCfg.adapterType,
      cwd: resolvedCwd,
      status: 'stopped',
      lastSeq: 0,
      updatedAt: Date.now(),
    };

    const parser = new StateParser();
    const adapter = this.createAdapter(instanceConfig, {
      onData: (chunk) => this.handleOutput(instanceId, chunk),
      onExit: (exitCode) => this.handleExit(instanceId, exitCode),
      onError: (err) => this.handleError(instanceId, err),
    });

    const pending: PendingManagedAgent = {
      config: instanceConfig,
      state,
      adapter,
      parser,
      toolId: toolCfg.id,
      clientRequestId: payload.clientRequestId,
      isBlankTerminal,
      initialPrompt,
      hasClaimedSessionId: false,
      hasValidResponse: false,
      timeoutTimer: null,
    };

    this.pendingInstances.set(instanceId, pending);
    this.launchManaged(pending, {
      cwd: resolvedCwd,
      initialPrompt,
      requirePromptMatch: true,
    });

    // 若 adapter.start 同步失败并触发了 onError，pendingInstances 已被回滚清除
    if (!this.pendingInstances.has(instanceId)) {
      return { ok: true, instanceId };
    }

    if (!isBlankTerminal) {
      this.armPendingTimeout(pending);
    }

    return {
      ok: true,
      instanceId,
      state: this.buildAgentStateSnapshot(pending),
    };
  }

  cancelPendingSession(payload: SessionCancelPendingPayload): boolean {
    let targetId = payload.instanceId;
    if (!targetId && payload.clientRequestId) {
      for (const [id, item] of this.pendingInstances.entries()) {
        if (item.clientRequestId === payload.clientRequestId) {
          targetId = id;
          break;
        }
      }
    }
    if (!targetId) return false;
    const pending = this.pendingInstances.get(targetId);
    if (!pending) return false;
    this.cleanupPendingSilent(targetId, pending);
    return true;
  }

  private armPendingTimeout(pending: PendingManagedAgent): void {
    if (pending.timeoutTimer) clearTimeout(pending.timeoutTimer);
    pending.timeoutTimer = setTimeout(() => {
      if (!this.pendingInstances.has(pending.config.id)) return;
      this.rollbackPending(
        pending.config.id,
        'TIMEOUT',
        '电脑端长时间未返回响应，已自动取消本次启动',
      );
    }, this.pendingTimeoutMs);
    pending.timeoutTimer.unref();
  }

  private cleanupPendingSilent(instanceId: string, pending: PendingManagedAgent): void {
    if (pending.timeoutTimer) {
      clearTimeout(pending.timeoutTimer);
      pending.timeoutTimer = null;
    }
    this.pendingInstances.delete(instanceId);
    this.clearStartupGate(instanceId);
    this.tailer.stopTracking(instanceId);
    this.claimRegistry.releaseInstance(instanceId);
    pending.adapter.stop({ silent: true });
    this.logBuffer.reset(instanceId);
  }

  private rollbackPending(
    instanceId: string,
    code: 'SPAWN_FAILED' | 'EXITED_BEFORE_COMMIT' | 'TIMEOUT',
    message: string,
  ): void {
    const pending = this.pendingInstances.get(instanceId);
    if (!pending) return;
    const clientRequestId = pending.clientRequestId;
    this.cleanupPendingSilent(instanceId, pending);
    this.broadcaster.emitBootstrapFailed({
      clientRequestId,
      instanceId,
      code,
      message,
    });
  }

  private maybeCommitPending(instanceId: string): void {
    const pending = this.pendingInstances.get(instanceId);
    if (!pending) return;
    if (!pending.hasClaimedSessionId || !pending.state.sessionId || !pending.hasValidResponse) {
      return;
    }

    if (pending.timeoutTimer) {
      clearTimeout(pending.timeoutTimer);
      pending.timeoutTimer = null;
    }
    this.pendingInstances.delete(instanceId);

    pending.state.phase = 'active';
    if (!pending.state.sessionTitle && pending.initialPrompt) {
      pending.state.sessionTitle = pending.initialPrompt.replace(/\s+/g, ' ').trim().slice(0, 64);
    }

    const activeManaged: ManagedAgent = {
      config: pending.config,
      state: pending.state,
      adapter: pending.adapter,
      parser: pending.parser,
    };
    this.activeInstances.set(instanceId, activeManaged);

    const committedSnapshot = this.buildAgentStateSnapshot(activeManaged);
    this.broadcaster.emitBootstrapCommitted({
      clientRequestId: pending.clientRequestId,
      instanceId,
      session: committedSnapshot,
    });
    this.emitFullSnapshot();
  }

  private handleTailerCard(agentId: string, card: StreamCardPayload, sessionId?: string): void {
    const pending = this.pendingInstances.get(agentId);
    if (!pending) return;
    if (sessionId && !pending.state.sessionId) {
      pending.state.sessionId = sessionId;
      pending.hasClaimedSessionId = true;
    }
    if (!pending.isBlankTerminal && card.kind === 'error') {
      this.rollbackPending(agentId, 'SPAWN_FAILED', card.body);
      return;
    }
    // 只有非 user、非纯 error 的有效回复/审批卡片才视为拿到真实返回
    if (card.kind === 'summary' || card.kind === 'approval') {
      pending.hasValidResponse = true;
      this.maybeCommitPending(agentId);
    }
  }

  control(
    agentId: string,
    action: 'start' | 'stop' | 'restart',
    options?: { cwd?: string; initialPrompt?: string },
  ): AgentState {
    if (action === 'stop') {
      const pending = this.pendingInstances.get(agentId);
      if (pending) {
        this.cleanupPendingSilent(agentId, pending);
        return { ...pending.state, status: 'stopped', pid: undefined };
      }
      const activeDyn = this.activeInstances.get(agentId);
      if (activeDyn) {
        this.clearStartupGate(agentId);
        this.tailer.stopTracking(agentId);
        this.claimRegistry.releaseInstance(agentId);
        activeDyn.adapter.stop({ silent: true });
        this.activeInstances.delete(agentId);
        this.logBuffer.reset(agentId);
        this.emitFullSnapshot();
        return { ...activeDyn.state, status: 'stopped', pid: undefined };
      }
      const managed = this.requireAgent(agentId);
      this.clearStartupGate(agentId);
      this.tailer.stopTracking(agentId);
      this.claimRegistry.releaseInstance(agentId);
      managed.adapter.stop();
      if (managed.state.status === 'error') {
        this.broadcaster.updateStatus(managed, 'stopped', {
          exitCode: null,
          pid: undefined,
          clearApproval: true,
        });
      }
      this.emitFullSnapshot();
      return { ...managed.state };
    }

    const managed = this.requireAgent(agentId);
    const isInstalled = this.probeCommandInstalled(managed.config.command);
    if (managed.state.installed !== isInstalled) {
      managed.state.installed = isInstalled;
      this.emitFullSnapshot();
    }
    if (!isInstalled) {
      if (managed.state.status === 'error') {
        this.broadcaster.updateStatus(managed, 'stopped', {
          exitCode: null,
          pid: undefined,
          clearApproval: true,
        });
      }
      return { ...managed.state };
    }
    const resolvedCwd = this.resolveValidCwd(options?.cwd, managed.config.cwd);
    const toolId = this.getToolIdFor(managed);
    const isDynamic = this.activeInstances.has(agentId);
    const resumeSessionId = isDynamic ? managed.state.sessionId : undefined;
    const resumeArgs =
      resumeSessionId && isExternalProviderId(toolId)
        ? getProviderStrategy(toolId).buildResumeArgs(resumeSessionId)
        : undefined;

    if (action === 'restart') {
      this.broadcaster.emitReset(managed, 'restart');
      this.launchManaged(managed, {
        silentStop: true,
        clearApproval: true,
        cwd: resolvedCwd,
        args: resumeArgs,
        sessionId: resumeSessionId,
        keepSessionMeta: Boolean(resumeSessionId),
        initialPrompt: options?.initialPrompt,
      });
      this.emitFullSnapshot();
      return { ...managed.state };
    }
    if (managed.state.status === 'stopped' || managed.state.status === 'error') {
      this.launchManaged(managed, {
        clearApproval: true,
        cwd: resolvedCwd,
        args: resumeArgs,
        sessionId: resumeSessionId,
        keepSessionMeta: Boolean(resumeSessionId),
        initialPrompt: options?.initialPrompt,
      });
      this.emitFullSnapshot();
    } else if (options?.initialPrompt) {
      this.sendInput(agentId, options.initialPrompt);
    }
    return { ...managed.state };
  }

  private resolveValidCwd(candidate: string | undefined, fallback: string): string {
    if (!candidate) return fallback;
    const expanded = candidate.startsWith('~/')
      ? path.join(os.homedir(), candidate.slice(2))
      : candidate === '~'
        ? os.homedir()
        : candidate;
    const resolved = path.resolve(expanded);
    try {
      if (fsSync.statSync(resolved).isDirectory()) {
        return resolved;
      }
    } catch {
      // Fallback safely if directory does not exist
    }
    return fallback;
  }

  /**
   * 独立接管电脑已有会话（多实例模式，不顶掉同款 Agent 其他托管会话；同一 sessionId 幂等复用）。
   */
  async resumeExternalSessionWithResult(
    provider: ExternalSessionProvider,
    sessionId: string,
  ): Promise<{ ack: SessionResumeAck; state?: AgentState }> {
    const existingOwner = this.claimRegistry.getInstanceBySession(provider, sessionId);
    if (existingOwner) {
      const existing = this.activeInstances.get(existingOwner) ?? this.agents.get(existingOwner);
      if (existing && isRunningStatus(existing.state.status)) {
        return {
          ack: { ok: true, instanceId: existing.config.id, reused: true },
          state: this.buildAgentStateSnapshot(existing),
        };
      }
    }

    const stoppedReusable = Array.from(this.activeInstances.values()).find(
      (item) =>
        this.getToolIdFor(item) === provider &&
        item.state.sessionId === sessionId &&
        !isRunningStatus(item.state.status),
    );
    if (stoppedReusable) {
      const meta = await this.sessionWatcher.getSessionMeta(provider, sessionId);
      const resumeArgs = getProviderStrategy(provider).buildResumeArgs(sessionId);
      const targetCwd = this.resolveValidCwd(meta?.cwd, stoppedReusable.config.cwd);
      this.claimRegistry.claimSession(provider, sessionId, stoppedReusable.config.id);
      if (meta?.filePath) {
        this.claimRegistry.claimFile(meta.filePath, stoppedReusable.config.id);
      }
      this.launchManaged(stoppedReusable, {
        silentStop: true,
        clearApproval: true,
        args: resumeArgs,
        cwd: targetCwd,
        transcriptFilePath: meta?.filePath,
        sessionId,
        keepSessionMeta: true,
      });
      this.suppressResumeScrollbackUntil.set(stoppedReusable.config.id, Date.now() + 8000);
      if (stoppedReusable.adapter.getPid() !== undefined) {
        this.emitFullSnapshot();
        this.broadcaster.emitCard(stoppedReusable, {
          kind: 'system',
          title: `已重新恢复电脑会话 (${provider})`,
          body: meta?.title ? `接续对话：${meta.title}` : `Session ID: ${sessionId}`,
        });
      }
      return {
        ack: { ok: true, instanceId: stoppedReusable.config.id, reused: true },
        state: this.buildAgentStateSnapshot(stoppedReusable),
      };
    }

    const toolCfg = this.toolConfigs.get(provider);
    if (!toolCfg) {
      return { ack: { ok: false, code: 'UNKNOWN_TOOL', error: `未知的 Agent 工具: ${provider}` } };
    }

    const isInstalled = this.probeCommandInstalled(toolCfg.command);
    const baseSlot = this.agents.get(provider);
    if (baseSlot && baseSlot.state.installed !== isInstalled) {
      baseSlot.state.installed = isInstalled;
      this.emitFullSnapshot();
    }
    if (!isInstalled) {
      return {
        ack: {
          ok: false,
          code: 'NOT_INSTALLED',
          error: `宿主机未检测到命令 ${toolCfg.command}`,
        },
      };
    }

    if (this.getActiveAndPendingCount() >= this.maxManagedSessions) {
      return {
        ack: {
          ok: false,
          code: 'MAX_SESSIONS_REACHED',
          error: `当前电脑已达最大同时托管会话上限（${this.maxManagedSessions} 个）`,
        },
      };
    }

    const meta = await this.sessionWatcher.getSessionMeta(provider, sessionId);
    const resumeArgs = getProviderStrategy(provider).buildResumeArgs(sessionId);
    const instanceId = `${provider}:inst_${crypto.randomBytes(3).toString('hex')}`;
    const targetCwd = this.resolveValidCwd(meta?.cwd, toolCfg.cwd);
    const instanceConfig: AgentConfigItem = {
      ...toolCfg,
      id: instanceId,
      cwd: targetCwd,
    };

    const state: AgentState = {
      id: instanceId,
      toolId: provider,
      phase: 'active',
      name: toolCfg.name,
      command: toolCfg.command,
      installed: true,
      adapterType: toolCfg.adapterType,
      cwd: targetCwd,
      status: 'stopped',
      lastSeq: 0,
      updatedAt: Date.now(),
      sessionId,
      sessionTitle: meta?.title,
    };

    const parser = new StateParser();
    const adapter = this.createAdapter(instanceConfig, {
      onData: (chunk) => this.handleOutput(instanceId, chunk),
      onExit: (exitCode) => this.handleExit(instanceId, exitCode),
      onError: (err) => this.handleError(instanceId, err),
    });

    const managed: ManagedAgent = { config: instanceConfig, state, adapter, parser };
    this.pruneStoppedDynamicInstances();
    this.activeInstances.set(instanceId, managed);
    this.claimRegistry.claimSession(provider, sessionId, instanceId);
    if (meta?.filePath) {
      this.claimRegistry.claimFile(meta.filePath, instanceId);
    }

    this.launchManaged(managed, {
      clearApproval: true,
      args: resumeArgs,
      cwd: targetCwd,
      transcriptFilePath: meta?.filePath,
      sessionId,
      keepSessionMeta: true,
    });
    this.suppressResumeScrollbackUntil.set(instanceId, Date.now() + 8000);

    if (managed.adapter.getPid() !== undefined) {
      this.emitFullSnapshot();
      this.broadcaster.emitCard(managed, {
        kind: 'system',
        title: `已接管电脑会话 (${provider})`,
        body: meta?.title ? `接续对话：${meta.title}` : `Session ID: ${sessionId}`,
      });
    } else {
      this.activeInstances.delete(instanceId);
      this.claimRegistry.releaseInstance(instanceId);
    }

    return {
      ack: { ok: true, instanceId, reused: false },
      state: this.buildAgentStateSnapshot(managed),
    };
  }

  async resumeExternalSession(
    provider: ExternalSessionProvider,
    sessionId: string,
  ): Promise<AgentState> {
    const res = await this.resumeExternalSessionWithResult(provider, sessionId);
    if (res.state) return res.state;
    const base = this.requireAgent(provider);
    return { ...base.state };
  }

  private launchManaged(
    managed: ManagedAgent,
    opts?: {
      silentStop?: boolean;
      clearApproval?: boolean;
      args?: string[];
      cwd?: string;
      initialPrompt?: string;
      transcriptFilePath?: string;
      sessionId?: string;
      keepSessionMeta?: boolean;
      requirePromptMatch?: boolean;
    },
  ): void {
    const id = managed.config.id;
    const toolId = this.getToolIdFor(managed);
    this.clearStartupGate(id);
    this.pendingMenuApprovals.delete(id);
    this.suppressedTrustUntil.delete(id);
    this.suppressResumeScrollbackUntil.delete(id);
    this.switchEnterConfirmedAt.delete(id);
    this.ptySwitchProbeInFlight.delete(id);
    this.recentErrorFingerprint.delete(id);
    this.tailer.stopTracking(id);
    if (opts?.silentStop) managed.adapter.stop({ silent: true });
    managed.parser.reset();
    managed.state.pendingApproval = undefined;
    if (!opts?.keepSessionMeta) {
      managed.state.sessionId = undefined;
      managed.state.sessionTitle = undefined;
    }
    const targetCwd = opts?.cwd ?? managed.config.cwd;
    managed.state.cwd = targetCwd;

    const promptText = opts?.initialPrompt?.trim();
    const useNativeInitialPrompt = Boolean(promptText && !opts?.args && isExternalProviderId(toolId));
    const spawnArgs =
      promptText && !opts?.args && isExternalProviderId(toolId)
        ? [...managed.config.args, ...getProviderStrategy(toolId).buildInitialPromptArgs(promptText)]
        : opts?.args;

    managed.adapter.start(
      spawnArgs || opts?.cwd ? { args: spawnArgs, cwd: targetCwd } : undefined,
    );

    const pid = managed.adapter.getPid();
    if (pid === undefined) return;
    this.armStartupGate(managed);
    this.broadcaster.updateStatus(managed, 'running', {
      pid,
      exitCode: null,
      clearApproval: opts?.clearApproval,
    });
    if (isTranscriptProvider(toolId)) {
      this.tailer.startTracking(id, toolId, {
        filePath: opts?.transcriptFilePath,
        sessionId: opts?.sessionId,
        cwd: targetCwd,
        initialPrompt: promptText,
        requirePromptMatch: opts?.requirePromptMatch,
      });
    }
    if (promptText) {
      if (useNativeInitialPrompt) {
        this.tailer.noteUserInput(id, promptText);
        this.broadcaster.emitCard(managed, {
          kind: 'user',
          title: '移动端指令',
          body: promptText,
        });
      } else {
        this.sendInput(id, promptText);
      }
    }
  }

  notifyInputRejected(agentId: string, reason?: string): void {
    const managed = this.resolveManaged(agentId);
    if (!managed) return;
    if (managed.state.status !== 'error' && managed.state.status !== 'stopped') {
      this.broadcaster.updateStatus(managed, 'stopped', { pid: undefined, clearApproval: true });
    }
    this.broadcaster.emitCard(managed, {
      kind: 'error',
      title: `${managed.config.name} 未在运行`,
      body: reason || '当前会话进程已停止或已退出，指令未发送。请点击下方「重新启动」恢复会话，或切至「原始终端」查看退出原因。',
    });
    this.emitFullSnapshot();
  }

  sendInput(agentId: string, text: string): void {
    const managed = this.requireAgent(agentId);
    const toolId = this.getToolIdFor(managed);
    const trimmed = text.trim();
    if (!/^(?:y|yes|n|no)$/i.test(trimmed)) {
      this.suppressResumeScrollbackUntil.delete(agentId);
    }

    if (managed.adapter.getPid() === undefined) {
      managed.adapter.sendInput(text);
      return;
    }

    // Protect Claude workspace trust prompt: raw text + CR would select default "No, exit" and terminate PTY!
    if (managed.state.status === 'waiting_approval' && this.pendingMenuApprovals.has(agentId)) {
      if (/^(y|yes)$/i.test(trimmed)) {
        this.pendingMenuApprovals.delete(agentId);
        this.suppressedTrustUntil.set(agentId, Date.now() + 3000);
        if (this.suppressResumeScrollbackUntil.has(agentId)) {
          this.suppressResumeScrollbackUntil.set(agentId, Date.now() + 2000);
        }
        this.broadcaster.updateStatus(managed, 'running', { clearApproval: true });
        const gate = this.startupGates.get(agentId);
        if (gate && gate.pending.length > 0) {
          this.armStartupGate(managed, gate.pending.splice(0));
        }
        managed.adapter.sendRaw('\u001b[B');
        setTimeout(() => {
          if (managed.adapter.getPid() !== undefined) {
            try {
              managed.adapter.sendRaw('\r');
            } catch {
              // Ignore if PTY exited concurrently
            }
          }
        }, 80);
        return;
      }
      if (/^(n|no)$/i.test(trimmed)) {
        this.pendingMenuApprovals.delete(agentId);
        this.suppressedTrustUntil.set(agentId, Date.now() + 3000);
        this.broadcaster.updateStatus(managed, 'stopped', { clearApproval: true });
        managed.adapter.sendRaw('\r');
        return;
      }
      if (trimmed.length > 0) {
        const gate = this.startupGates.get(agentId);
        if (gate) {
          gate.ready = false;
          gate.pending.push(text);
        } else {
          this.startupGates.set(agentId, {
            ready: false,
            pending: [text],
            settleTimer: null,
            fallbackTimer: null,
          });
        }
        this.broadcaster.emitCard(managed, {
          kind: 'system',
          title: '等待工作区信任确认',
          body: '请先在上方确认卡片点击「批准执行 (y)」信任目录，确认后将自动发送您的指令（直接发送文本会被 Claude 当作 No, exit 退出）。',
        });
        return;
      }
    }

    if (managed.adapter.getPid() === undefined) {
      managed.adapter.sendInput(text);
      return;
    } else {
      const gate = this.startupGates.get(agentId);
      if (gate && !gate.ready) {
        gate.pending.push(text);
      } else {
        managed.adapter.sendInput(text);
      }
    }
    if (trimmed.length > 0) {
      const slash = isExternalProviderId(toolId)
        ? getProviderStrategy(toolId).classifySlashInput(trimmed)
        : { kind: 'normal' as const };
      const localSlash = isExternalProviderId(toolId)
        ? isLocalOnlySlashCommand(toolId, trimmed)
        : undefined;

      if (localSlash || slash.kind !== 'normal') {
        const renameMatch = /^\/(?:rename|name)\s+(.+)$/i.exec(trimmed);
        if (renameMatch?.[1]?.trim()) {
          managed.state.sessionTitle = renameMatch[1].trim().slice(0, 64);
          this.emitFullSnapshot();
        }
        if (slash.kind === 'session_switch') {
          this.tailer.noteSessionSwitchIntent(agentId, managed.state.cwd);
          const resumeArgMatch = /^\/(?:resume|session|conversation)\s+([a-zA-Z0-9._-]{4,128})$/i.exec(
            trimmed,
          );
          if (resumeArgMatch?.[1] && isTranscriptProvider(toolId)) {
            this.switchEnterConfirmedAt.set(agentId, Date.now());
            void this.tryImmediateResumeSwitch(agentId, toolId, resumeArgMatch[1]);
          }
          this.broadcaster.emitCard(managed, {
            kind: 'system',
            title: `会话切换指令 (${slash.command})`,
            body: '已发往终端；若弹出交互菜单请切至「原始终端 (xterm)」完成选择，切换后状态卡片流将自动同步新会话。',
          });
        } else if (slash.kind === 'interactive_tui') {
          this.broadcaster.emitCard(managed, {
            kind: 'system',
            title: `终端交互指令 (${slash.command})`,
            body: '该内置指令仅在伪终端界面渲染交互面板，请切至「原始终端 (xterm)」查看与操作。',
          });
        } else {
          this.broadcaster.emitCard(managed, {
            kind: 'system',
            title: `CLI 指令 · ${localSlash?.command ?? trimmed.split(/\s+/)[0]}`,
            body: trimmed,
          });
        }
      } else {
        const pending = this.pendingInstances.get(agentId);
        if (pending && pending.isBlankTerminal) {
          pending.isBlankTerminal = false;
          pending.initialPrompt = trimmed;
          this.armPendingTimeout(pending);
        }
        this.tailer.noteUserInput(agentId, trimmed);
        this.broadcaster.emitCard(managed, {
          kind: 'user',
          title: '移动端指令',
          body: trimmed,
        });
      }
    }

    if (managed.state.pendingApproval && /^(y|yes|n|no)$/i.test(trimmed)) {
      const approved = /^y/i.test(trimmed);
      this.broadcaster.updateStatus(managed, approved ? 'running' : 'waiting_input', {
        clearApproval: true,
      });
    }
  }

  sendRaw(agentId: string, data: string): void {
    const managed = this.requireAgent(agentId);
    const toolId = this.getToolIdFor(managed);
    managed.adapter.sendRaw(data);
    if (isExternalProviderId(toolId) && (data.includes('\r') || data.includes('\n'))) {
      if (this.tailer.hasSwitchIntent(agentId)) {
        this.switchEnterConfirmedAt.set(agentId, Date.now());
      }
      this.tailer.noteSessionSwitchIntent(agentId, managed.state.cwd);
    }
  }

  private async tryImmediateResumeSwitch(
    agentId: string,
    provider: ExternalSessionProvider,
    query: string,
  ): Promise<void> {
    try {
      const target = await this.sessionWatcher.findSessionByIdOrPrefix(provider, query);
      if (!target) return;
      this.tailer.switchToSession(agentId, target);
    } catch {
      // Ignore lookup failures; mtime fallback remains active
    }
  }

  private tryDetectSwitchFromPtyOutput(
    agentId: string,
    provider: ExternalSessionProvider,
    managed: ManagedAgent,
    text: string,
  ): void {
    if (!this.tailer.hasSwitchIntent(agentId)) return;
    if (this.ptySwitchProbeInFlight.has(agentId)) return;
    const confirmedAt = this.switchEnterConfirmedAt.get(agentId);
    const hasExplicitResumeBanner =
      /\b(?:resum(?:ed|ing)\s+(?:session|conversation)|restored\s+session|loaded\s+session)\b/i.test(
        text,
      );
    const isAfterEnterConfirm = Boolean(confirmedAt && Date.now() - confirmedAt <= 15_000);
    if (!hasExplicitResumeBanner && !isAfterEnterConfirm) return;

    this.ptySwitchProbeInFlight.add(agentId);
    void this.sessionWatcher
      .findSessionMentionedInText(provider, text, {
        excludeSessionId: managed.state.sessionId,
        cwd: managed.state.cwd,
      })
      .then((target) => {
        if (!target) return;
        if (!this.tailer.hasSwitchIntent(agentId)) return;
        this.tailer.switchToSession(agentId, target);
      })
      .catch(() => undefined)
      .finally(() => {
        this.ptySwitchProbeInFlight.delete(agentId);
      });
  }

  sendSignal(agentId: string, signal: 'SIGINT' | 'SIGTERM'): void {
    const managed = this.requireAgent(agentId);
    managed.adapter.sendSignal(signal);
    this.broadcaster.emitCard(managed, {
      kind: 'system',
      title: `已发送信号 ${signal}`,
      body: `向 ${managed.config.name} 发送 ${signal} 中断信号`,
    });
  }

  resize(agentId: string, cols: number, rows: number): void {
    this.resolveManaged(agentId)?.adapter.resize(cols, rows);
  }

  pullSync(agentId: string, lastSeq: number): SyncBatchPayload {
    const managed = this.requireAgent(agentId);
    return this.logBuffer.pull(agentId, lastSeq, this.buildAgentStateSnapshot(managed));
  }

  disposeAll(): void {
    for (const id of Array.from(this.startupGates.keys())) {
      this.clearStartupGate(id);
    }
    for (const [id, pending] of Array.from(this.pendingInstances.entries())) {
      this.cleanupPendingSilent(id, pending);
    }
    for (const [id, active] of Array.from(this.activeInstances.entries())) {
      active.adapter.stop({ silent: true });
      this.claimRegistry.releaseInstance(id);
    }
    this.activeInstances.clear();
    this.tailer.dispose();
    for (const item of this.agents.values()) {
      item.adapter.stop({ silent: true });
    }
  }

  private clearStartupGate(agentId: string): void {
    const gate = this.startupGates.get(agentId);
    if (!gate) return;
    if (gate.settleTimer) clearTimeout(gate.settleTimer);
    if (gate.fallbackTimer) clearTimeout(gate.fallbackTimer);
    this.startupGates.delete(agentId);
  }

  private armStartupGate(managed: ManagedAgent, initialPending: string[] = []): void {
    const id = managed.config.id;
    this.clearStartupGate(id);
    const gate: StartupInputGate = {
      ready: false,
      pending: [...initialPending],
      settleTimer: null,
      fallbackTimer: null,
    };
    gate.fallbackTimer = setTimeout(() => {
      if (this.pendingMenuApprovals.has(id) || managed.state.status === 'waiting_approval') {
        return;
      }
      this.markStartupReady(managed, gate);
    }, this.startupFallbackMs);
    gate.fallbackTimer.unref();
    this.startupGates.set(id, gate);
  }

  private noteStartupOutput(managed: ManagedAgent, detectedStatus?: AgentStatus): void {
    const gate = this.startupGates.get(managed.config.id);
    if (!gate || gate.ready) return;
    if (this.pendingMenuApprovals.has(managed.config.id) || detectedStatus === 'waiting_approval') {
      return;
    }

    if (detectedStatus === 'waiting_input') {
      this.markStartupReady(managed, gate);
      return;
    }

    if (gate.settleTimer) clearTimeout(gate.settleTimer);
    gate.settleTimer = setTimeout(() => {
      if (
        this.pendingMenuApprovals.has(managed.config.id) ||
        managed.state.status === 'waiting_approval'
      ) {
        return;
      }
      this.markStartupReady(managed, gate);
    }, this.startupSettleMs);
    gate.settleTimer.unref();
  }

  private markStartupReady(managed: ManagedAgent, gate: StartupInputGate): void {
    if (gate.ready) return;
    if (this.startupGates.get(managed.config.id) !== gate) return;
    gate.ready = true;
    if (gate.settleTimer) {
      clearTimeout(gate.settleTimer);
      gate.settleTimer = null;
    }
    if (gate.fallbackTimer) {
      clearTimeout(gate.fallbackTimer);
      gate.fallbackTimer = null;
    }
    const queued = gate.pending.splice(0);
    if (queued.length === 0 || managed.adapter.getPid() === undefined) return;
    for (const text of queued) {
      try {
        managed.adapter.sendInput(text);
      } catch {
        // Ignore if PTY exited while flushing startup queue
      }
    }
  }

  private requireAgent(agentId: string): ManagedAgent {
    const managed = this.resolveManaged(agentId);
    if (!managed) throw new Error(`Unknown whitelisted agent: ${agentId}`);
    return managed;
  }

  private handleOutput(agentId: string, chunk: string): void {
    const managed = this.resolveManaged(agentId);
    if (!managed) return;
    const toolId = this.getToolIdFor(managed);
    this.broadcaster.emitOutput(managed, chunk);
    const parsed = managed.parser.feed(chunk, managed.config.name);
    const suppressTrustRedraw =
      parsed.approvalType === 'claude_trust' &&
      Date.now() < (this.suppressedTrustUntil.get(agentId) ?? 0);
    const inResumeScrollback =
      Date.now() < (this.suppressResumeScrollbackUntil.get(agentId) ?? 0);
    const suppressStaleResumeCard =
      inResumeScrollback &&
      isTranscriptProvider(toolId) &&
      !parsed.hasOscError &&
      parsed.approvalType !== 'claude_trust' &&
      (parsed.card?.kind === 'error' || parsed.card?.kind === 'approval');
    if (isTranscriptProvider(toolId) && parsed.cleanLines.length > 0 && this.tailer.hasSwitchIntent(agentId)) {
      this.tryDetectSwitchFromPtyOutput(agentId, toolId, managed, parsed.cleanLines.join('\n'));
    }
    if (parsed.card && !suppressTrustRedraw && !suppressStaleResumeCard) {
      const suppressNoisySummary =
        isTranscriptProvider(toolId) && parsed.card.kind === 'summary';
      let suppressDuplicateError = false;
      if (parsed.card.kind === 'error') {
        const prev = this.recentErrorFingerprint.get(agentId);
        const now = Date.now();
        if (prev && prev.body === parsed.card.body && now - prev.at < 4000) {
          suppressDuplicateError = true;
        } else {
          this.recentErrorFingerprint.set(agentId, { body: parsed.card.body, at: now });
        }
      }
      if (!suppressNoisySummary && !suppressDuplicateError) {
        this.broadcaster.emitCard(managed, parsed.card);
      }
    }
    if (parsed.approval && !suppressTrustRedraw && !suppressStaleResumeCard) {
      managed.state.pendingApproval = { ...parsed.approval, seq: managed.state.lastSeq };
      if (parsed.approvalType === 'claude_trust') {
        this.pendingMenuApprovals.add(agentId);
      } else {
        this.pendingMenuApprovals.delete(agentId);
      }
    }
    const nextDetectedStatus =
      suppressTrustRedraw || suppressStaleResumeCard ? 'running' : parsed.detectedStatus;
    if (nextDetectedStatus && nextDetectedStatus !== managed.state.status) {
      this.broadcaster.updateStatus(managed, nextDetectedStatus, { pid: managed.adapter.getPid() });
    }
    this.noteStartupOutput(managed, nextDetectedStatus);

    const pending = this.pendingInstances.get(agentId);
    if (pending && !pending.isBlankTerminal) {
      if (parsed.card?.kind === 'error') {
        this.rollbackPending(agentId, 'SPAWN_FAILED', parsed.card.body);
        return;
      }
      if (parsed.approval) {
        // Promote immediately even before transcript sessionId exists (e.g. Claude trust prompt) so user sees approval card
        if (!pending.state.sessionId) {
          pending.state.sessionId = `pending:${agentId}`;
        }
        pending.hasClaimedSessionId = true;
        pending.hasValidResponse = true;
        this.maybeCommitPending(agentId);
      } else if (!isTranscriptProvider(toolId)) {
        const cleaned = stripAnsi(chunk).trim();
        if (cleaned.length > 0) {
          pending.state.sessionId = `custom:${agentId}`;
          pending.hasClaimedSessionId = true;
          pending.hasValidResponse = true;
          this.maybeCommitPending(agentId);
        }
      }
    }
  }

  private handleExit(agentId: string, exitCode: number | null): void {
    if (this.pendingInstances.has(agentId)) {
      this.rollbackPending(
        agentId,
        'EXITED_BEFORE_COMMIT',
        `进程已提前退出（exit code: ${exitCode ?? 'null'}），未能建立有效会话`,
      );
      return;
    }

    this.clearStartupGate(agentId);
    this.pendingMenuApprovals.delete(agentId);
    this.tailer.stopTracking(agentId);
    this.claimRegistry.releaseInstance(agentId);

    const activeDyn = this.activeInstances.get(agentId);
    if (activeDyn) {
      const nextStatus: AgentStatus = exitCode && exitCode !== 0 ? 'error' : 'stopped';
      this.broadcaster.updateStatus(activeDyn, nextStatus, {
        exitCode,
        pid: undefined,
        clearApproval: true,
      });
      this.broadcaster.emitCard(activeDyn, {
        kind: nextStatus === 'error' ? 'error' : 'system',
        title: `${activeDyn.config.name} 已退出`,
        body: `进程已结束（exit code: ${exitCode ?? 'null'}），可点击下方「重新启动」恢复该会话或切至「原始终端」查看详情。`,
      });
      // Keep exited dynamic instance in activeInstances so frontend never silently jumps to another Agent
      this.emitFullSnapshot();
      return;
    }

    const managed = this.agents.get(agentId);
    if (!managed) return;
    const nextStatus: AgentStatus = exitCode && exitCode !== 0 ? 'error' : 'stopped';
    this.broadcaster.updateStatus(managed, nextStatus, { exitCode, pid: undefined, clearApproval: true });
    this.broadcaster.emitCard(managed, {
      kind: nextStatus === 'error' ? 'error' : 'system',
      title: `${managed.config.name} 已退出`,
      body: `进程已结束（exit code: ${exitCode ?? 'null'}）`,
    });
    this.emitFullSnapshot();
  }

  private handleError(agentId: string, err: Error): void {
    if (this.pendingInstances.has(agentId)) {
      this.rollbackPending(agentId, 'SPAWN_FAILED', err.message);
      return;
    }

    this.clearStartupGate(agentId);
    this.pendingMenuApprovals.delete(agentId);
    this.tailer.stopTracking(agentId);
    this.claimRegistry.releaseInstance(agentId);

    const activeDyn = this.activeInstances.get(agentId);
    if (activeDyn) {
      this.broadcaster.emitOutput(
        activeDyn,
        `\r\nError: Failed to spawn ${activeDyn.config.command}: ${err.message}\r\n`,
      );
      this.broadcaster.updateStatus(activeDyn, 'error', {
        exitCode: 1,
        pid: undefined,
        clearApproval: true,
      });
      this.broadcaster.emitCard(activeDyn, {
        kind: 'error',
        title: `${activeDyn.config.name} 启动失败`,
        body: err.message,
      });
      this.emitFullSnapshot();
      return;
    }

    const managed = this.agents.get(agentId);
    if (!managed) return;
    this.broadcaster.emitOutput(managed, `\r\nError: Failed to spawn ${managed.config.command}: ${err.message}\r\n`);
    this.broadcaster.updateStatus(managed, 'error', { exitCode: 1, pid: undefined });
    this.broadcaster.emitCard(managed, {
      kind: 'error',
      title: `${managed.config.name} 启动失败`,
      body: err.message,
    });
    this.emitFullSnapshot();
  }

  private pruneStoppedDynamicInstances(maxRetained = 6): void {
    const stoppedIds: string[] = [];
    for (const [id, inst] of this.activeInstances.entries()) {
      if (!isRunningStatus(inst.state.status)) {
        stoppedIds.push(id);
      }
    }
    while (stoppedIds.length > maxRetained) {
      const oldest = stoppedIds.shift();
      if (oldest) {
        this.activeInstances.delete(oldest);
        this.logBuffer.reset(oldest);
      }
    }
  }
}
