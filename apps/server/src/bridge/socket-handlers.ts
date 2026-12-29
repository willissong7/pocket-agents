import type { Server, Socket } from 'socket.io';
import {
  SOCKET_EVENTS,
  agentControlSchema,
  agentInputSchema,
  agentRawSchema,
  agentResizeSchema,
  agentSignalSchema,
  fileProbeRequestSchema,
  fileReadRequestSchema,
  sessionBootstrapSchema,
  sessionCancelPendingSchema,
  sessionRefSchema,
  syncPullSchema,
  type AgentSnapshotPayload,
  type ExternalSessionCardsPayload,
  type ExternalSessionProvider,
  type FileProbeAck,
  type FileReadAck,
  type FileSessionContext,
  type SessionBootstrapAck,
  type SessionResumeAck,
} from '@pocket-agent/shared';
import type { FileViewerService } from '../files/file-service.js';
import type { AgentManager } from './agent-manager.js';
import { ProcessProbe } from './process-probe.js';
import type { DiscoveredSession, SessionWatcher } from './session-watcher.js';

function countMatchedAliveByProvider(
  sessions: DiscoveredSession[],
): Record<ExternalSessionProvider, number> {
  const counts: Record<ExternalSessionProvider, number> = {
    codex: 0,
    claude: 0,
    agy: 0,
    opencode: 0,
    pi: 0,
  };
  for (const s of sessions) {
    if (!s.isSubagent && s.processAlive) {
      counts[s.provider] += 1;
    }
  }
  return counts;
}

function buildSessionsFingerprint(sessions: DiscoveredSession[]): string {
  return sessions
    .map(
      (s) =>
        `${s.provider}:${s.sessionId}:${s.updatedAt}:${s.processAlive ? 1 : 0}:${s.isSubagent ? 1 : 0}:${s.cwd}:${s.title}:${s.lastSnippet ?? ''}`,
    )
    .join('|');
}

function buildCardsFingerprint(payload: ExternalSessionCardsPayload): string {
  const len = payload.cards.length;
  const first = len > 0 ? payload.cards[0] : undefined;
  const last = len > 0 ? payload.cards[len - 1] : undefined;
  return [
    len,
    first?.id ?? '',
    last?.id ?? '',
    last?.timestamp ?? 0,
    last?.card.title ?? '',
    last?.card.body.length ?? 0,
    last?.card.steps?.length ?? 0,
    last?.card.body.slice(-80) ?? '',
  ].join('|');
}

