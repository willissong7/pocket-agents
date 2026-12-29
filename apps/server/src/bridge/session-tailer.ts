import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import type {
  ExternalSessionProvider,
  StreamCardPayload,
} from '@pocket-agent/shared';
import { getTailNewlineOffset, readJsonlColdStart, readJsonlDelta } from './incremental-jsonl.js';
import { getProviderStrategy } from './providers/registry.js';
import type { DiscoveredSession, SessionWatcher } from './session-watcher.js';
import { TranscriptClaimRegistry } from './transcript-claim-registry.js';

interface ActiveTail {
  provider: ExternalSessionProvider;
  startedAt: number;
  cwd?: string;
  filePath?: string;
  sessionId?: string;
  sqliteMode?: boolean;
  sqliteColdLoaded?: boolean;
  seenSqliteCards?: Map<string, string>;
  lastFileMtimeMs?: number;
  byteOffset?: number;
  nextLineIndex: number;
  skipExisting: boolean;
  switchIntentAt?: number;
  initialPromptFingerprint?: string;
  requirePromptMatch: boolean;
  recentUserInputs: Array<{ text: string; at: number }>;
  watcher?: fsSync.FSWatcher;
  walWatcher?: fsSync.FSWatcher;
  watchedPath?: string;
}

function normalizePromptFingerprint(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 120).toLowerCase();
}

export function isTranscriptProvider(id: string): id is ExternalSessionProvider {
  return id === 'codex' || id === 'claude' || id === 'agy' || id === 'opencode' || id === 'pi';
}

export interface TailerCardMeta {
  timestamp?: number;
  isHistory?: boolean;
  sessionId?: string;
}

const MAX_COLD_START_CARDS = 40;

export class ManagedTranscriptTailer {
  private readonly watcher: SessionWatcher;
  private readonly claimRegistry: TranscriptClaimRegistry;
  private readonly tails = new Map<string, ActiveTail>();
  private readonly onCard: (
    agentId: string,
    card: StreamCardPayload,
    meta?: TailerCardMeta,
  ) => void;
  private readonly onSessionSwitch?: (agentId: string, nextSession: DiscoveredSession) => void;
  private readonly onFileClaimed?: (agentId: string, filePath: string, sessionId: string) => void;
  private timer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor(
    watcher: SessionWatcher,
    onCard: (agentId: string, card: StreamCardPayload, meta?: TailerCardMeta) => void,
    onSessionSwitch?: (agentId: string, nextSession: DiscoveredSession) => void,
    options?: {
      claimRegistry?: TranscriptClaimRegistry;
      onFileClaimed?: (agentId: string, filePath: string, sessionId: string) => void;
    },
  ) {
    this.watcher = watcher;
    this.onCard = onCard;
    this.onSessionSwitch = onSessionSwitch;
    this.claimRegistry = options?.claimRegistry ?? new TranscriptClaimRegistry();
    this.onFileClaimed = options?.onFileClaimed;
  }

  startTracking(
    agentId: string,
    provider: ExternalSessionProvider,
    options?: {
      filePath?: string;
      sessionId?: string;
      skipExisting?: boolean;
      cwd?: string;
      initialPrompt?: string;
      requirePromptMatch?: boolean;
    },
  ): void {
    this.stopTracking(agentId);
    const fingerprint = options?.initialPrompt?.trim()
      ? normalizePromptFingerprint(options.initialPrompt)
      : undefined;
    const isSqliteOpenCode =
      provider === 'opencode' && this.watcher.isOpenCodeSqliteAvailable();
    const explicitFilePath = isSqliteOpenCode
      ? this.watcher.getOpenCodeDbPath()
      : options?.filePath;
    if (explicitFilePath && !isSqliteOpenCode) {
      this.claimRegistry.claimFile(explicitFilePath, agentId);
    }
    const explicitSessionId =
      options?.sessionId ??
      (explicitFilePath && !isSqliteOpenCode
        ? getProviderStrategy(provider).extractFallbackSessionId(explicitFilePath)
        : undefined);
    if (explicitSessionId) {
      this.claimRegistry.claimSession(provider, explicitSessionId, agentId);
    }
    this.tails.set(agentId, {
      provider,
      startedAt: Date.now(),
      cwd: options?.cwd,
      filePath: explicitFilePath,
      sessionId: explicitSessionId,
      sqliteMode: isSqliteOpenCode,
      seenSqliteCards: isSqliteOpenCode ? new Map<string, string>() : undefined,
      nextLineIndex: 0,
      skipExisting: Boolean(options?.skipExisting),
      initialPromptFingerprint: fingerprint,
      requirePromptMatch: Boolean(options?.requirePromptMatch),
      recentUserInputs: [],
    });
    this.ensureTimer();
    void this.pollOnce();
  }

