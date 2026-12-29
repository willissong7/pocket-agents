import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ExternalSessionCardItem,
  ExternalSessionCardsPayload,
  ExternalSessionInfo,
  ExternalSessionProvider,
} from '@pocket-agent/shared';
import { AgyMetaStore, type AgyConversationMeta } from './agy-meta.js';
import { readJsonlColdStart, readJsonlDelta } from './incremental-jsonl.js';
import type { ProcessProbeSnapshot } from './process-probe.js';
import { OpenCodeSqliteStore } from './providers/opencode-sqlite-store.js';
import { getProviderStrategy } from './providers/registry.js';

export interface DiscoveredSession extends ExternalSessionInfo {
  filePath: string;
}

export interface SessionWatcherRoots {
  codexDir?: string;
  claudeDir?: string;
  agyDir?: string;
  agyHomeDir?: string;
  opencodeDir?: string;
  opencodeHomeDir?: string;
  piDir?: string;
}

interface ParsedFileState {
  mtimeMs: number;
  size: number;
  byteOffset: number;
  nextLineIndex: number;
  hasExplicitTitle: boolean;
  hasUserInput: boolean;
  parsedSubagent: boolean;
  parsedParentId?: string;
  parsedSubagentName?: string;
  info: DiscoveredSession;
  cards: ExternalSessionCardItem[];
}

