import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import type { AgentState } from '@pocket-agent/shared';
import { ApprovalModal } from '../components/ApprovalModal.js';
import { ConsoleComposer } from '../components/ConsoleComposer.js';
import { ConsoleHeader } from '../components/ConsoleHeader.js';
import { ExternalSessionView } from '../components/ExternalSessionView.js';
import { LaunchSheet } from '../components/LaunchSheet.js';
import { MessageList } from '../components/MessageList.js';
import { QuickPhraseModal } from '../components/QuickPhraseModal.js';
import { AgentBrandIcon, WorkspaceFolderIcon } from '../components/icons/index.js';
import {
  folderBaseName,
  getAgentToolId,
  isAgentRunning,
  isExternalMirroredByManaged,
  isExternalSessionActive,
  providerDisplayName,
} from '../components/session-utils.js';
import { SwitcherSheet } from '../components/SwitcherSheet.js';
import { useConsoleStore } from '../stores/console-store.js';
import {
  DEFAULT_QUICK_PHRASES,
  FALLBACK_SLASH_COMMANDS,
  loadQuickPhrases,
  saveQuickPhrases,
  type QuickPhrase,
} from '../stores/quick-phrases-store.js';

const TerminalView = lazy(() =>
  import('../components/TerminalView.js').then((m) => ({ default: m.TerminalView })),
);

interface ConsolePageProps {
  onBackToInbox: () => void;
  onOpenSettings: () => void;
}

function getDefaultViewMode(agent: AgentState | undefined): 'stream' | 'terminal' {
  if (agent?.status === 'error') return 'terminal';
  return 'stream';
}