  stopTracking(agentId: string): void {
    const existing = this.tails.get(agentId);
    if (existing) {
      this.closeTailWatcher(existing);
    }
    this.tails.delete(agentId);
    this.claimRegistry.releaseInstance(agentId);
    if (this.tails.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  noteUserInput(agentId: string, text: string): void {
    const tail = this.tails.get(agentId);
    if (!tail) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    const now = Date.now();
    if (!tail.initialPromptFingerprint) {
      tail.initialPromptFingerprint = normalizePromptFingerprint(trimmed);
    }
    tail.recentUserInputs.push({ text: trimmed, at: now });
    tail.recentUserInputs = tail.recentUserInputs.filter((x) => now - x.at < 15_000);
  }

  noteSessionSwitchIntent(agentId: string, cwd?: string): void {
    const tail = this.tails.get(agentId);
    if (!tail) return;
    tail.switchIntentAt = Date.now();
    if (cwd) tail.cwd = cwd;
  }

  hasSwitchIntent(agentId: string): boolean {
    const tail = this.tails.get(agentId);
    if (!tail?.switchIntentAt) return false;
    return Date.now() - tail.switchIntentAt <= 15 * 60 * 1000;
  }

  switchToSession(agentId: string, nextSession: DiscoveredSession): boolean {
    const tail = this.tails.get(agentId);
    if (!tail) return false;
    if (tail.sessionId && tail.sessionId === nextSession.sessionId) {
      tail.switchIntentAt = undefined;
      return false;
    }
    if (!tail.sqliteMode && this.claimRegistry.isFileClaimedByOther(nextSession.filePath, agentId)) {
      return false;
    }
    const existingOwner = this.claimRegistry.getInstanceBySession(
      tail.provider,
      nextSession.sessionId,
    );
    if (existingOwner && existingOwner !== agentId) {
      return false;
    }

    this.closeTailWatcher(tail);
    this.claimRegistry.releaseInstance(agentId);
    if (!tail.sqliteMode) {
      this.claimRegistry.claimFile(nextSession.filePath, agentId);
      tail.filePath = nextSession.filePath;
    }
    this.claimRegistry.claimSession(tail.provider, nextSession.sessionId, agentId);
    tail.sessionId = nextSession.sessionId;
    tail.byteOffset = undefined;
    tail.nextLineIndex = 0;
    tail.skipExisting = false;
    tail.sqliteColdLoaded = false;
    tail.seenSqliteCards?.clear();
    tail.lastFileMtimeMs = nextSession.updatedAt;
    tail.switchIntentAt = undefined;
    if (nextSession.cwd) tail.cwd = nextSession.cwd;
    this.onSessionSwitch?.(agentId, nextSession);
    void this.pollOnce();
    return true;
  }

  getTrackedFilePath(agentId: string): string | undefined {
    return this.tails.get(agentId)?.filePath;
  }

  getTrackedSessionId(agentId: string): string | undefined {
    return this.tails.get(agentId)?.sessionId;
  }

  dispose(): void {
    for (const [id, tail] of this.tails.entries()) {
      this.closeTailWatcher(tail);
      this.claimRegistry.releaseInstance(id);
    }
    this.tails.clear();
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, 800);
    this.timer.unref();
  }

  private closeTailWatcher(tail: ActiveTail): void {
    if (tail.watcher) {
      try {
        tail.watcher.close();
      } catch {
        // Ignore
      }
      tail.watcher = undefined;
    }
    if (tail.walWatcher) {
      try {
        tail.walWatcher.close();
      } catch {
        // Ignore
      }
      tail.walWatcher = undefined;
    }
    tail.watchedPath = undefined;
  }

  private attachFileWatcher(tail: ActiveTail): void {
    if (!tail.filePath || tail.watchedPath === tail.filePath) return;
    this.closeTailWatcher(tail);
    try {
      const w = fsSync.watch(tail.filePath, () => {
        void this.pollOnce();
      });
      w.on('error', () => undefined);
      tail.watcher = w;
      tail.watchedPath = tail.filePath;
    } catch {
      // Ignore if file watch unavailable
    }
    if (tail.sqliteMode) {
      try {
        const wal = fsSync.watch(`${tail.filePath}-wal`, () => {
          void this.pollOnce();
        });
        wal.on('error', () => undefined);
        tail.walWatcher = wal;
      } catch {
        // Ignore if WAL file does not exist yet
      }
    }
  }

  private async tryClaimCandidateFile(
    agentId: string,
    tail: ActiveTail,
  ): Promise<boolean> {
    if (tail.requirePromptMatch && !tail.initialPromptFingerprint) {
      // 空白 Pending 终端尚未收到首条正式用户输入，绝不抢占目录中任何其他会话文件
      return false;
    }
    const candidates = await this.watcher.findCandidateFilesSince(tail.provider, tail.startedAt);
    if (candidates.length === 0) return false;

    const strategy = getProviderStrategy(tail.provider);
    for (const candidatePath of candidates) {
      if (this.claimRegistry.isFileClaimedByOther(candidatePath, agentId)) {
        continue;
      }

      if (tail.initialPromptFingerprint) {
        const cold = await readJsonlColdStart(candidatePath);
        if (!cold) continue;
        const lines = [...cold.headLines, ...cold.tailLines];
        let matchedPrompt = false;
        let sawAnyUser = false;
        let extractedSessionId: string | undefined;
        let extractedCwd: string | undefined;

        for (let i = 0; i < lines.length; i += 1) {
          const parsed = strategy.parseJsonlLine(lines[i]!, i);
          if (!parsed) continue;
          if (!extractedSessionId && parsed.sessionId) extractedSessionId = parsed.sessionId;
          if (!extractedCwd && parsed.cwd) extractedCwd = parsed.cwd;
          if (parsed.card?.card.kind === 'user') {
            sawAnyUser = true;
            const fp = normalizePromptFingerprint(parsed.card.card.body);
            if (
              fp === tail.initialPromptFingerprint ||
              fp.startsWith(tail.initialPromptFingerprint) ||
              tail.initialPromptFingerprint.startsWith(fp)
            ) {
              matchedPrompt = true;
            }
          }
        }

        if (tail.cwd && extractedCwd && extractedCwd !== tail.cwd) {
          continue;
        }
        if (!matchedPrompt) {
          // 候选文件已写入其他首句，肯定不属于本实例；若尚无 user 行则等下一轮轮询再判
          if (sawAnyUser || tail.requirePromptMatch) continue;
        }

        const resolvedSessionId =
          extractedSessionId ?? strategy.extractFallbackSessionId(candidatePath);
        if (!this.claimRegistry.claimFile(candidatePath, agentId)) continue;
        if (resolvedSessionId) {
          if (!this.claimRegistry.claimSession(tail.provider, resolvedSessionId, agentId)) {
            this.claimRegistry.releaseInstance(agentId);
            continue;
          }
        }
        tail.filePath = candidatePath;
        tail.sessionId = resolvedSessionId;
        if (resolvedSessionId) {
          this.onFileClaimed?.(agentId, candidatePath, resolvedSessionId);
        }
        return true;
      }

      // Legacy / non-prompt-gated single-slot fallback
      const resolvedSessionId = strategy.extractFallbackSessionId(candidatePath);
      if (!this.claimRegistry.claimFile(candidatePath, agentId)) continue;
      if (resolvedSessionId) {
        this.claimRegistry.claimSession(tail.provider, resolvedSessionId, agentId);
      }
      tail.filePath = candidatePath;
      tail.sessionId = resolvedSessionId;
      if (resolvedSessionId) {
        this.onFileClaimed?.(agentId, candidatePath, resolvedSessionId);
      }
      return true;
    }

    return false;
  }

  private async maybeHotSwitchSession(agentId: string, tail: ActiveTail): Promise<boolean> {
    if (!tail.switchIntentAt) return false;
    const elapsed = Date.now() - tail.switchIntentAt;
    if (elapsed > 15 * 60 * 1000) {
      tail.switchIntentAt = undefined;
      return false;
    }

    const candidate = await this.watcher.findActiveSwitchCandidate(tail.provider, {
      currentFilePath: tail.filePath,
      sinceMs: tail.switchIntentAt,
      cwd: tail.cwd,
    });
    if (!candidate) return false;
    if (this.claimRegistry.isFileClaimedByOther(candidate.filePath, agentId)) {
      return false;
    }

    // Only hot-switch if the current file has NOT been modified more recently than the candidate
    let currentMtime = tail.lastFileMtimeMs ?? 0;
    if (tail.filePath) {
      try {
        const st = await fs.stat(tail.filePath);
        currentMtime = st.mtimeMs;
      } catch {
        currentMtime = 0;
      }
    }
    if (candidate.updatedAt < currentMtime) {
      return false;
    }

    return this.switchToSession(agentId, candidate);
  }

  private maybeHotSwitchOpenCodeSqliteSession(agentId: string, tail: ActiveTail): boolean {
    if (!tail.switchIntentAt) return false;
    if (Date.now() - tail.switchIntentAt > 15 * 60 * 1000) {
      tail.switchIntentAt = undefined;
      return false;
    }
    const candidates = this.watcher
      .listOpenCodeSqliteSessions(24)
      .filter(
        (s) =>
          !s.isSubagent &&
          s.sessionId !== tail.sessionId &&
          s.updatedAt >= tail.switchIntentAt! - 1000,
      );
    const normalizedTailCwd = tail.cwd?.replace(/[\\/]+$/, '').toLowerCase();
    for (const candidate of candidates) {
      const owner = this.claimRegistry.getInstanceBySession('opencode', candidate.sessionId);
      if (owner && owner !== agentId) continue;
      const normCandidateCwd = candidate.cwd?.replace(/[\\/]+$/, '').toLowerCase();
      if (normalizedTailCwd && normCandidateCwd && normCandidateCwd !== normalizedTailCwd) {
        continue;
      }
      return this.switchToSession(agentId, {
        ...candidate,
        filePath: tail.filePath ?? this.watcher.getOpenCodeDbPath(),
      });
    }
    return false;
  }

  private tryClaimOpenCodeSqliteSession(agentId: string, tail: ActiveTail): boolean {
    if (tail.requirePromptMatch && !tail.initialPromptFingerprint) {
      return false;
    }
    const candidates = this.watcher
      .listOpenCodeSqliteSessions(24)
      .filter((s) => !s.isSubagent && s.updatedAt >= tail.startedAt - 3000);
    const normalizedTailCwd = tail.cwd?.replace(/[\\/]+$/, '').toLowerCase();

    for (const candidate of candidates) {
      if (this.claimRegistry.getInstanceBySession('opencode', candidate.sessionId)) {
        const owner = this.claimRegistry.getInstanceBySession('opencode', candidate.sessionId);
        if (owner && owner !== agentId) continue;
      }
      const normCandidateCwd = candidate.cwd?.replace(/[\\/]+$/, '').toLowerCase();
      if (normalizedTailCwd && normCandidateCwd && normCandidateCwd !== normalizedTailCwd) {
        continue;
      }

      if (tail.initialPromptFingerprint) {
        const payload = this.watcher.readOpenCodeSqliteCards(candidate.sessionId, 20);
        if (!payload) continue;
        let matchedPrompt = false;
        let sawAnyUser = false;
        for (const item of payload.cards) {
          if (item.card.kind !== 'user') continue;
          sawAnyUser = true;
          const fp = normalizePromptFingerprint(item.card.body);
          if (
            fp === tail.initialPromptFingerprint ||
            fp.startsWith(tail.initialPromptFingerprint) ||
            tail.initialPromptFingerprint.startsWith(fp)
          ) {
            matchedPrompt = true;
            break;
          }
        }
        if (!matchedPrompt && (sawAnyUser || tail.requirePromptMatch)) {
          continue;
        }
      }

      if (!this.claimRegistry.claimSession('opencode', candidate.sessionId, agentId)) {
        continue;
      }
      tail.sessionId = candidate.sessionId;
      this.onFileClaimed?.(agentId, tail.filePath ?? this.watcher.getOpenCodeDbPath(), candidate.sessionId);
      return true;
    }
    return false;
  }

  private pollOpenCodeSqliteCards(agentId: string, tail: ActiveTail): void {
    if (!tail.sessionId) return;
    const payload = this.watcher.readOpenCodeSqliteCards(tail.sessionId, 100);
    if (!payload) return;

    const seen = (tail.seenSqliteCards ??= new Map<string, string>());
    const now = Date.now();
    tail.recentUserInputs = tail.recentUserInputs.filter((x) => now - x.at < 15_000);

    const fingerprintOf = (c: StreamCardPayload) =>
      `${c.kind}|${c.title}|${c.body}|${c.steps?.join('|') ?? ''}`;

    if (!tail.sqliteColdLoaded) {
      tail.sqliteColdLoaded = true;
      if (tail.skipExisting) {
        for (const item of payload.cards) {
          seen.set(item.id, fingerprintOf(item.card));
        }
        return;
      }
      const initialSlice = payload.cards.slice(-MAX_COLD_START_CARDS);
      for (const item of payload.cards) {
        seen.set(item.id, fingerprintOf(item.card));
      }
      for (const item of initialSlice) {
        if (item.card.kind === 'user') {
          const dupIdx = tail.recentUserInputs.findIndex((x) => x.text === item.card.body.trim());
          if (dupIdx !== -1) {
            tail.recentUserInputs.splice(dupIdx, 1);
            continue;
          }
        }
        this.onCard(agentId, item.card, {
          timestamp: item.timestamp,
          isHistory: !tail.requirePromptMatch,
          sessionId: tail.sessionId,
        });
      }
      return;
    }

    for (const item of payload.cards) {
      const fp = fingerprintOf(item.card);
      const prev = seen.get(item.id);
      if (prev === fp) continue;
      seen.set(item.id, fp);

      if (item.card.kind === 'user') {
        if (prev !== undefined) continue;
        const dupIdx = tail.recentUserInputs.findIndex((x) => x.text === item.card.body.trim());
        if (dupIdx !== -1) {
          tail.recentUserInputs.splice(dupIdx, 1);
          continue;
        }
      }

      if (item.card.kind === 'summary' && !item.card.body.trim() && (!item.card.steps || item.card.steps.length === 0)) {
        continue;
      }

      this.onCard(agentId, item.card, {
        timestamp: item.timestamp,
        isHistory: false,
        sessionId: tail.sessionId,
      });
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.polling || this.tails.size === 0) return;
    this.polling = true;
    try {
      for (const [agentId, tail] of this.tails.entries()) {
        if (tail.sqliteMode) {
          this.attachFileWatcher(tail);
          if (tail.sessionId) {
            this.maybeHotSwitchOpenCodeSqliteSession(agentId, tail);
          } else {
            this.tryClaimOpenCodeSqliteSession(agentId, tail);
          }
          if (tail.sessionId) {
            this.pollOpenCodeSqliteCards(agentId, tail);
          }
          continue;
        }
        if (tail.filePath) {
          await this.maybeHotSwitchSession(agentId, tail);
        }
        if (!tail.filePath) {
          await this.tryClaimCandidateFile(agentId, tail);
        }
        if (!tail.filePath) continue;
        this.attachFileWatcher(tail);

        if (tail.byteOffset === undefined) {
          if (tail.skipExisting) {
            const offset = await getTailNewlineOffset(tail.filePath);
            if (offset !== null) tail.byteOffset = offset;
            continue;
          }
          const cold = await readJsonlColdStart(tail.filePath);
          if (!cold) continue;
          tail.byteOffset = cold.nextOffset;
          tail.lastFileMtimeMs = cold.mtimeMs;
          // 首次冷启动回放已有历史：若该文件刚被新建认领（requirePromptMatch=true），视为实时首轮卡片而非历史静音回放
          this.emitLines(agentId, tail, [...cold.headLines, ...cold.tailLines], {
            isHistory: !tail.requirePromptMatch,
            maxCards: MAX_COLD_START_CARDS,
          });
          continue;
        }

        const delta = await readJsonlDelta(tail.filePath, tail.byteOffset);
        if (!delta) continue;
        if (delta.reset) {
          tail.nextLineIndex = 0;
        }
        tail.byteOffset = delta.nextOffset;
        tail.lastFileMtimeMs = delta.mtimeMs;
        if (delta.lines.length > 0) {
          this.emitLines(agentId, tail, delta.lines, { isHistory: false });
        }
      }
    } finally {
      this.polling = false;
    }
  }

  private emitLines(
    agentId: string,
    tail: ActiveTail,
    lines: string[],
    opts: { isHistory: boolean; maxCards?: number },
  ): void {
    const strategy = getProviderStrategy(tail.provider);
    const now = Date.now();
    const collected: Array<{ card: StreamCardPayload; timestamp: number }> = [];

    for (const line of lines) {
      const lineIdx = tail.nextLineIndex++;
      const parsed = strategy.parseJsonlLine(line, lineIdx);
      if (parsed?.sessionId && !tail.sessionId) {
        tail.sessionId = parsed.sessionId;
        this.claimRegistry.claimSession(tail.provider, parsed.sessionId, agentId);
        if (tail.filePath) {
          this.onFileClaimed?.(agentId, tail.filePath, parsed.sessionId);
        }
      }
      if (!parsed?.card) continue;

      if (parsed.card.card.kind === 'user') {
        const body = parsed.card.card.body.trim();
        tail.recentUserInputs = tail.recentUserInputs.filter((x) => now - x.at < 15_000);
        const dupIdx = tail.recentUserInputs.findIndex((x) => x.text === body);
        if (dupIdx !== -1) {
          tail.recentUserInputs.splice(dupIdx, 1);
          continue;
        }
      }

      collected.push({ card: parsed.card.card, timestamp: parsed.card.timestamp });
    }

    const toEmit =
      opts.maxCards && collected.length > opts.maxCards
        ? collected.slice(-opts.maxCards)
        : collected;
    for (const item of toEmit) {
      this.onCard(agentId, item.card, {
        timestamp: item.timestamp,
        isHistory: opts.isHistory,
        sessionId: tail.sessionId,
      });
    }
  }
}