function normalizeCwd(raw: string | undefined): string {
  if (!raw || !raw.trim()) return '';
  const trimmed = raw.trim();
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}\\`;
  }
  return trimmed.replace(/[\\/]+$/, '') || '/';
}

function cwdComparable(raw: string | undefined): string {
  const cleaned = normalizeCwd(raw);
  if (!cleaned) return '';
  return cleaned.replace(/\\/g, '/').toLowerCase();
}

async function collectJsonlFiles(
  rootDir: string,
  maxDepth: number,
  depth = 0,
): Promise<Array<{ filePath: string; mtimeMs: number; size: number }>> {
  if (depth > maxDepth) return [];
  let entries;
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results: Array<{ filePath: string; mtimeMs: number; size: number }> = [];
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      const sub = await collectJsonlFiles(fullPath, maxDepth, depth + 1);
      results.push(...sub);
    } else if (entry.isFile() && (entry.name.endsWith('.jsonl') || entry.name.endsWith('.json'))) {
      try {
        const stat = await fs.stat(fullPath);
        if (stat.size > 0) {
          results.push({ filePath: fullPath, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      } catch {
        // Ignore transient file removal
      }
    }
  }
  return results;
}

function applyParsedLinesToState(
  state: ParsedFileState,
  provider: ExternalSessionProvider,
  lines: string[],
  maxCards: number,
  agyMeta?: AgyConversationMeta,
): void {
  const strategy = getProviderStrategy(provider);
  for (const line of lines) {
    const lineIdx = state.nextLineIndex++;
    const parsed = strategy.parseJsonlLine(line, lineIdx);
    if (!parsed) continue;
    if (parsed.sessionId) state.info.sessionId = parsed.sessionId;
    if (parsed.cwd) state.info.cwd = normalizeCwd(parsed.cwd);
    if (parsed.hasUserInput) state.hasUserInput = true;
    if (parsed.isSubagent) state.parsedSubagent = true;
    if (parsed.parentSessionId && !state.parsedParentId) {
      state.parsedParentId = parsed.parentSessionId;
    }
    if (parsed.subagentName && !state.parsedSubagentName) {
      state.parsedSubagentName = parsed.subagentName;
    }
    if (parsed.userTitle && !state.hasExplicitTitle) {
      state.info.title = parsed.userTitle.slice(0, 64);
      state.hasExplicitTitle = true;
    }
    if (parsed.card) {
      const c = parsed.card.card;
      const snippetRaw = c.commandPreview || c.body || c.title;
      if (snippetRaw) {
        state.info.lastSnippet = snippetRaw.replace(/\s+/g, ' ').trim().slice(0, 96);
      }
      state.cards.push(parsed.card);
      if (state.cards.length > maxCards) state.cards.shift();
    }
  }

  if (agyMeta?.cwd) {
    state.info.cwd = normalizeCwd(agyMeta.cwd);
  }
  if (agyMeta?.title) {
    state.info.title = agyMeta.title.slice(0, 64);
    state.hasExplicitTitle = true;
  }

  const isSubagent =
    agyMeta?.isSubagent ??
    (provider === 'agy' ? state.parsedSubagent && !state.hasUserInput : state.parsedSubagent);
  const parentSessionId = agyMeta?.parentConversationId ?? state.parsedParentId;
  const subagentName = agyMeta?.subagentName ?? state.parsedSubagentName;

  if (isSubagent) {
    state.info.isSubagent = true;
    if (!state.hasExplicitTitle) {
      state.info.title = subagentName ? `Subagent · ${subagentName}` : 'Subagent 子会话';
    }
  } else {
    delete state.info.isSubagent;
  }

  if (parentSessionId) state.info.parentSessionId = parentSessionId;
  if (subagentName) state.info.subagentName = subagentName;
  if (agyMeta?.isRunning) {
    state.info.processAlive = true;
  } else {
    delete state.info.processAlive;
  }
}

export async function inspectSessionFile(
  provider: ExternalSessionProvider,
  filePath: string,
  mtimeMs: number,
  maxCards = 40,
  agyMetaMap?: Map<string, AgyConversationMeta>,
): Promise<{ info: DiscoveredSession; cards: ExternalSessionCardItem[] }> {
  const cold = await readJsonlColdStart(filePath);
  if (!cold) {
    throw new Error(`Unable to read session file: ${filePath}`);
  }
  const strategy = getProviderStrategy(provider);
  const initialId = strategy.extractFallbackSessionId(filePath);
  const pathSubagent = strategy.isPathSubagent(filePath);

  const state: ParsedFileState = {
    mtimeMs: cold.mtimeMs || mtimeMs,
    size: cold.size,
    byteOffset: cold.nextOffset,
    nextLineIndex: 0,
    hasExplicitTitle: false,
    hasUserInput: false,
    parsedSubagent: pathSubagent,
    info: {
      sessionId: initialId,
      provider,
      title: `${provider.toUpperCase()} 会话`,
      cwd: '',
      updatedAt: Math.round(cold.mtimeMs || mtimeMs),
      filePath,
    },
    cards: [],
  };

  const lines = [...cold.headLines, ...cold.tailLines];
  applyParsedLinesToState(
    state,
    provider,
    lines,
    maxCards,
    provider === 'agy' ? agyMetaMap?.get(initialId) : undefined,
  );

  return {
    info: { ...state.info },
    cards: [...state.cards],
  };
}

function isHomeOrRootDir(raw: string | undefined, homeDir: string): boolean {
  const target = cwdComparable(raw);
  if (!target) return false;
  const home = cwdComparable(homeDir);
  return target === home || target === '/' || /^[a-z]:\/?$/.test(target);
}

function isDirAncestor(ancestor: string, target: string, homeDir: string): boolean {
  const anc = cwdComparable(ancestor);
  const tgt = cwdComparable(target);
  const home = cwdComparable(homeDir);
  return (
    Boolean(anc) &&
    Boolean(tgt) &&
    anc !== home &&
    anc !== '/' &&
    !/^[a-z]:\/?$/.test(anc) &&
    tgt.startsWith(`${anc}/`)
  );
}

function matchesSessionIdRef(sessionId: string, candidateId: string): boolean {
  return (
    sessionId === candidateId ||
    sessionId.startsWith(candidateId) ||
    candidateId.startsWith(sessionId)
  );
}

function applyProcessProbe(
  sessions: DiscoveredSession[],
  probe: ProcessProbeSnapshot,
): void {
  const unmatched = [...probe.processes];
  const claimedInPass1 = new Set<string>();
  const takeMatch = (predicate: (proc: (typeof unmatched)[number]) => boolean): boolean => {
    const idx = unmatched.findIndex(predicate);
    if (idx === -1) return false;
    unmatched.splice(idx, 1);
    return true;
  };
  const sessionKey = (s: DiscoveredSession) => `${s.provider}:${s.sessionId}`;

  // Pass 1a: exact --resume / --conversation CLI arg match
  for (const session of sessions) {
    if (session.isSubagent) continue;
    const hit = takeMatch(
      (p) =>
        p.provider === session.provider &&
        Boolean(p.resumeSessionId) &&
        matchesSessionIdRef(session.sessionId, p.resumeSessionId!),
    );
    if (hit) {
      session.processAlive = true;
      claimedInPass1.add(sessionKey(session));
    }
  }

  // Pass 1b: primary OS open session handle (e.g. AGY conversations/<uuid>.db lock)
  for (const session of sessions) {
    if (session.isSubagent || claimedInPass1.has(sessionKey(session))) continue;
    const hit = takeMatch(
      (p) =>
        p.provider === session.provider &&
        Boolean(p.openSessionIds?.[0]) &&
        matchesSessionIdRef(session.sessionId, p.openSessionIds![0]!),
    );
    if (hit) {
      session.processAlive = true;
      claimedInPass1.add(sessionKey(session));
    }
  }

  // Pass 1c: secondary OS open session handle (e.g. idle brain/<uuid> dir; sessions already sorted updatedAt desc)
  for (const session of sessions) {
    if (session.isSubagent || claimedInPass1.has(sessionKey(session))) continue;
    const hit = takeMatch(
      (p) =>
        p.provider === session.provider &&
        Boolean(p.openSessionIds?.some((id) => matchesSessionIdRef(session.sessionId, id))),
    );
    if (hit) {
      session.processAlive = true;
      claimedInPass1.add(sessionKey(session));
    }
  }

  const homeDir = normalizeCwd(os.homedir());

  // Pass 2a: exact project-directory match (excluding bare $HOME / root so old dead $HOME sessions don't hijack slots)
  for (const session of sessions) {
    if (session.isSubagent) continue;
    if (session.processAlive) {
      if (session.provider === 'agy' && !claimedInPass1.has(sessionKey(session))) {
        const sCwd = cwdComparable(session.cwd);
        const anyAgy =
          (sCwd && !isHomeOrRootDir(session.cwd, homeDir)
            ? takeMatch((p) => p.provider === 'agy' && cwdComparable(p.cwd) === sCwd)
            : false) || takeMatch((p) => p.provider === 'agy');
        session.processAlive = anyAgy || probe.externalByProvider.agy > 0;
      }
      continue;
    }
    const sCwd = cwdComparable(session.cwd);
    if (!sCwd || isHomeOrRootDir(session.cwd, homeDir)) continue;
    const hit = takeMatch(
      (p) => p.provider === session.provider && Boolean(p.cwd) && cwdComparable(p.cwd) === sCwd,
    );
    if (hit) {
      session.processAlive = true;
    }
  }

  // Pass 2b: bidirectional parent/subdirectory match for non-$HOME project dirs
  for (const session of sessions) {
    if (session.isSubagent || session.processAlive || !session.cwd) continue;
    const hit = takeMatch(
      (p) =>
        p.provider === session.provider &&
        Boolean(p.cwd) &&
        (isDirAncestor(p.cwd!, session.cwd, homeDir) || isDirAncestor(session.cwd, p.cwd!, homeDir)),
    );
    if (hit) {
      session.processAlive = true;
    }
  }

  // Pass 2c: processes launched from $HOME (without open-FD hints) match most-recently-updated sessions under $HOME or $HOME/...
  const homeCmp = cwdComparable(homeDir);
  for (const session of sessions) {
    if (session.isSubagent || session.processAlive) continue;
    const sCwd = cwdComparable(session.cwd);
    const underHome = !sCwd || sCwd === homeCmp || sCwd.startsWith(`${homeCmp}/`);
    if (!underHome) continue;
    const hit = takeMatch(
      (p) => p.provider === session.provider && Boolean(p.cwd) && isHomeOrRootDir(p.cwd, homeDir),
    );
    if (hit) {
      session.processAlive = true;
    }
  }

  // Pass 2d: fallback for platforms where process cwd cannot be inspected (e.g., Windows without lsof).
  // Match remaining unmatched no-cwd live processes to the most recently updated root sessions of that provider.
  for (const session of sessions) {
    if (session.isSubagent || session.processAlive) continue;
    const hit = takeMatch((p) => p.provider === session.provider && !p.cwd);
    if (hit) {
      session.processAlive = true;
    }
  }

  // Pass 3: explicitly mark remaining sessions as not alive when probe ran
  for (const session of sessions) {
    if (session.processAlive !== true) {
      session.processAlive = false;
    }
  }
}

export class SessionWatcher {
  private readonly roots: Required<SessionWatcherRoots>;
  private readonly agyMetaStore?: AgyMetaStore;
  private readonly opencodeSqliteStore: OpenCodeSqliteStore;
  private cache = new Map<string, DiscoveredSession>();
  private fileStateCache = new Map<string, ParsedFileState>();

  constructor(roots: SessionWatcherRoots = {}) {
    const codexResolved = getProviderStrategy('codex').resolveRoots();
    const claudeResolved = getProviderStrategy('claude').resolveRoots();
    const agyResolved = getProviderStrategy('agy').resolveRoots();
    const opencodeResolved = getProviderStrategy('opencode').resolveRoots();
    const piResolved = getProviderStrategy('pi').resolveRoots();

    const agyDir = roots.agyDir ?? agyResolved.sessionsDir;
    const agyHomeDir =
      roots.agyHomeDir ??
      (roots.agyDir && roots.agyDir !== agyResolved.sessionsDir
        ? agyDir
        : agyResolved.homeDir);
    const opencodeDir = roots.opencodeDir ?? opencodeResolved.sessionsDir;
    const opencodeHomeDir =
      roots.opencodeHomeDir ??
      (roots.opencodeDir && roots.opencodeDir !== opencodeResolved.sessionsDir
        ? opencodeDir
        : opencodeResolved.homeDir);

    this.roots = {
      codexDir: roots.codexDir ?? codexResolved.sessionsDir,
      claudeDir: roots.claudeDir ?? claudeResolved.sessionsDir,
      agyDir,
      agyHomeDir,
      opencodeDir,
      opencodeHomeDir,
      piDir: roots.piDir ?? piResolved.sessionsDir,
    };

    if (!roots.agyDir || roots.agyDir === agyResolved.sessionsDir || roots.agyHomeDir) {
      this.agyMetaStore = new AgyMetaStore(this.roots.agyHomeDir);
    }
    this.opencodeSqliteStore = new OpenCodeSqliteStore(this.roots.opencodeHomeDir);
  }

  getResolvedRoots(): Readonly<Required<SessionWatcherRoots>> {
    return { ...this.roots };
  }

  private static key(provider: ExternalSessionProvider, sessionId: string): string {
    return `${provider}:${sessionId}`;
  }

  private async readOrUpdateFileState(
    provider: ExternalSessionProvider,
    filePath: string,
    mtimeMs: number,
    size: number,
    maxCards: number,
    agyMetaMap?: Map<string, AgyConversationMeta>,
  ): Promise<ParsedFileState> {
    const strategy = getProviderStrategy(provider);
    const existing = this.fileStateCache.get(filePath);
    const agyId = provider === 'agy' ? strategy.extractFallbackSessionId(filePath) : '';
    const agyMeta = provider === 'agy' ? agyMetaMap?.get(agyId) : undefined;

    if (
      existing &&
      existing.mtimeMs === mtimeMs &&
      existing.size === size &&
      existing.cards.length <= maxCards &&
      maxCards <= 50
    ) {
      // Refresh lightweight AGY DB flags (title/running/cwd) without re-reading disk
      applyParsedLinesToState(existing, provider, [], maxCards, agyMeta);
      return existing;
    }

    if (existing && size >= existing.byteOffset) {
      const delta = await readJsonlDelta(filePath, existing.byteOffset);
      if (delta) {
        if (delta.reset) {
          existing.cards = [];
          existing.nextLineIndex = 0;
          existing.hasExplicitTitle = false;
          existing.hasUserInput = false;
          existing.info.lastSnippet = undefined;
        }
        existing.mtimeMs = delta.mtimeMs;
        existing.size = delta.size;
        existing.byteOffset = delta.nextOffset;
        existing.info.updatedAt = Math.round(delta.mtimeMs);
        applyParsedLinesToState(existing, provider, delta.lines, Math.max(maxCards, 50), agyMeta);
        return existing;
      }
    }

    if (filePath.endsWith('.json')) {
      const rawJson = await fs.readFile(filePath, 'utf8');
      const state: ParsedFileState = {
        mtimeMs,
        size,
        byteOffset: Buffer.byteLength(rawJson, 'utf8'),
        nextLineIndex: 0,
        hasExplicitTitle: false,
        hasUserInput: false,
        parsedSubagent: strategy.isPathSubagent(filePath),
        info: {
          sessionId: strategy.extractFallbackSessionId(filePath),
          provider,
          title: `${provider.toUpperCase()} 会话`,
          cwd: '',
          updatedAt: Math.round(mtimeMs),
          filePath,
        },
        cards: [],
      };
      applyParsedLinesToState(state, provider, [rawJson], Math.max(maxCards, 50), agyMeta);
      this.fileStateCache.set(filePath, state);
      return state;
    }

    const cold = await readJsonlColdStart(filePath);
    if (!cold) {
      throw new Error(`Unable to inspect session file: ${filePath}`);
    }
    const initialId = strategy.extractFallbackSessionId(filePath);
    const pathSubagent = strategy.isPathSubagent(filePath);

    const state: ParsedFileState = {
      mtimeMs: cold.mtimeMs || mtimeMs,
      size: cold.size,
      byteOffset: cold.nextOffset,
      nextLineIndex: 0,
      hasExplicitTitle: false,
      hasUserInput: false,
      parsedSubagent: pathSubagent,
      info: {
        sessionId: initialId,
        provider,
        title: `${provider.toUpperCase()} 会话`,
        cwd: '',
        updatedAt: Math.round(cold.mtimeMs || mtimeMs),
        filePath,
      },
      cards: [],
    };
    applyParsedLinesToState(
      state,
      provider,
      [...cold.headLines, ...cold.tailLines],
      Math.max(maxCards, 50),
      agyMeta,
    );
    this.fileStateCache.set(filePath, state);
    return state;
  }

  async scanRecentSessions(
    limit = 32,
    probeSnapshot?: ProcessProbeSnapshot,
  ): Promise<DiscoveredSession[]> {
    const codexStrategy = getProviderStrategy('codex');
    const claudeStrategy = getProviderStrategy('claude');
    const agyStrategy = getProviderStrategy('agy');
    const opencodeStrategy = getProviderStrategy('opencode');
    const piStrategy = getProviderStrategy('pi');
    const [codexFiles, claudeFiles, agyFiles, opencodeFiles, piFiles, agyMetaMap] =
      await Promise.all([
        collectJsonlFiles(this.roots.codexDir, codexStrategy.scanDepth),
        collectJsonlFiles(this.roots.claudeDir, claudeStrategy.scanDepth),
        collectJsonlFiles(this.roots.agyDir, agyStrategy.scanDepth),
        collectJsonlFiles(this.roots.opencodeDir, opencodeStrategy.scanDepth),
        collectJsonlFiles(this.roots.piDir, piStrategy.scanDepth),
        this.agyMetaStore ? this.agyMetaStore.loadMap() : Promise.resolve(undefined),
      ]);

    const tagged: Array<{
      provider: ExternalSessionProvider;
      filePath: string;
      mtimeMs: number;
      size: number;
    }> = [
      ...codexFiles
        .filter((f) => codexStrategy.matchesSessionFile(f.filePath))
        .map((f) => ({ provider: 'codex' as const, ...f })),
      ...claudeFiles
        .filter((f) => claudeStrategy.matchesSessionFile(f.filePath))
        .map((f) => ({ provider: 'claude' as const, ...f })),
      ...agyFiles
        .filter((f) => agyStrategy.matchesSessionFile(f.filePath))
        .map((f) => ({ provider: 'agy' as const, ...f })),
      ...opencodeFiles
        .filter((f) => opencodeStrategy.matchesSessionFile(f.filePath))
        .map((f) => ({ provider: 'opencode' as const, ...f })),
      ...piFiles
        .filter((f) => piStrategy.matchesSessionFile(f.filePath))
        .map((f) => ({ provider: 'pi' as const, ...f })),
    ];

    tagged.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const scanCap = Math.max(limit * 4, 96);
    const candidates = tagged.slice(0, scanCap);

    const roots: DiscoveredSession[] = [];
    const subagents: DiscoveredSession[] = [];
    const seenKeys = new Set<string>();

    // 新版 OpenCode SQLite 数据源（先汇入公共候选池，按 updatedAt 统一排序后再截断，避免抢占其他 Agent 配额）
    if (this.opencodeSqliteStore.isAvailable()) {
      for (const s of this.opencodeSqliteStore.listRecentSessions(limit)) {
        const key = SessionWatcher.key(s.provider, s.sessionId);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        this.cache.set(key, s);
        if (s.isSubagent) {
          subagents.push(s);
        } else {
          roots.push(s);
        }
      }
    }

    let fileRootCount = 0;
    let fileSubagentCount = 0;
    for (const item of candidates) {
      try {
        const state = await this.readOrUpdateFileState(
          item.provider,
          item.filePath,
          item.mtimeMs,
          item.size,
          50,
          agyMetaMap,
        );
        const snapshotInfo: DiscoveredSession = { ...state.info };
        const key = SessionWatcher.key(snapshotInfo.provider, snapshotInfo.sessionId);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        this.cache.set(key, snapshotInfo);
        if (snapshotInfo.isSubagent) {
          if (fileSubagentCount < limit) {
            subagents.push(snapshotInfo);
            fileSubagentCount += 1;
          }
        } else if (fileRootCount < limit) {
          roots.push(snapshotInfo);
          fileRootCount += 1;
        }
        if (fileRootCount >= limit && fileSubagentCount >= limit) break;
      } catch {
        // Ignore unreadable/partial files
      }
    }

    roots.sort((a, b) => b.updatedAt - a.updatedAt);
    subagents.sort((a, b) => b.updatedAt - a.updatedAt);
    const discovered = [...roots.slice(0, limit), ...subagents.slice(0, limit)];
    if (probeSnapshot) {
      applyProcessProbe(discovered, probeSnapshot);
    }
    return discovered;
  }

  /**
   * 监听三个本地会话目录的实时文件变更（防抖 200ms 回调）。
   */
  startWatching(onChange: () => void): () => void {
    const watchers: fsSync.FSWatcher[] = [];
    let debounceTimer: NodeJS.Timeout | null = null;
    const trigger = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        onChange();
      }, 200);
      debounceTimer.unref();
    };

    const watchDirs = Array.from(
      new Set([
        this.roots.codexDir,
        this.roots.claudeDir,
        this.roots.agyDir,
        this.roots.opencodeDir,
        this.roots.opencodeHomeDir,
        this.roots.piDir,
      ]),
    );
    for (const dir of watchDirs) {
      try {
        if (!fsSync.existsSync(dir)) continue;
        const w = fsSync.watch(dir, { recursive: true }, (_ev, filename) => {
          const fname = filename ? String(filename) : '';
          if (
            !fname ||
            fname.endsWith('.jsonl') ||
            fname.endsWith('.json') ||
            fname.endsWith('opencode.db') ||
            fname.endsWith('opencode.db-wal')
          ) {
            trigger();
          }
        });
        w.on('error', () => undefined);
        watchers.push(w);
      } catch {
        // Fallback when platform does not support recursive fs.watch
      }
    }

    // 监听 AGY conversation_summaries.db(-wal) 变更，确保 /rename 等元数据更新实时同步到首页标题
    if (this.roots.agyHomeDir && fsSync.existsSync(this.roots.agyHomeDir)) {
      try {
        const w = fsSync.watch(this.roots.agyHomeDir, { recursive: false }, (_ev, filename) => {
          const fname = filename ? String(filename) : '';
          if (
            !fname ||
            fname === 'conversation_summaries.db' ||
            fname === 'conversation_summaries.db-wal' ||
            fname === 'history.jsonl'
          ) {
            this.agyMetaStore?.invalidateCache();
            trigger();
          }
        });
        w.on('error', () => undefined);
        watchers.push(w);
      } catch {
        // Ignore if directory watch unavailable
      }
    }

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      for (const w of watchers) {
        try {
          w.close();
        } catch {
          // Ignore already closed watcher
        }
      }
    };
  }

  async getSessionMeta(
    provider: ExternalSessionProvider,
    sessionId: string,
  ): Promise<DiscoveredSession | undefined> {
    const cached = this.cache.get(SessionWatcher.key(provider, sessionId));
    if (cached) return cached;
    await this.scanRecentSessions(32);
    return this.cache.get(SessionWatcher.key(provider, sessionId));
  }

  async findSessionByIdOrPrefix(
    provider: ExternalSessionProvider,
    query: string,
  ): Promise<DiscoveredSession | undefined> {
    const trimmed = query.trim().toLowerCase();
    if (trimmed.length < 4) return undefined;
    const matchInCache = (): DiscoveredSession | undefined => {
      let prefixHit: DiscoveredSession | undefined;
      for (const s of this.cache.values()) {
        if (s.provider !== provider || s.isSubagent) continue;
        const idLower = s.sessionId.toLowerCase();
        if (idLower === trimmed) return s;
        if (!prefixHit && idLower.startsWith(trimmed)) prefixHit = s;
      }
      return prefixHit;
    };
    const cached = matchInCache();
    if (cached) return cached;
    await this.scanRecentSessions(48);
    return matchInCache();
  }

  async findSessionMentionedInText(
    provider: ExternalSessionProvider,
    text: string,
    opts?: { excludeSessionId?: string; cwd?: string },
  ): Promise<DiscoveredSession | undefined> {
    const normalizedText = text.replace(/\s+/g, ' ').trim().toLowerCase();
    if (normalizedText.length < 6) return undefined;

    if (this.cache.size === 0) {
      await this.scanRecentSessions(48);
    }

    const candidates = Array.from(this.cache.values())
      .filter((s) => s.provider === provider && !s.isSubagent && s.sessionId !== opts?.excludeSessionId)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    // 1. Highest confidence: explicit sessionId (or UUID / ses_*) echoed in PTY output
    // Guard: if >= 2 distinct sessions appear in the same chunk, it is likely an interactive picker list — do not switch yet.
    const idTokens = normalizedText.match(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|ses_[a-z0-9_-]{8,}/g,
    );
    if (idTokens) {
      const uniqueHits = new Map<string, DiscoveredSession>();
      for (const token of idTokens) {
        const hit = candidates.find((s) => s.sessionId.toLowerCase() === token);
        if (hit) uniqueHits.set(hit.sessionId, hit);
      }
      if (uniqueHits.size === 1) {
        return Array.from(uniqueHits.values())[0];
      }
      if (uniqueHits.size >= 2) {
        return undefined;
      }
    }

    // 2. Fallback: exact non-generic session title (len >= 8) printed on resume banner/reprint
    // Again require a single unique hit so multi-row picker menus never trigger premature switches.
    const normalizedTargetCwd = normalizeCwd(opts?.cwd);
    const homeDir = normalizeCwd(os.homedir());
    const titleHits: DiscoveredSession[] = [];
    for (const s of candidates) {
      const title = s.title?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
      if (title.length < 8 || title.endsWith('会话')) continue;
      if (normalizedTargetCwd && s.cwd) {
        const sameCwd =
          s.cwd === normalizedTargetCwd ||
          isDirAncestor(normalizedTargetCwd, s.cwd, homeDir) ||
          isDirAncestor(s.cwd, normalizedTargetCwd, homeDir);
        if (!sameCwd) continue;
      }
      if (normalizedText.includes(title)) {
        titleHits.push(s);
        if (titleHits.length >= 2) return undefined;
      }
    }
    return titleHits.length === 1 ? titleHits[0] : undefined;
  }

  isOpenCodeSqliteAvailable(): boolean {
    return this.opencodeSqliteStore.isAvailable();
  }

  getOpenCodeDbPath(): string {
    return this.opencodeSqliteStore.databasePath;
  }

  listOpenCodeSqliteSessions(limit = 32) {
    return this.opencodeSqliteStore.listRecentSessions(limit);
  }

  readOpenCodeSqliteCards(sessionId: string, limit = 100): ExternalSessionCardsPayload | null {
    return this.opencodeSqliteStore.readSessionCards(sessionId, limit);
  }

  async readSessionCards(
    provider: ExternalSessionProvider,
    sessionId: string,
    limit = 40,
  ): Promise<ExternalSessionCardsPayload | null> {
    if (provider === 'opencode' && this.opencodeSqliteStore.isAvailable()) {
      const dbPayload = this.opencodeSqliteStore.readSessionCards(sessionId, limit);
      if (dbPayload) return dbPayload;
    }

    const meta = await this.getSessionMeta(provider, sessionId);
    if (!meta) return null;
    try {
      const [stat, agyMetaMap] = await Promise.all([
        fs.stat(meta.filePath),
        provider === 'agy' && this.agyMetaStore
          ? this.agyMetaStore.loadMap()
          : Promise.resolve(undefined),
      ]);
      const state = await this.readOrUpdateFileState(
        provider,
        meta.filePath,
        stat.mtimeMs,
        stat.size,
        limit,
        agyMetaMap,
      );
      const snapshotInfo: DiscoveredSession = { ...state.info };
      this.cache.set(SessionWatcher.key(snapshotInfo.provider, snapshotInfo.sessionId), snapshotInfo);
      return {
        sessionId: snapshotInfo.sessionId,
        provider: snapshotInfo.provider,
        title: snapshotInfo.title,
        cwd: snapshotInfo.cwd,
        cards: state.cards.slice(-limit),
      };
    } catch {
      return null;
    }
  }

  private getRootForProvider(provider: ExternalSessionProvider): string {
    switch (provider) {
      case 'codex':
        return this.roots.codexDir;
      case 'claude':
        return this.roots.claudeDir;
      case 'agy':
        return this.roots.agyDir;
      case 'opencode':
        return this.roots.opencodeDir;
      case 'pi':
        return this.roots.piDir;
    }
  }

  async findCandidateFilesSince(
    provider: ExternalSessionProvider,
    sinceMs: number,
  ): Promise<string[]> {
    const strategy = getProviderStrategy(provider);
    const root = this.getRootForProvider(provider);
    const files = await collectJsonlFiles(root, Math.max(strategy.scanDepth, 4));
    return files
      .filter((f) => strategy.matchesSessionFile(f.filePath))
      .filter((f) => f.mtimeMs >= sinceMs - 2000)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .map((f) => f.filePath);
  }

  async findNewestFileSince(
    provider: ExternalSessionProvider,
    sinceMs: number,
  ): Promise<string | undefined> {
    const candidates = await this.findCandidateFilesSince(provider, sinceMs);
    return candidates[0];
  }

  async findActiveSwitchCandidate(
    provider: ExternalSessionProvider,
    opts: { currentFilePath?: string; sinceMs: number; cwd?: string },
  ): Promise<DiscoveredSession | null> {
    const strategy = getProviderStrategy(provider);
    const root = this.getRootForProvider(provider);
    const files = await collectJsonlFiles(root, Math.max(strategy.scanDepth, 4));
    const fresh = files
      .filter((f) => f.filePath !== opts.currentFilePath && strategy.matchesSessionFile(f.filePath))
      .filter((f) => f.mtimeMs >= opts.sinceMs - 1000)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 8);
    if (fresh.length === 0) return null;

    const agyMetaMap =
      provider === 'agy' && this.agyMetaStore ? await this.agyMetaStore.loadMap() : undefined;
    const normalizedTargetCwd = normalizeCwd(opts.cwd);
    const homeDir = normalizeCwd(os.homedir());

    for (const item of fresh) {
      try {
        const state = await this.readOrUpdateFileState(
          provider,
          item.filePath,
          item.mtimeMs,
          item.size,
          30,
          agyMetaMap,
        );
        if (state.info.isSubagent) continue;
        if (normalizedTargetCwd && state.info.cwd) {
          const sameCwd =
            state.info.cwd === normalizedTargetCwd ||
            isDirAncestor(normalizedTargetCwd, state.info.cwd, homeDir) ||
            isDirAncestor(state.info.cwd, normalizedTargetCwd, homeDir);
          if (!sameCwd) continue;
        }
        return { ...state.info };
      } catch {
        // Ignore transient partial file
      }
    }
    return null;
  }
}