export function registerSocketHandlers(
  io: Server,
  agentManager: AgentManager,
  sessionWatcher?: SessionWatcher,
  processProbe: ProcessProbe = new ProcessProbe(),
  fileViewerService?: FileViewerService,
): void {
  agentManager.attachServer(io);
  const observedBySocket = new Map<
    string,
    { provider: ExternalSessionProvider; sessionId: string; lastFingerprint: string }
  >();

  let lastSessions: DiscoveredSession[] | null = null;
  let lastFingerprint = '';
  let syncInFlight = false;
  let syncRerunRequested = false;

  const runSyncExternal = async () => {
    if (!sessionWatcher) return;
    if (syncInFlight) {
      syncRerunRequested = true;
      return;
    }
    syncInFlight = true;
    try {
      do {
        syncRerunRequested = false;
        if (io.sockets.sockets.size === 0) break;
        const probeSnap = await processProbe.snapshot({
          managedPids: agentManager.getManagedPids(),
        });
        const sessions = await sessionWatcher.scanRecentSessions(32, probeSnap);
        const alignedCounts = countMatchedAliveByProvider(sessions);
        const countsChanged = agentManager.updateExternalCounts(alignedCounts);
        const titlesChanged = agentManager.syncManagedSessionTitles(sessions);
        const installChanged = agentManager.refreshInstalledStatus();
        if (countsChanged || titlesChanged || installChanged) {
          io.emit(SOCKET_EVENTS.AGENT_SNAPSHOT, {
            agents: agentManager.getSnapshot(),
            tools: agentManager.getToolsSnapshot(),
          });
        }
        const fingerprint = buildSessionsFingerprint(sessions);
        if (lastSessions === null || fingerprint !== lastFingerprint) {
          lastSessions = sessions;
          lastFingerprint = fingerprint;
          io.emit(SOCKET_EVENTS.SESSIONS_LIST, { sessions });
        }
        for (const [socketId, obs] of observedBySocket.entries()) {
          const sock = io.sockets.sockets.get(socketId);
          if (!sock) {
            observedBySocket.delete(socketId);
            continue;
          }
          const payload = await sessionWatcher.readSessionCards(obs.provider, obs.sessionId, 50);
          if (payload) {
            const nextCardsFp = buildCardsFingerprint(payload);
            if (nextCardsFp !== obs.lastFingerprint) {
              obs.lastFingerprint = nextCardsFp;
              sock.emit(SOCKET_EVENTS.SESSION_CARDS, payload);
            }
          }
        }
      } while (syncRerunRequested);
    } finally {
      syncInFlight = false;
    }
  };

  let pollTimer: NodeJS.Timeout | null = null;
  let stopWatch: (() => void) | null = null;
  if (sessionWatcher) {
    stopWatch = sessionWatcher.startWatching(() => {
      void runSyncExternal();
    });
    pollTimer = setInterval(() => {
      void runSyncExternal();
    }, 3500);
    pollTimer.unref();
    io.engine?.on('close', () => {
      if (pollTimer) clearInterval(pollTimer);
      stopWatch?.();
    });
  }

  io.on('connection', (socket: Socket) => {
    agentManager.refreshInstalledStatus(true);
    const snapshot: AgentSnapshotPayload = {
      agents: agentManager.getSnapshot(),
      tools: agentManager.getToolsSnapshot(),
    };
    socket.emit(SOCKET_EVENTS.AGENT_SNAPSHOT, snapshot);

    if (sessionWatcher) {
      if (lastSessions !== null) {
        socket.emit(SOCKET_EVENTS.SESSIONS_LIST, { sessions: lastSessions });
      }
      void runSyncExternal();
    }

    socket.on(SOCKET_EVENTS.AGENT_PROBE_INSTALL, (ack?: unknown) => {
      agentManager.refreshInstalledStatus(true);
      const nextSnapshot: AgentSnapshotPayload = {
        agents: agentManager.getSnapshot(),
        tools: agentManager.getToolsSnapshot(),
      };
      io.emit(SOCKET_EVENTS.AGENT_SNAPSHOT, nextSnapshot);
      if (typeof ack === 'function') {
        (ack as (payload: AgentSnapshotPayload) => void)(nextSnapshot);
      }
    });

    socket.on(SOCKET_EVENTS.SESSION_BOOTSTRAP, (raw: unknown, ack?: unknown) => {
      const parsed = sessionBootstrapSchema.safeParse(raw);
      if (!parsed.success) {
        const res: SessionBootstrapAck = {
          ok: false,
          code: 'INVALID_PAYLOAD',
          error: '无效的启动参数',
        };
        if (typeof ack === 'function') (ack as (r: SessionBootstrapAck) => void)(res);
        return;
      }
      const res = agentManager.bootstrapSession(parsed.data);
      if (typeof ack === 'function') {
        (ack as (r: SessionBootstrapAck) => void)(res);
      }
    });

    socket.on(SOCKET_EVENTS.SESSION_CANCEL_PENDING, (raw: unknown) => {
      const parsed = sessionCancelPendingSchema.safeParse(raw);
      if (!parsed.success) return;
      agentManager.cancelPendingSession(parsed.data);
    });

    socket.on(SOCKET_EVENTS.AGENT_CONTROL, (raw: unknown) => {
      const parsed = agentControlSchema.safeParse(raw);
      if (!parsed.success) return;
      try {
        agentManager.control(parsed.data.agentId, parsed.data.action, {
          cwd: parsed.data.cwd,
          initialPrompt: parsed.data.initialPrompt,
        });
      } catch {
        // Ignore unknown agent id
      }
    });

    socket.on(SOCKET_EVENTS.AGENT_INPUT, (raw: unknown) => {
      const parsed = agentInputSchema.safeParse(raw);
      if (!parsed.success) return;
      try {
        agentManager.sendInput(parsed.data.agentId, parsed.data.text);
      } catch {
        agentManager.notifyInputRejected(parsed.data.agentId);
      }
    });

    socket.on(SOCKET_EVENTS.AGENT_RAW, (raw: unknown) => {
      const parsed = agentRawSchema.safeParse(raw);
      if (!parsed.success) return;
      try {
        agentManager.sendRaw(parsed.data.agentId, parsed.data.data);
      } catch {
        // Ignore if agent not running
      }
    });

    socket.on(SOCKET_EVENTS.AGENT_SIGNAL, (raw: unknown) => {
      const parsed = agentSignalSchema.safeParse(raw);
      if (!parsed.success) return;
      try {
        agentManager.sendSignal(parsed.data.agentId, parsed.data.signal);
      } catch {
        // Ignore if agent not running
      }
    });

    socket.on(SOCKET_EVENTS.AGENT_RESIZE, (raw: unknown) => {
      const parsed = agentResizeSchema.safeParse(raw);
      if (!parsed.success) return;
      agentManager.resize(parsed.data.agentId, parsed.data.cols, parsed.data.rows);
    });

    socket.on(SOCKET_EVENTS.SYNC_PULL, (raw: unknown) => {
      const parsed = syncPullSchema.safeParse(raw);
      if (!parsed.success) return;
      try {
        const batch = agentManager.pullSync(parsed.data.agentId, parsed.data.lastSeq);
        socket.emit(SOCKET_EVENTS.SYNC_BATCH, batch);
      } catch {
        // Ignore unknown agent id
      }
    });

    socket.on(SOCKET_EVENTS.SESSION_OBSERVE, (raw: unknown) => {
      if (!sessionWatcher) return;
      const parsed = sessionRefSchema.safeParse(raw);
      if (!parsed.success) return;
      void sessionWatcher
        .readSessionCards(parsed.data.provider, parsed.data.sessionId, 50)
        .then((payload) => {
          if (!payload) return;
          observedBySocket.set(socket.id, {
            provider: parsed.data.provider,
            sessionId: parsed.data.sessionId,
            lastFingerprint: buildCardsFingerprint(payload),
          });
          socket.emit(SOCKET_EVENTS.SESSION_CARDS, payload);
        });
    });

    socket.on(SOCKET_EVENTS.SESSION_RESUME, (raw: unknown, ack?: unknown) => {
      const parsed = sessionRefSchema.safeParse(raw);
      if (!parsed.success) {
        if (typeof ack === 'function') {
          (ack as (r: SessionResumeAck) => void)({
            ok: false,
            code: 'INVALID_PAYLOAD',
            error: '无效的会话引用',
          });
        }
        return;
      }
      observedBySocket.delete(socket.id);
      void agentManager
        .resumeExternalSessionWithResult(parsed.data.provider, parsed.data.sessionId)
        .then(({ ack: res }) => {
          if (typeof ack === 'function') {
            (ack as (r: SessionResumeAck) => void)(res);
          }
        })
        .catch(() => {
          if (typeof ack === 'function') {
            (ack as (r: SessionResumeAck) => void)({
              ok: false,
              code: 'INVALID_PAYLOAD',
              error: '接管会话失败',
            });
          }
        });
    });

    const resolveSessionCwd = async (ctx: FileSessionContext): Promise<string | undefined> => {
      if (ctx.kind === 'agent') {
        return agentManager.getAgent(ctx.agentId)?.cwd;
      }
      if (!sessionWatcher) return undefined;
      const meta = await sessionWatcher.getSessionMeta(ctx.provider, ctx.sessionId);
      if (meta?.cwd) return meta.cwd;
      const cardsPayload = await sessionWatcher.readSessionCards(ctx.provider, ctx.sessionId, 1);
      return cardsPayload?.cwd || undefined;
    };

    socket.on(SOCKET_EVENTS.FILE_PROBE, (raw: unknown, ack?: unknown) => {
      const reply = (res: FileProbeAck) => {
        if (typeof ack === 'function') (ack as (r: FileProbeAck) => void)(res);
      };
      if (!fileViewerService) {
        reply({ ok: false, results: [], error: '宿主机未启用文件阅读服务' });
        return;
      }
      const parsed = fileProbeRequestSchema.safeParse(raw);
      if (!parsed.success) {
        reply({ ok: false, results: [], error: '无效的探测请求参数' });
        return;
      }
      void resolveSessionCwd(parsed.data.sessionContext)
        .then((cwd) => fileViewerService.probeFiles(cwd, parsed.data.candidates))
        .then((results) => reply({ ok: true, results }))
        .catch(() => reply({ ok: false, results: [], error: '探测宿主机文件失败' }));
    });

    socket.on(SOCKET_EVENTS.FILE_READ, (raw: unknown, ack?: unknown) => {
      const reply = (res: FileReadAck) => {
        if (typeof ack === 'function') (ack as (r: FileReadAck) => void)(res);
      };
      if (!fileViewerService) {
        reply({ ok: false, status: 'read_error', reason: '宿主机未启用文件阅读服务' });
        return;
      }
      const parsed = fileReadRequestSchema.safeParse(raw);
      if (!parsed.success) {
        reply({ ok: false, status: 'invalid_path', reason: '无效的文件读取请求' });
        return;
      }
      void resolveSessionCwd(parsed.data.sessionContext)
        .then((cwd) => fileViewerService.readFile(cwd, parsed.data))
        .then((res) => reply(res))
        .catch(() => reply({ ok: false, status: 'read_error', reason: '读取宿主机文件失败' }));
    });

    socket.on('disconnect', () => {
      observedBySocket.delete(socket.id);
    });
  });
}
