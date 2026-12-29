import { useMemo, useRef, useState } from 'react';
import type { ExternalSessionProvider } from '@pocket-agent/shared';
import { GrainPourOverlay } from '../components/GrainPourOverlay.js';
import {
  AgentBrandIcon,
  PocketAgentLogo,
  WorkspaceFolderIcon,
} from '../components/icons/index.js';
import { InboxSessionFeed } from '../components/InboxSessionFeed.js';
import { LaunchSheet } from '../components/LaunchSheet.js';
import {
  getAgentToolId,
  isAgentRunning,
  isExternalMirroredByManaged,
  isExternalSessionActive,
} from '../components/session-utils.js';
import { useConsoleStore } from '../stores/console-store.js';

interface InboxPageProps {
  onOpenAgent: (agentId: string) => void;
  onStartDraft: (toolId: string, cwd: string, initialPrompt?: string) => void;
  onObserveSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onResumeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onOpenSettings: () => void;
  onBackToHosts?: () => void;
}

export function InboxPage({
  onOpenAgent,
  onStartDraft,
  onObserveSession,
  onResumeSession,
  onOpenSettings,
  onBackToHosts,
}: InboxPageProps) {
  const {
    hosts,
    activeHost,
    otherHostsPendingApprovalCount,
    connectionStatus,
    connectionError,
    agents,
    tools,
    externalSessions,
    inboxViewMode: viewMode,
    collapsedGroupsByMode,
    inboxShowSubagents: showSubagents,
    inboxQuery: query,
    setInboxViewMode: setViewMode,
    toggleInboxGroup,
    setAllInboxGroupsCollapsed,
    setInboxShowSubagents: setShowSubagents,
    setInboxQuery: setQuery,
    unreadSessions,
    markSessionRead,
    controlAgent,
    connectSocket,
    recheckInstalledAgents,
  } = useConsoleStore();

  const [launchTarget, setLaunchTarget] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);

  const handleOpenAgent = (agentId: string) => {
    markSessionRead(`managed:${agentId}`);
    onOpenAgent(agentId);
  };

  const handleObserveSession = (provider: ExternalSessionProvider, sessionId: string) => {
    markSessionRead(`ext:${provider}:${sessionId}`);
    onObserveSession(provider, sessionId);
  };

  const handleResumeSession = (provider: ExternalSessionProvider, sessionId: string) => {
    markSessionRead(`ext:${provider}:${sessionId}`);
    onResumeSession(provider, sessionId);
  };

  const handleJumpToClient = (agentId: string) => {
    setLaunchTarget(null);
    setViewMode('client');
    if (collapsedGroupsByMode.client[agentId]) {
      toggleInboxGroup('client', agentId);
    }
    window.requestAnimationFrame(() => {
      const target = sectionRef.current?.querySelector<HTMLElement>(
        `[data-client-group="${agentId}"]`,
      );
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const q = query.trim().toLowerCase();
  const matches = (parts: Array<string | undefined>) =>
    !q || parts.some((p) => (p ?? '').toLowerCase().includes(q));

  const attentionAgents = useMemo(
    () =>
      agents.filter(
        (a) =>
          a.status === 'waiting_approval' &&
          matches([a.name, a.sessionTitle, a.cwd, a.lastSnippet, a.pendingApproval?.commandPreview]),
      ),
    [agents, q],
  );

  const sortedLauncherTools = useMemo(() => {
    const installed: typeof tools = [];
    const missing: typeof tools = [];
    for (const t of tools) {
      if (t.installed === false) missing.push(t);
      else installed.push(t);
    }
    return [...installed, ...missing];
  }, [tools]);

  const readyLauncherCount = useMemo(
    () => tools.filter((t) => t.installed !== false).length,
    [tools],
  );

  const allRunningAgents = useMemo(() => agents.filter((a) => isAgentRunning(a)), [agents]);

  const runningAgents = useMemo(
    () =>
      allRunningAgents.filter(
        (a) =>
          a.status !== 'waiting_approval' &&
          matches([a.name, a.sessionTitle, a.cwd, a.lastSnippet]),
      ),
    [allRunningAgents, q],
  );

  const subagentCount = useMemo(
    () => externalSessions.filter((s) => s.isSubagent).length,
    [externalSessions],
  );

  const visibleExternals = useMemo(
    () =>
      (showSubagents ? externalSessions : externalSessions.filter((s) => !s.isSubagent)).filter(
        (s) => !isExternalMirroredByManaged(s, allRunningAgents),
      ),
    [allRunningAgents, externalSessions, showSubagents],
  );

  const recentExternals = useMemo(
    () =>
      visibleExternals.filter(
        (s) =>
          isExternalSessionActive(s) &&
          matches([s.provider, s.title, s.cwd, s.lastSnippet, s.subagentName]),
      ),
    [visibleExternals, q],
  );

  const historyExternals = useMemo(
    () =>
      visibleExternals.filter(
        (s) =>
          !isExternalSessionActive(s) &&
          matches([s.provider, s.title, s.cwd, s.lastSnippet, s.subagentName]),
      ),
    [visibleExternals, q],
  );

  const connLabel =
    connectionStatus === 'connected'
      ? '已连接'
      : connectionStatus === 'connecting'
        ? '正在鉴权握手...'
        : connectionStatus === 'disconnected'
          ? '已手动断开'
          : connectionStatus === 'auth_error'
            ? connectionError ?? '401 鉴权失败'
            : '正在重连...';

  return (
    <section
      ref={sectionRef}
      data-testid="inbox-page"
      className="flex-1 flex flex-col overflow-hidden relative"
    >
      <GrainPourOverlay containerRef={sectionRef} />
      <header className="px-4 py-2.5 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {onBackToHosts && (
            <button
              type="button"
              data-testid="inbox-back-hosts-btn"
              title="切换电脑"
              onClick={onBackToHosts}
              className="relative h-8 px-2 rounded-[10px] border border-[#1f293d] bg-[#121722] text-xs font-semibold text-[#cbd5e1] hover:border-[#38bdf8]/60 hover:text-[#f1f5f9] inline-flex items-center gap-1 shrink-0 cursor-pointer transition"
            >
              <span>‹</span>
              <span className="hidden sm:inline">电脑</span>
              {otherHostsPendingApprovalCount > 0 && (
                <span
                  data-testid="other-hosts-approval-dot"
                  title={`其他电脑有 ${otherHostsPendingApprovalCount} 项待审批`}
                  className="w-2 h-2 rounded-full bg-amber-400 animate-pulse"
                />
              )}
            </button>
          )}
          <PocketAgentLogo size={28} />
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-bold text-[#f1f5f9] truncate">
              {hosts.length > 1 && activeHost ? activeHost.host.label : 'Pocket Agent · 指挥中心'}
            </div>
            <div
              className={`font-mono-code text-[11px] truncate ${
                connectionStatus === 'connected'
                  ? 'text-emerald-400'
                  : connectionStatus === 'auth_error'
                    ? 'text-rose-400'
                    : 'text-amber-400'
              }`}
            >
              {connLabel}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {attentionAgents.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              {attentionAgents.length} 待处理
            </span>
          )}
          <button
            type="button"
            data-testid="open-settings-btn"
            title="连接与安全设置"
            onClick={onOpenSettings}
            className="w-[34px] h-[34px] rounded-[10px] border border-[#1f293d] bg-[#121722] text-[#f1f5f9] grid place-items-center cursor-pointer hover:border-[#2d3b55]"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3.5 flex flex-col gap-3">
        {connectionStatus === 'auth_error' && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/12 px-3 py-2 flex items-center justify-between gap-2 text-xs text-rose-300">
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
            data-testid="inbox-disconnected-banner"
            className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-200"
          >
            <span>已主动断开连接（本地密钥已保留）</span>
            <button
              type="button"
              data-testid="inbox-reconnect-btn"
              onClick={connectSocket}
              className="rounded-md bg-[#38bdf8] px-2.5 py-1 font-bold text-[#06131f] cursor-pointer shrink-0"
            >
              重新连接
            </button>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between text-[11px] font-bold text-[#94a3b8] mb-1.5">
            <span>⚡ 新建托管会话（白名单工具）</span>
            <span className="font-normal text-[#64748b] text-[10px]">
              {readyLauncherCount < tools.length
                ? `已就绪 ${readyLauncherCount}/${tools.length} · 横向滑动`
                : `横向滑动 · ${tools.length} 工具`}
            </span>
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {sortedLauncherTools.map((tool) => {
              const isMissing = tool.installed === false;
              const toolRunning = allRunningAgents.filter((a) => getAgentToolId(a) === tool.id);
              const managedCount = isMissing ? 0 : toolRunning.length;
              const live = managedCount > 0;
              const hostActive = tool.externalActiveCount ?? 0;
              const badgeLabel =
                managedCount >= 2
                  ? `● 托管×${managedCount}`
                  : managedCount === 1
                    ? '● 托管中'
                    : hostActive > 0
                      ? `● 本机×${hostActive}`
                      : '+ 新建';
              const badgeColor = live
                ? 'text-[#38bdf8] font-semibold'
                : hostActive > 0
                  ? 'text-emerald-400 font-semibold'
                  : 'text-[#64748b]';

              const hasApprovalUnread =
                !isMissing &&
                toolRunning.some(
                  (a) =>
                    a.status === 'waiting_approval' ||
                    unreadSessions[`managed:${a.id}`] === 'approval',
                );
              const hasInfoUnread =
                !isMissing &&
                (toolRunning.some((a) => unreadSessions[`managed:${a.id}`] === 'info') ||
                  Object.keys(unreadSessions).some((k) => k.startsWith(`ext:${tool.id}:`)));
              const chipGlow = hasApprovalUnread
                ? 'firefly-amber'
                : hasInfoUnread
                  ? 'firefly-cyan'
                  : '';

              return (
                <button
                  key={tool.id}
                  type="button"
                  data-testid={`launcher-chip-${tool.id}`}
                  onClick={() => setLaunchTarget(tool.id)}
                  className={`relative min-w-[76px] px-2 py-2 rounded-[13px] border flex flex-col items-center gap-1 shrink-0 cursor-pointer transition ${
                    isMissing
                      ? 'border-slate-400/16 bg-gradient-to-b from-[#111621]/75 to-[#0c1018]/80 hover:border-sky-400/45 hover:bg-[#161d2b]/90'
                      : 'border-[#233049] bg-gradient-to-b from-[#141b29] to-[#101622] hover:border-[#38bdf8]'
                  } ${chipGlow}`}
                >
                  {isMissing && (
                    <span
                      aria-hidden="true"
                      className="absolute top-[5px] right-[5px] w-1.5 h-1.5 rounded-full bg-amber-400/75 shadow-[0_0_6px_rgba(245,158,11,0.45)]"
                    />
                  )}
                  <span
                    data-grain-bucket="true"
                    className={`relative w-[30px] h-[30px] rounded-[9px] border grid place-items-center origin-bottom will-change-transform ${
                      isMissing
                        ? 'bg-[#0b0e14]/75 border-slate-400/15'
                        : 'bg-[#0f1522] border-[#1f293d]'
                    }`}
                  >
                    <span className={isMissing ? 'opacity-70 saturate-50' : ''}>
                      <AgentBrandIcon agent={tool.id} size={18} />
                    </span>
                    {live && hostActive > 0 && (
                      <span
                        data-testid={`launcher-host-badge-${tool.id}`}
                        title={`本机另有 ${hostActive} 个活跃进程`}
                        className="absolute -top-1.5 -right-2 min-w-[18px] h-[15px] px-1 rounded-full bg-[#064e3b] border border-emerald-400/75 text-emerald-300 font-mono-code text-[9px] font-bold inline-flex items-center justify-center leading-none shadow"
                      >
                        +{hostActive}
                      </span>
                    )}
                  </span>
                  <span
                    className={`text-[11px] font-semibold whitespace-nowrap max-w-[68px] truncate ${
                      isMissing ? 'text-[#cbd5e1]' : 'text-[#f1f5f9]'
                    }`}
                  >
                    {tool.name.replace(/\s*\(演示\)/, '')}
                  </span>
                  {isMissing ? (
                    <span
                      data-testid={`launcher-missing-badge-${tool.id}`}
                      className="rounded-full border border-amber-500/25 bg-amber-500/11 px-1.5 py-[1px] text-[9.5px] font-semibold leading-[1.3] text-amber-400 whitespace-nowrap"
                    >
                      未安装
                    </span>
                  ) : (
                    <span className={`text-[10px] whitespace-nowrap ${badgeColor}`}>
                      {badgeLabel}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="🔍 搜索会话标题、项目目录或最新输出..."
            className="w-full rounded-[10px] border border-[#1f293d] bg-[#121722] px-3 py-2 text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
          />
          <div className="grid grid-cols-3 gap-1.5 rounded-[10px] border border-[#1f293d] bg-[#121722] p-[3px]">
            {(
              [
                ['status', '按状态 Inbox'],
                ['project', '按项目'],
                ['client', '按客户端'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={`inbox-tab-${mode}`}
                onClick={() => setViewMode(mode)}
                className={`rounded-[7px] py-1.5 px-1.5 text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap ${
                  viewMode === mode ? 'bg-[#182030] text-[#f1f5f9]' : 'text-[#94a3b8]'
                }`}
              >
                {mode === 'project' && <WorkspaceFolderIcon size={12} />}
                <span>{label}</span>
              </button>
            ))}
          </div>

          {subagentCount > 0 && (
            <div className="flex items-center justify-between rounded-lg border border-[#1f293d]/80 bg-[#121722]/70 px-2.5 py-1.5 text-[11px] text-[#94a3b8]">
              <span>
                🤖 {showSubagents ? `已显示 ${subagentCount} 个 Subagent` : `已过滤 ${subagentCount} 个 Subagent 子会话`}
              </span>
              <button
                type="button"
                data-testid="toggle-subagents-btn"
                onClick={() => setShowSubagents((v) => !v)}
                className="font-semibold text-[#38bdf8] cursor-pointer shrink-0"
              >
                {showSubagents ? '收起' : '显示'}
              </button>
            </div>
          )}
        </div>

        <InboxSessionFeed
          viewMode={viewMode}
          attentionAgents={attentionAgents}
          runningAgents={runningAgents}
          recentExternals={recentExternals}
          historyExternals={historyExternals}
          collapsedGroups={collapsedGroupsByMode[viewMode]}
          unreadSessions={unreadSessions}
          onToggleGroup={(groupKey) => toggleInboxGroup(viewMode, groupKey)}
          onToggleAllGroups={(groupKeys, collapsed) =>
            setAllInboxGroupsCollapsed(viewMode, groupKeys, collapsed)
          }
          onOpenAgent={handleOpenAgent}
          onStopAgent={(agentId) => controlAgent(agentId, 'stop')}
          onObserveSession={handleObserveSession}
          onResumeSession={handleResumeSession}
        />
      </div>

      <LaunchSheet
        open={launchTarget !== null}
        initialToolId={launchTarget ?? undefined}
        tools={tools}
        agents={agents}
        externalSessions={externalSessions}
        onClose={() => setLaunchTarget(null)}
        onStartDraft={(toolId, cwd, initialPrompt) => {
          onStartDraft(toolId, cwd, initialPrompt);
        }}
        onJumpToClient={handleJumpToClient}
        onOpenAgent={handleOpenAgent}
        onObserveSession={handleObserveSession}
        onRecheckInstalled={recheckInstalledAgents}
      />
    </section>
  );
}