export function ConsolePage({ onBackToInbox, onOpenSettings }: ConsolePageProps) {
  const {
    connectionStatus,
    connectionError,
    agents,
    tools,
    selectedAgentId,
    draftSession,
    cardsByAgent,
    rawOutputByAgent,
    syncNoticeByAgent,
    externalSessions,
    observedSession,
    selectAgent,
    controlAgent,
    sendInput,
    sendRaw,
    sendSignal,
    resizeTerminal,
    dismissSyncNotice,
    subscribeTerminal,
    connectSocket,
    observeSession,
    clearObservedSession,
    resumeSession,
    openDraftSession,
    clearDraftSession,
    bootstrapDraftSession,
    spawnBlankPendingTerminal,
    cancelPendingDraft,
    recheckInstalledAgents,
  } = useConsoleStore();

  const [viewModeByAgent, setViewModeByAgent] = useState<Record<string, 'stream' | 'terminal'>>({});
  const [draftViewMode, setDraftViewMode] = useState<'stream' | 'terminal'>('stream');
  const [terminalMounted, setTerminalMounted] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [launchToolId, setLaunchToolId] = useState<string | null>(null);
  const [modalCommand, setModalCommand] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [managedTitleExpanded, setManagedTitleExpanded] = useState(false);
  const [quickPhrases, setQuickPhrases] = useState<QuickPhrase[]>(() => loadQuickPhrases());
  const [phraseEditorOpen, setPhraseEditorOpen] = useState(false);
  const [interruptedSeqByAgent, setInterruptedSeqByAgent] = useState<Record<string, number>>({});
  const [awaitingReplyByAgent, setAwaitingReplyByAgent] = useState<Record<string, boolean>>({});
  const restoredErrorKeyRef = useRef<string>('');

  const isDraftMode = Boolean(!observedSession && draftSession);
  const activeAgent = isDraftMode
    ? undefined
    : (agents.find((a) => a.id === selectedAgentId) ?? agents[0]);
  const activeId = isDraftMode ? (draftSession?.pendingInstanceId ?? '') : (activeAgent?.id ?? '');
  const activeToolId = isDraftMode
    ? (draftSession?.toolId ?? '')
    : (activeAgent ? getAgentToolId(activeAgent) : '');
  const viewMode = isDraftMode
    ? draftViewMode
    : activeId
      ? (viewModeByAgent[activeId] ?? getDefaultViewMode(activeAgent))
      : 'stream';

  const allRunning = agents.filter((a) => isAgentRunning(a));
  const runningCount = allRunning.filter((a) => a.id !== activeId).length;
  const recentExtCount = externalSessions.filter(
    (s) =>
      !s.isSubagent &&
      isExternalSessionActive(s) &&
      !isExternalMirroredByManaged(s, allRunning),
  ).length;
  const otherActiveCount = runningCount + recentExtCount;

  // Reset draft tab when opening a brand new draft
  useEffect(() => {
    if (draftSession?.draftId) {
      setDraftViewMode('stream');
    }
  }, [draftSession?.draftId]);

  // Restore user prompt ONCE into composer if pending bootstrap rolls back with error
  useEffect(() => {
    if (
      draftSession?.errorMessage &&
      !draftSession.pendingRequestId &&
      draftSession.pendingPrompt
    ) {
      const errorKey = `${draftSession.draftId}:${draftSession.errorMessage}:${draftSession.pendingPrompt}`;
      if (restoredErrorKeyRef.current !== errorKey) {
        restoredErrorKeyRef.current = errorKey;
        setInputText((prev) => (prev.trim() ? prev : draftSession.pendingPrompt!));
      }
    }
  }, [
    draftSession?.draftId,
    draftSession?.errorMessage,
    draftSession?.pendingPrompt,
    draftSession?.pendingRequestId,
  ]);

  useEffect(() => {
    if (viewMode === 'terminal' && !terminalMounted) {
      setTerminalMounted(true);
    }
  }, [viewMode, terminalMounted]);

  const setActiveViewMode = (mode: 'stream' | 'terminal', targetId = activeId) => {
    if (mode === 'terminal') {
      setTerminalMounted(true);
    }
    if (isDraftMode) {
      setDraftViewMode(mode);
      return;
    }
    if (!targetId) return;
    setViewModeByAgent((prev) => ({ ...prev, [targetId]: mode }));
  };

  const handleSelectAgent = (id: string) => {
    clearObservedSession();
    selectAgent(id);
    const target = agents.find((a) => a.id === id);
    const preferred = getDefaultViewMode(target);
    if (preferred === 'terminal') {
      setTerminalMounted(true);
    }
  };

  const handleResumeSession = (
    provider: Parameters<typeof resumeSession>[0],
    sessionId: string,
  ) => {
    void resumeSession(provider, sessionId).then((ack) => {
      if (ack.ok && ack.instanceId) {
        setViewModeByAgent((prev) => ({ ...prev, [ack.instanceId!]: 'stream' }));
      }
    });
  };

  const activeCards = cardsByAgent[activeId] ?? [];
  const lastActiveCard = activeCards[activeCards.length - 1];

  useEffect(() => {
    if (!activeId) return;
    if (
      activeAgent?.status !== 'running' ||
      (lastActiveCard &&
        !lastActiveCard.isHistory &&
        (lastActiveCard.card.kind === 'summary' ||
          lastActiveCard.card.kind === 'approval' ||
          lastActiveCard.card.kind === 'error'))
    ) {
      setAwaitingReplyByAgent((prev) => (prev[activeId] ? { ...prev, [activeId]: false } : prev));
    }
  }, [activeId, activeAgent?.status, lastActiveCard]);

  const isDraftPendingPrompt = Boolean(
    isDraftMode && draftSession?.pendingRequestId && !draftSession.isBlankTerminal,
  );

  const isGenerating = isDraftPendingPrompt
    ? true
    : Boolean(
        activeId &&
          activeAgent?.status === 'running' &&
          (awaitingReplyByAgent[activeId] ||
            (lastActiveCard?.card.kind === 'user' &&
              !lastActiveCard.isHistory &&
              interruptedSeqByAgent[activeId] !== lastActiveCard.seq)),
      );

  const draftToolMeta = isDraftMode
    ? tools.find((t) => t.id === draftSession?.toolId)
    : undefined;
  const activeSlashCommands = isDraftMode
    ? (draftToolMeta?.slashCommands ??
      (activeToolId ? (FALLBACK_SLASH_COMMANDS[activeToolId] ?? []) : []))
    : (activeAgent?.slashCommands ??
      (activeToolId ? (FALLBACK_SLASH_COMMANDS[activeToolId] ?? []) : []));

  const updatePhrases = (next: QuickPhrase[]) => {
    setQuickPhrases(next);
    saveQuickPhrases(next);
  };

  const handleDirectSend = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (isDraftMode) {
      if (isDraftPendingPrompt) return;
      void bootstrapDraftSession(trimmed).then((ack) => {
        if (!ack.ok) {
          setInputText(trimmed);
        }
      });
      return;
    }
    if (!activeId) return;
    const isLocalSlash = (() => {
      if (!trimmed.startsWith('/')) return false;
      const parts = trimmed.split(/\s+/);
      const cmdName = (parts[0] ?? '').toLowerCase();
      const match = activeSlashCommands.find((c) => c.command.toLowerCase() === cmdName);
      if (!match) return false;
      if (cmdName === '/model' && parts.length >= 3) return false;
      return Boolean(match.localOnly || match.interactive);
    })();
    if (!isLocalSlash) {
      setAwaitingReplyByAgent((prev) => ({ ...prev, [activeId]: true }));
    }
    sendInput(activeId, trimmed);
  };

  const handleStopGenerating = () => {
    if (isDraftMode) {
      const prevPrompt = draftSession?.pendingPrompt ?? '';
      cancelPendingDraft();
      if (prevPrompt) setInputText(prevPrompt);
      return;
    }
    if (!activeId) return;
    sendRaw(activeId, '\x1b');
    setAwaitingReplyByAgent((prev) => ({ ...prev, [activeId]: false }));
    if (lastActiveCard) {
      setInterruptedSeqByAgent((prev) => ({ ...prev, [activeId]: lastActiveCard.seq }));
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    if (!isDraftMode && !activeId) return;
    handleDirectSend(inputText);
    setInputText('');
  };

  const observedMeta = observedSession
    ? externalSessions.find(
        (s) => s.provider === observedSession.provider && s.sessionId === observedSession.sessionId,
      )
    : undefined;
  const observedStatus: 'active' | 'history' | undefined = observedSession
    ? observedMeta && isExternalSessionActive(observedMeta)
      ? 'active'
      : 'history'
    : undefined;

  const firstUserCard = activeCards.find((c) => c.card.kind === 'user');
  const managedSessionTitle =
    activeAgent?.sessionTitle?.trim() ||
    firstUserCard?.card.body?.replace(/\s+/g, ' ').trim() ||
    activeAgent?.lastSnippet ||
    (activeAgent ? `${activeAgent.name} · 手机托管会话` : '');

  return (
    <section data-testid="console-page" className="flex-1 flex flex-col overflow-hidden relative">
      <ConsoleHeader
        activeAgent={activeAgent}
        activeLabel={
          observedSession
            ? providerDisplayName(observedSession.provider)
            : isDraftMode
              ? draftSession?.toolName
              : undefined
        }
        activeCwd={observedSession?.cwd ?? (isDraftMode ? draftSession?.cwd : undefined)}
        activeBrandId={observedSession?.provider ?? (isDraftMode ? draftSession?.toolId : undefined)}
        observedStatus={observedStatus}
        draftBadgeLabel={
          isDraftMode
            ? draftSession?.pendingRequestId
              ? draftSession.isBlankTerminal
                ? '终端已就绪'
                : '正在响应...'
              : '新对话'
            : undefined
        }
        draftPending={Boolean(isDraftMode && draftSession?.pendingRequestId)}
        otherActiveCount={otherActiveCount}
        connectionStatus={connectionStatus}
        connectionError={connectionError}
        onBackToInbox={() => {
          clearObservedSession();
          clearDraftSession();
          onBackToInbox();
        }}
        onOpenSwitcher={() => setSwitcherOpen(true)}
        onOpenSettings={onOpenSettings}
      />

      {connectionStatus === 'auth_error' && (
        <div
          data-testid="auth-error-banner"
          className="mx-4 mt-2.5 rounded-xl border border-rose-500/40 bg-rose-500/12 px-3 py-2 flex items-center justify-between gap-2 text-xs text-rose-300"
        >
          <span>设备鉴权失败，请检查设置或重新配对</span>
          <button
            type="button"
            onClick={connectSocket}
            className="rounded-md bg-rose-500/20 px-2 py-1 font-semibold text-rose-200 cursor-pointer shrink-0"
          >
            重试
          </button>
        </div>
      )}

      {connectionStatus === 'disconnected' && (
        <div
          data-testid="console-disconnected-banner"
          className="mx-4 mt-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-200"
        >
          <span>已主动断开连接（本地密钥已保留）</span>
          <button
            type="button"
            data-testid="console-reconnect-btn"
            onClick={connectSocket}
            className="rounded-md bg-[#38bdf8] px-2.5 py-1 font-bold text-[#06131f] cursor-pointer shrink-0"
          >
            重新连接
          </button>
        </div>
      )}

      {observedSession ? (
        <ExternalSessionView
          session={observedSession}
          onBack={() => {
            clearObservedSession();
            onBackToInbox();
          }}
          onResume={() => handleResumeSession(observedSession.provider, observedSession.sessionId)}
        />
      ) : (
        <>
          {activeAgent && (
            <div
              data-testid="managed-session-title-bar"
              onClick={() => setManagedTitleExpanded((v) => !v)}
              title="点击展开/收起完整会话标题"
              className="mx-4 mt-2 rounded-xl border border-sky-400/25 bg-gradient-to-br from-sky-400/8 to-[#121722]/95 px-3 py-2 flex flex-col gap-1 shrink-0 cursor-pointer hover:border-sky-400/50 transition"
            >
              <div
                className={`text-[13px] font-semibold leading-[1.45] text-[#f1f5f9] break-words ${
                  managedTitleExpanded ? '' : 'line-clamp-2'
                }`}
              >
                {managedSessionTitle}
              </div>
              <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-[#94a3b8]">
                <span className="rounded-full bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#38bdf8] whitespace-nowrap">
                  {isAgentRunning(activeAgent) ? '手机托管中' : '未启动'}
                </span>
                {activeAgent.cwd && (
                  <span
                    className="inline-flex items-center gap-1 font-mono-code text-[10px] text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5 max-w-[180px] truncate"
                    title={activeAgent.cwd}
                  >
                    <WorkspaceFolderIcon size={12} />
                    <span className="truncate">{folderBaseName(activeAgent.cwd)}</span>
                  </span>
                )}
                {managedSessionTitle.length > 22 && (
                  <span className="text-[10px] text-[#64748b] whitespace-nowrap">
                    · {managedTitleExpanded ? '收起' : '展开全称'}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 mx-4 mt-2 shrink-0">
            <div className="flex-1 grid grid-cols-2 rounded-[10px] border border-[#1f293d] bg-[#121722] p-[3px]">
              <button
                type="button"
                data-testid="tab-stream"
                onClick={() => setActiveViewMode('stream')}
                className={`rounded-[7px] py-1.5 px-2.5 text-xs font-semibold transition cursor-pointer ${
                  viewMode === 'stream'
                    ? 'bg-[#182030] text-[#f1f5f9]'
                    : 'text-[#94a3b8] hover:text-[#f1f5f9]'
                }`}
              >
                状态卡片流
              </button>
              <button
                type="button"
                data-testid="tab-terminal"
                onClick={() => setActiveViewMode('terminal')}
                className={`rounded-[7px] py-1.5 px-2.5 text-xs font-semibold transition cursor-pointer ${
                  viewMode === 'terminal'
                    ? 'bg-[#182030] text-[#f1f5f9]'
                    : 'text-[#94a3b8] hover:text-[#f1f5f9]'
                }`}
              >
                原始终端 (xterm)
              </button>
            </div>
            {!isDraftMode && activeAgent && isAgentRunning(activeAgent) && (
              <button
                type="button"
                data-testid="console-stop-agent-btn"
                onClick={() => {
                  const isDynamic = activeAgent.phase === 'active';
                  controlAgent(activeAgent.id, 'stop');
                  if (isDynamic) {
                    onBackToInbox();
                  }
                }}
                className="rounded-[10px] border border-rose-500/40 bg-rose-500/12 px-2.5 py-2 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 shrink-0 cursor-pointer"
              >
                ■ 结束托管
              </button>
            )}
            {isDraftMode && draftSession?.isBlankTerminal && draftSession.pendingInstanceId && (
              <button
                type="button"
                data-testid="draft-close-terminal-btn"
                onClick={cancelPendingDraft}
                className="rounded-[10px] border border-[#2d3b55] bg-[#121722] px-2.5 py-2 text-[11px] font-semibold text-[#cbd5e1] hover:border-rose-500/40 hover:text-rose-300 shrink-0 cursor-pointer"
              >
                关闭终端
              </button>
            )}
          </div>

          {isDraftMode && draftSession ? (
            <>
              {viewMode === 'stream' && (
                <div
                  data-testid="draft-stream-view"
                  className="flex-1 min-h-0 overflow-y-auto px-4 py-4 flex flex-col"
                >
                  {draftSession.pendingRequestId && !draftSession.isBlankTerminal ? (
                    <div className="flex flex-col gap-3.5">
                      {draftSession.pendingPrompt && (
                        <div className="self-end max-w-[86%] rounded-[14px_14px_4px_14px] border border-sky-400/25 bg-[#1a2d47] px-3.5 py-2.5 text-sm leading-relaxed text-[#f1f5f9]">
                          {draftSession.pendingPrompt}
                        </div>
                      )}
                      <div
                        data-testid="draft-pending-card"
                        className="rounded-2xl border border-[#1f293d] bg-[#121722] p-3.5 flex flex-col gap-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#f1f5f9]">
                            <AgentBrandIcon agent={draftSession.toolId} size={14} />
                            <span>{draftSession.toolName}</span>
                          </span>
                          <button
                            type="button"
                            data-testid="draft-cancel-pending-btn"
                            onClick={handleStopGenerating}
                            className="rounded-md border border-[#2d3b55] bg-[#0b0e14] px-2 py-0.5 text-[10.5px] font-semibold text-[#94a3b8] hover:text-[#f1f5f9] cursor-pointer"
                          >
                            取消
                          </button>
                        </div>
                        <div className="flex items-center gap-2 text-[13px] text-[#cbd5e1]">
                          <span className="w-2 h-2 rounded-full bg-[#38bdf8] animate-pulse shrink-0" />
                          <span>{draftSession.toolName} 正在响应...</span>
                        </div>
                      </div>
                    </div>
                  ) : draftSession.isBlankTerminal && draftSession.pendingInstanceId ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-6 gap-3">
                      <span className="w-12 h-12 rounded-2xl border border-sky-400/25 bg-sky-400/10 grid place-items-center">
                        <AgentBrandIcon agent={draftSession.toolId} size={24} />
                      </span>
                      <div className="flex flex-col gap-1">
                        <div className="text-[15px] font-bold text-[#f1f5f9]">终端已就绪</div>
                        <p className="text-[12.5px] leading-relaxed text-[#94a3b8] max-w-[280px]">
                          可以直接发送消息开始对话，或切换到「原始终端」直接交互
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveViewMode('terminal')}
                        className="rounded-xl border border-sky-400/35 bg-sky-400/12 px-4 py-2 text-xs font-semibold text-[#38bdf8] hover:bg-sky-400/20 cursor-pointer transition"
                      >
                        切换到原始终端
                      </button>
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-6 gap-3.5">
                      <span className="w-12 h-12 rounded-2xl border border-[#233049] bg-gradient-to-b from-[#141b29] to-[#0f1522] grid place-items-center shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
                        <AgentBrandIcon agent={draftSession.toolId} size={24} />
                      </span>
                      <div className="flex flex-col gap-1.5">
                        <div className="text-[16px] font-bold text-[#f1f5f9]">新对话</div>
                        <p className="text-[12.5px] leading-relaxed text-[#94a3b8] max-w-[290px]">
                          发一条消息，开始在{' '}
                          <span className="font-mono-code text-[#cbd5e1]">
                            {folderBaseName(draftSession.cwd) || draftSession.cwd || '当前目录'}
                          </span>{' '}
                          中的新对话
                        </p>
                      </div>
                      {draftSession.errorMessage && (
                        <div
                          data-testid="draft-error-banner"
                          className="w-full max-w-[340px] rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-left text-xs text-rose-300 leading-relaxed"
                        >
                          {draftSession.errorMessage}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {viewMode === 'terminal' && !draftSession.pendingInstanceId && (
                <div
                  data-testid="draft-terminal-empty"
                  className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-6 gap-3.5"
                >
                  <span className="w-12 h-12 rounded-2xl border border-[#233049] bg-[#121722] grid place-items-center text-[#94a3b8]">
                    <AgentBrandIcon agent={draftSession.toolId} size={22} />
                  </span>
                  <div className="flex flex-col gap-1">
                    <div className="text-[15px] font-bold text-[#f1f5f9]">终端尚未打开</div>
                    <p className="text-[12.5px] leading-relaxed text-[#94a3b8] max-w-[260px]">
                      打开后即可在原始终端中直接与 {draftSession.toolName} 交互
                    </p>
                  </div>
                  {draftSession.errorMessage && (
                    <div className="w-full max-w-[320px] rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                      {draftSession.errorMessage}
                    </div>
                  )}
                  <button
                    type="button"
                    data-testid="draft-open-terminal-btn"
                    onClick={() => void spawnBlankPendingTerminal()}
                    className="rounded-xl bg-[#38bdf8] px-4 py-2.5 text-xs font-bold text-[#06131f] hover:bg-sky-300 cursor-pointer transition"
                  >
                    打开交互终端
                  </button>
                </div>
              )}

              {draftSession.pendingInstanceId && (terminalMounted || viewMode === 'terminal') && (
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center text-xs text-[#94a3b8]">
                      正在加载终端...
                    </div>
                  }
                >
                  <TerminalView
                    agentId={draftSession.pendingInstanceId}
                    initialOutput={rawOutputByAgent[draftSession.pendingInstanceId] ?? ''}
                    subscribeTerminal={subscribeTerminal}
                    onSendRaw={(data) =>
                      draftSession.pendingInstanceId && sendRaw(draftSession.pendingInstanceId, data)
                    }
                    onResize={(cols, rows) =>
                      draftSession.pendingInstanceId &&
                      resizeTerminal(draftSession.pendingInstanceId, cols, rows)
                    }
                    visible={viewMode === 'terminal'}
                  />
                </Suspense>
              )}
            </>
          ) : (
            <>
              {viewMode === 'stream' && (
                <MessageList
                  agent={activeAgent}
                  cards={cardsByAgent[activeId] ?? []}
                  syncNotice={syncNoticeByAgent[activeId] ?? null}
                  onDismissSyncNotice={() => activeId && dismissSyncNotice(activeId)}
                  onStartAgent={() => activeId && controlAgent(activeId, 'start')}
                  onRejectApproval={() => activeId && sendInput(activeId, 'n')}
                  onRequestApproveModal={(cmd) => setModalCommand(cmd)}
                />
              )}

              {activeId && (terminalMounted || viewMode === 'terminal') && (
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center text-xs text-[#94a3b8]">
                      正在加载终端...
                    </div>
                  }
                >
                  <TerminalView
                    agentId={activeId}
                    initialOutput={rawOutputByAgent[activeId] ?? ''}
                    subscribeTerminal={subscribeTerminal}
                    onSendRaw={(data) => sendRaw(activeId, data)}
                    onResize={(cols, rows) => resizeTerminal(activeId, cols, rows)}
                    visible={viewMode === 'terminal'}
                  />
                </Suspense>
              )}
            </>
          )}

          <ConsoleComposer
            viewMode={viewMode}
            agentName={isDraftMode ? (draftSession?.toolName ?? 'Agent') : (activeAgent?.name ?? 'Agent')}
            inputText={inputText}
            isGenerating={isGenerating}
            slashCommands={activeSlashCommands}
            quickPhrases={quickPhrases}
            onChangeInput={setInputText}
            onSubmit={handleSubmit}
            onDirectSend={handleDirectSend}
            onStopGenerating={handleStopGenerating}
            onSendSigint={() => activeId && sendSignal(activeId, 'SIGINT')}
            onSendRaw={(data) => activeId && sendRaw(activeId, data)}
            onOpenPhraseEditor={() => setPhraseEditorOpen(true)}
          />
        </>
      )}

      <SwitcherSheet
        open={switcherOpen}
        tools={tools}
        agents={agents}
        selectedAgentId={activeId}
        externalSessions={externalSessions}
        onClose={() => setSwitcherOpen(false)}
        onSelectAgent={handleSelectAgent}
        onObserveSession={(provider, sessionId) => {
          clearDraftSession();
          observeSession(provider, sessionId);
        }}
        onResumeSession={handleResumeSession}
        onOpenLaunch={(id) => setLaunchToolId(id)}
        onBackToInbox={() => {
          clearObservedSession();
          clearDraftSession();
          onBackToInbox();
        }}
      />

      <LaunchSheet
        open={launchToolId !== null}
        initialToolId={launchToolId ?? undefined}
        tools={tools}
        agents={agents}
        externalSessions={externalSessions}
        onClose={() => setLaunchToolId(null)}
        onStartDraft={(toolId, cwd, initialPrompt) => {
          clearObservedSession();
          openDraftSession(toolId, cwd);
          if (initialPrompt?.trim()) {
            void bootstrapDraftSession(initialPrompt.trim());
          }
        }}
        onOpenAgent={(agentId) => {
          clearObservedSession();
          handleSelectAgent(agentId);
        }}
        onRecheckInstalled={recheckInstalledAgents}
      />

      <QuickPhraseModal
        open={phraseEditorOpen}
        phrases={quickPhrases}
        onClose={() => setPhraseEditorOpen(false)}
        onAdd={(item) =>
          updatePhrases([...quickPhrases, { ...item, id: `phrase_${Date.now()}` }])
        }
        onToggleMode={(id) =>
          updatePhrases(
            quickPhrases.map((p) =>
              p.id === id ? { ...p, mode: p.mode === 'send' ? 'fill' : 'send' } : p,
            ),
          )
        }
        onDelete={(id) => updatePhrases(quickPhrases.filter((p) => p.id !== id))}
        onResetDefaults={() => updatePhrases(DEFAULT_QUICK_PHRASES.map((p) => ({ ...p })))}
      />

      <ApprovalModal
        open={modalCommand !== null}
        agentName={activeAgent?.name ?? 'Agent'}
        commandPreview={modalCommand ?? ''}
        onCancel={() => setModalCommand(null)}
        onConfirm={() => {
          if (activeId) sendInput(activeId, 'y');
          setModalCommand(null);
        }}
      />
    </section>
  );
}
