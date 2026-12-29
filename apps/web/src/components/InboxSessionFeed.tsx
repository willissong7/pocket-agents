import type { AgentState, ExternalSessionInfo, ExternalSessionProvider } from '@pocket-agent/shared';
import type { InboxViewMode, UnreadLevel } from '../stores/console-types.js';
import { AgentBrandIcon, WorkspaceFolderIcon } from './icons/index.js';
import { OverflowMarquee } from './OverflowMarquee.js';
import {
  areAllGroupsCollapsed,
  buildClientGroups,
  buildProjectGroups,
  getStatusGroupKeys,
} from './inbox-groups.js';
import {
  folderBaseName,
  formatProjectSubtitle,
  formatRelativeTime,
  getAgentToolId,
  providerDisplayName,
} from './session-utils.js';

interface InboxSessionFeedProps {
  viewMode: InboxViewMode;
  attentionAgents: AgentState[];
  runningAgents: AgentState[];
  recentExternals: ExternalSessionInfo[];
  historyExternals: ExternalSessionInfo[];
  collapsedGroups: Record<string, boolean>;
  unreadSessions?: Record<string, UnreadLevel>;
  onToggleGroup: (groupKey: string) => void;
  onToggleAllGroups: (groupKeys: string[], collapsed: boolean) => void;
  onOpenAgent: (agentId: string) => void;
  onStopAgent: (agentId: string) => void;
  onObserveSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onResumeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
}

function ExternalMetaBadges({ ext }: { ext: ExternalSessionInfo }) {
  return (
    <>
      {ext.processAlive && (
        <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
          💻 进程存活
        </span>
      )}
      {ext.isSubagent && (
        <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
          🤖 {ext.subagentName || 'Subagent'}
        </span>
      )}
    </>
  );
}

function ManagedActionRow({
  agentId,
  onStopAgent,
  actionLabel = '查看 →',
}: {
  agentId: string;
  onStopAgent: (agentId: string) => void;
  actionLabel?: string;
}) {
  return (
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        data-testid={`stop-agent-${agentId}`}
        onClick={(e) => {
          e.stopPropagation();
          onStopAgent(agentId);
        }}
        className="rounded-md border border-rose-500/35 bg-rose-500/12 px-2 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
      >
        ■ 停止
      </button>
      <span className="rounded-md bg-sky-400/15 px-2 py-1 text-[11px] font-semibold text-[#38bdf8]">
        {actionLabel}
      </span>
    </div>
  );
}

function GroupCollapseBar({
  summary,
  groupKeys,
  collapsedGroups,
  onToggleAll,
}: {
  summary: string;
  groupKeys: string[];
  collapsedGroups: Record<string, boolean>;
  onToggleAll: (groupKeys: string[], collapsed: boolean) => void;
}) {
  if (groupKeys.length < 2) return null;
  const allCollapsed = areAllGroupsCollapsed(collapsedGroups, groupKeys);
  return (
    <div className="flex items-center justify-between px-1 text-[11px] text-[#64748b]">
      <span>{summary}</span>
      <button
        type="button"
        data-testid="toggle-all-groups-btn"
        onClick={() => onToggleAll(groupKeys, !allCollapsed)}
        className="font-semibold text-[#38bdf8] hover:text-sky-300 cursor-pointer"
      >
        {allCollapsed ? '全部展开' : '全部收起'}
      </button>
    </div>
  );
}

function CompactExternalRow({
  ext,
  metaPrefix,
  onObserveSession,
  onResumeSession,
}: {
  ext: ExternalSessionInfo;
  metaPrefix: 'provider' | 'folder';
  onObserveSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onResumeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
}) {
  const snippet = ext.lastSnippet && ext.lastSnippet !== ext.title ? ext.lastSnippet : undefined;
  return (
    <div
      onClick={() => onObserveSession(ext.provider, ext.sessionId)}
      className="rounded-lg border border-[#1f293d] bg-[#0b0e14] px-2.5 py-2 flex flex-col gap-1.5 cursor-pointer"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex flex-col gap-0.5">
          <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-[#94a3b8]">
            {metaPrefix === 'provider' ? (
              <AgentBrandIcon agent={ext.provider} size={12} />
            ) : (
              <WorkspaceFolderIcon size={11} />
            )}
            <span className={metaPrefix === 'folder' ? 'font-mono-code text-[10px]' : undefined}>
              {metaPrefix === 'provider'
                ? providerDisplayName(ext.provider)
                : folderBaseName(ext.cwd)}{' '}
              · {formatRelativeTime(ext.updatedAt)}
            </span>
            <ExternalMetaBadges ext={ext} />
          </span>
          <span className="text-xs font-medium text-[#f1f5f9] truncate">{ext.title}</span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onResumeSession(ext.provider, ext.sessionId);
          }}
          className="rounded-md bg-sky-400/15 px-2 py-1 text-[11px] font-semibold text-[#38bdf8] shrink-0 cursor-pointer"
        >
          ⚡ 接管
        </button>
      </div>
      {snippet && <OverflowMarquee text={snippet} className="py-1 text-[11px]" />}
    </div>
  );
}

type FoldChevronTone = 'amber' | 'emerald' | 'sky' | 'slate';

const FOLD_CHEVRON_OPEN_TONE: Record<FoldChevronTone, string> = {
  amber: 'text-amber-300',
  emerald: 'text-emerald-400',
  sky: 'text-sky-400',
  slate: 'text-slate-300',
};

/** 方案 A：无框终端双折翼 ››，200ms 顺滑 0°↔90° 旋转 */
function FoldChevron({ open, tone = 'slate' }: { open: boolean; tone?: FoldChevronTone }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center w-4 h-4 shrink-0 transition-colors duration-200 ${
        open ? FOLD_CHEVRON_OPEN_TONE[tone] : 'text-[#94a3b8]'
      }`}
    >
      <svg
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`w-3.5 h-3.5 transition-transform duration-200 ease-out ${open ? 'rotate-90' : ''}`}
      >
        <path d="M3.2 3.5L6.7 7l-3.5 3.5" opacity="0.38" />
        <path d="M7.3 3.5L10.8 7l-3.5 3.5" />
      </svg>
    </span>
  );
}

function StatusExternalCard({
  ext,
  isHistory,
  unreadLevel,
  onObserveSession,
  onResumeSession,
}: {
  ext: ExternalSessionInfo;
  isHistory?: boolean;
  unreadLevel?: UnreadLevel;
  onObserveSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onResumeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
}) {
  const glowClass =
    unreadLevel === 'approval'
      ? 'firefly-amber'
      : unreadLevel === 'info'
        ? 'firefly-cyan'
        : '';
  return (
    <div
      data-testid={`inbox-ext-${ext.provider}-${ext.sessionId}`}
      onClick={() => onObserveSession(ext.provider, ext.sessionId)}
      className={`rounded-[13px] border bg-[#121722] p-3 flex flex-col gap-1.5 cursor-pointer ${
        isHistory ? 'border-[#1f293d]' : 'border-emerald-500/30'
      } ${glowClass}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#1f293d] bg-[#182030] px-2 py-0.5 text-[11px] font-bold text-[#f1f5f9]">
            <AgentBrandIcon agent={ext.provider} size={13} />
            {providerDisplayName(ext.provider)}
          </span>
          {!isHistory && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
              💻 {ext.processAlive ? '本机进程运行中' : '近期本机终端'}
            </span>
          )}
          {ext.isSubagent && (
            <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
              🤖 {ext.subagentName || 'Subagent'}
            </span>
          )}
        </div>
        <span className={`text-[10px] ${isHistory ? 'text-[#64748b]' : 'text-[#94a3b8]'}`}>
          {formatRelativeTime(ext.updatedAt)}
        </span>
      </div>
      <div className={`text-[13px] font-semibold truncate ${isHistory ? 'text-[#cbd5e1]' : 'text-[#f1f5f9]'}`}>
        {ext.title}
      </div>
      {!isHistory && ext.lastSnippet && ext.lastSnippet !== ext.title && (
        <OverflowMarquee text={ext.lastSnippet} />
      )}
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 font-mono-code text-[10px] text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5 max-w-[65%] truncate">
          <WorkspaceFolderIcon size={11} />
          <span className="truncate">{formatProjectSubtitle(ext.cwd)}</span>
        </span>
        <button
          type="button"
          data-testid={isHistory ? undefined : `inbox-resume-${ext.sessionId}`}
          onClick={(e) => {
            e.stopPropagation();
            onResumeSession(ext.provider, ext.sessionId);
          }}
          className="rounded-md bg-sky-400/15 px-2.5 py-1 text-[11px] font-semibold text-[#38bdf8] cursor-pointer shrink-0"
        >
          {isHistory ? '⚡ 恢复' : '⚡ 接管终端'}
        </button>
      </div>
    </div>
  );
}

export function InboxSessionFeed({
  viewMode,
  attentionAgents,
  runningAgents,
  recentExternals,
  historyExternals,
  collapsedGroups,
  unreadSessions = {},
  onToggleGroup,
  onToggleAllGroups,
  onOpenAgent,
  onStopAgent,
  onObserveSession,
  onResumeSession,
}: InboxSessionFeedProps) {
  const managedVisible = [...attentionAgents, ...runningAgents];
  const externalVisible = [...recentExternals, ...historyExternals];

  if (viewMode === 'project') {
    const groups = buildProjectGroups(managedVisible, externalVisible);
    if (groups.length === 0) {
      return (
        <div className="rounded-xl border border-[#1f293d] bg-[#121722] p-3.5 text-xs text-[#94a3b8]">
          暂无匹配的项目会话。
        </div>
      );
    }

    const groupKeys = groups.map((g) => g.key);
    return (
      <div className="flex flex-col gap-2.5">
        <GroupCollapseBar
          summary={`共 ${groups.length} 个项目`}
          groupKeys={groupKeys}
          collapsedGroups={collapsedGroups}
          onToggleAll={onToggleAllGroups}
        />
        {groups.map((grp) => {
          const collapsed = Boolean(collapsedGroups[grp.key]);
          const count = grp.managed.length + grp.ext.length;
          return (
            <div
              key={grp.key}
              data-client-group={grp.key}
              className="rounded-[13px] border border-[#1f293d] bg-[#121722] overflow-hidden"
            >
              <button
                type="button"
                aria-expanded={!collapsed}
                data-testid={`group-toggle-project-${grp.key}`}
                onClick={() => onToggleGroup(grp.key)}
                className={`w-full min-h-[42px] px-3 py-2 bg-[#182030]/60 hover:bg-[#182030]/90 flex items-center justify-between gap-2 text-left cursor-pointer transition ${
                  collapsed ? '' : 'border-b border-[#1f293d]'
                }`}
              >
                <div className="min-w-0 flex flex-col">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#f1f5f9] truncate">
                    <FoldChevron open={!collapsed} tone="sky" />
                    <WorkspaceFolderIcon size={14} />
                    <span className="truncate">{grp.folder}</span>
                  </span>
                  <span className="font-mono-code text-[10px] text-[#64748b] truncate pl-4">
                    {grp.subtitle}
                  </span>
                </div>
                <span className="text-[10px] text-[#94a3b8] shrink-0">{count} 会话</span>
              </button>
              {!collapsed && (
                <div className="p-2 flex flex-col gap-1.5">
                  {grp.managed.map((agent) => {
                    const preview = agent.pendingApproval?.commandPreview || agent.lastSnippet || '';
                    return (
                      <div
                        key={agent.id}
                        onClick={() => onOpenAgent(agent.id)}
                        className="rounded-lg border border-sky-400/30 bg-[#0b0e14] px-2.5 py-2 flex flex-col gap-1.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#f1f5f9] truncate">
                            <AgentBrandIcon agent={getAgentToolId(agent)} size={13} />
                            {agent.name} · 📱托管{agent.pid ? ` (#${agent.pid})` : ''}
                          </span>
                          <ManagedActionRow agentId={agent.id} onStopAgent={onStopAgent} />
                        </div>
                        {agent.sessionTitle && (
                          <div className="text-[12.5px] font-semibold text-[#f1f5f9] truncate">
                            {agent.sessionTitle}
                          </div>
                        )}
                        {preview && preview !== agent.sessionTitle && (
                          <OverflowMarquee
                            text={preview}
                            tone={agent.status === 'waiting_approval' ? 'amber' : 'default'}
                            className="py-1 text-[11px]"
                          />
                        )}
                      </div>
                    );
                  })}
                  {grp.ext.map((ext) => (
                    <CompactExternalRow
                      key={`${ext.provider}:${ext.sessionId}`}
                      ext={ext}
                      metaPrefix="provider"
                      onObserveSession={onObserveSession}
                      onResumeSession={onResumeSession}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (viewMode === 'client') {
    const groups = buildClientGroups(managedVisible, externalVisible);
    if (groups.length === 0) {
      return (
        <div className="rounded-xl border border-[#1f293d] bg-[#121722] p-3.5 text-xs text-[#94a3b8]">
          暂无匹配的客户端会话，可通过顶部启动轨新建。
        </div>
      );
    }

    const groupKeys = groups.map((g) => g.key);
    return (
      <div className="flex flex-col gap-2.5">
        <GroupCollapseBar
          summary={`共 ${groups.length} 个客户端`}
          groupKeys={groupKeys}
          collapsedGroups={collapsedGroups}
          onToggleAll={onToggleAllGroups}
        />
        {groups.map((grp) => {
          const collapsed = Boolean(collapsedGroups[grp.key]);
          const count = grp.managed.length + grp.ext.length;
          return (
            <div
              key={grp.key}
              data-client-group={grp.key}
              className="rounded-[13px] border border-[#1f293d] bg-[#121722] overflow-hidden"
            >
              <button
                type="button"
                aria-expanded={!collapsed}
                data-testid={`group-toggle-client-${grp.key}`}
                onClick={() => onToggleGroup(grp.key)}
                className={`w-full min-h-[40px] px-3 py-2 bg-[#182030]/60 hover:bg-[#182030]/90 flex items-center justify-between text-xs font-bold text-[#f1f5f9] cursor-pointer transition ${
                  collapsed ? '' : 'border-b border-[#1f293d]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <FoldChevron open={!collapsed} tone="sky" />
                  <AgentBrandIcon agent={grp.key} size={15} />
                  <span>{grp.label}</span>
                </span>
                <span className="text-[10px] text-[#94a3b8] font-normal">{count} 会话</span>
              </button>
              {!collapsed && (
                <div className="p-2 flex flex-col gap-1.5">
                  {grp.managed.map((agent) => {
                    const preview = agent.pendingApproval?.commandPreview || agent.lastSnippet || '';
                    return (
                      <div
                        key={agent.id}
                        onClick={() => onOpenAgent(agent.id)}
                        className="rounded-lg border border-sky-400/30 bg-[#0b0e14] px-2.5 py-2 flex flex-col gap-1.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono-code text-[11px] text-[#cbd5e1] truncate">
                            <WorkspaceFolderIcon size={12} />
                            {folderBaseName(agent.cwd)} · 📱 托管中{agent.pid ? ` (#${agent.pid})` : ''}
                          </span>
                          <ManagedActionRow agentId={agent.id} onStopAgent={onStopAgent} />
                        </div>
                        {agent.sessionTitle && (
                          <div className="text-[12.5px] font-semibold text-[#f1f5f9] truncate">
                            {agent.sessionTitle}
                          </div>
                        )}
                        {preview && preview !== agent.sessionTitle && (
                          <OverflowMarquee
                            text={preview}
                            tone={agent.status === 'waiting_approval' ? 'amber' : 'default'}
                            className="py-1 text-[11px]"
                          />
                        )}
                      </div>
                    );
                  })}
                  {grp.ext.map((ext) => (
                    <CompactExternalRow
                      key={`${ext.provider}:${ext.sessionId}`}
                      ext={ext}
                      metaPrefix="folder"
                      onObserveSession={onObserveSession}
                      onResumeSession={onResumeSession}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const statusKeys = getStatusGroupKeys({
    attentionCount: attentionAgents.length,
    hasActiveSection: true,
    historyCount: historyExternals.length,
  });
  const attentionCollapsed = Boolean(collapsedGroups.attention);
  const activeCollapsed = Boolean(collapsedGroups.active);
  const historyCollapsed = Boolean(collapsedGroups.history);

  return (
    <div className="flex flex-col gap-2.5">
      <GroupCollapseBar
        summary={`${statusKeys.length} 个状态分区`}
        groupKeys={statusKeys}
        collapsedGroups={collapsedGroups}
        onToggleAll={onToggleAllGroups}
      />

      {attentionAgents.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={!attentionCollapsed}
            data-testid="group-toggle-status-attention"
            onClick={() => onToggleGroup('attention')}
            className="w-full min-h-[32px] px-1 py-1 rounded-md hover:bg-[#121722] flex items-center justify-between text-[11px] font-bold cursor-pointer transition"
          >
            <span className="inline-flex items-center gap-1.5 text-amber-300">
              <FoldChevron open={!attentionCollapsed} tone="amber" />
              <span>🔴 需要你的确认 ({attentionAgents.length})</span>
            </span>
            <span className="text-[10px] text-[#64748b] font-normal">置顶提醒</span>
          </button>
          {!attentionCollapsed && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {attentionAgents.map((agent) => (
                <div
                  key={agent.id}
                  data-testid={`inbox-agent-${agent.id}`}
                  onClick={() => onOpenAgent(agent.id)}
                  className="rounded-[13px] border border-amber-500/55 bg-gradient-to-b from-amber-500/10 to-[#121722] p-3 flex flex-col gap-2 cursor-pointer firefly-amber"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-[#1f293d] bg-[#182030] px-2 py-0.5 text-[11px] font-bold text-[#f1f5f9]">
                      <AgentBrandIcon agent={getAgentToolId(agent)} size={13} />
                      {agent.name}
                    </span>
                    <span className="text-[10px] text-[#94a3b8]">{formatRelativeTime(agent.updatedAt)}</span>
                  </div>
                  {agent.sessionTitle && (
                    <div className="text-[13px] font-semibold text-[#f1f5f9] truncate">
                      {agent.sessionTitle}
                    </div>
                  )}
                  <OverflowMarquee
                    text={
                      agent.pendingApproval?.commandPreview ||
                      agent.lastSnippet ||
                      '需要人工确认或处理异常'
                    }
                    tone="amber"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-mono-code text-[10px] text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5">
                      <WorkspaceFolderIcon size={11} />
                      {folderBaseName(agent.cwd)}
                    </span>
                    <ManagedActionRow agentId={agent.id} onStopAgent={onStopAgent} actionLabel="⚡ 立即处理" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <button
        type="button"
        aria-expanded={!activeCollapsed}
        data-testid="group-toggle-status-active"
        onClick={() => onToggleGroup('active')}
        className="w-full min-h-[32px] px-1 py-1 rounded-md hover:bg-[#121722] flex items-center justify-between text-[11px] font-bold cursor-pointer transition"
      >
        <span className="inline-flex items-center gap-1.5 text-emerald-400">
          <FoldChevron open={!activeCollapsed} tone="emerald" />
          <span>🟢 运行中 &amp; 本地可接管 ({runningAgents.length + recentExternals.length})</span>
        </span>
        <span className="text-[10px] text-[#64748b] font-normal">基于真实进程检测</span>
      </button>

      {!activeCollapsed && (
        <>
          {runningAgents.length === 0 && recentExternals.length === 0 ? (
            <div className="rounded-xl border border-[#1f293d] bg-[#121722] p-3.5 text-xs text-[#94a3b8]">
              暂无活跃中的会话。点击上方任意客户端图标即可发起新托管会话。
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {runningAgents.map((agent) => {
                const unread = unreadSessions[`managed:${agent.id}`];
                const glowClass =
                  unread === 'approval'
                    ? 'firefly-amber'
                    : unread === 'info'
                      ? 'firefly-cyan'
                      : '';
                return (
                  <div
                    key={agent.id}
                    data-testid={`inbox-agent-${agent.id}`}
                    onClick={() => onOpenAgent(agent.id)}
                    className={`rounded-[13px] border border-sky-400/35 bg-[#121722] p-3 flex flex-col gap-1.5 cursor-pointer ${glowClass}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#1f293d] bg-[#182030] px-2 py-0.5 text-[11px] font-bold text-[#f1f5f9]">
                          <AgentBrandIcon agent={getAgentToolId(agent)} size={13} />
                          {agent.name}
                        </span>
                        <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-[10px] font-semibold text-[#38bdf8]">
                          📱 手机托管{agent.pid ? ` · PID ${agent.pid}` : ''}
                        </span>
                      </div>
                      <span className="text-[10px] text-[#94a3b8]">{formatRelativeTime(agent.updatedAt)}</span>
                    </div>
                    {agent.sessionTitle && (
                      <div className="text-[13px] font-semibold text-[#f1f5f9] truncate">
                        {agent.sessionTitle}
                      </div>
                    )}
                    {agent.lastSnippet && agent.lastSnippet !== agent.sessionTitle && (
                      <OverflowMarquee text={agent.lastSnippet} />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 font-mono-code text-[10px] text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5">
                        <WorkspaceFolderIcon size={11} />
                        {folderBaseName(agent.cwd)}
                      </span>
                      <ManagedActionRow agentId={agent.id} onStopAgent={onStopAgent} actionLabel="进入控制台 →" />
                    </div>
                  </div>
                );
              })}

              {recentExternals.map((ext) => (
                <StatusExternalCard
                  key={`${ext.provider}:${ext.sessionId}`}
                  ext={ext}
                  unreadLevel={unreadSessions[`ext:${ext.provider}:${ext.sessionId}`]}
                  onObserveSession={onObserveSession}
                  onResumeSession={onResumeSession}
                />
              ))}
            </div>
          )}
        </>
      )}

      {historyExternals.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={!historyCollapsed}
            data-testid="group-toggle-status-history"
            onClick={() => onToggleGroup('history')}
            className="w-full min-h-[32px] px-1 py-1 rounded-md hover:bg-[#121722] flex items-center justify-between text-xs text-[#94a3b8] cursor-pointer transition"
          >
            <span className="inline-flex items-center gap-1.5">
              <FoldChevron open={!historyCollapsed} tone="slate" />
              <span>🕒 最近历史会话 ({historyExternals.length})</span>
            </span>
            <span className="text-[10px] text-[#64748b]">点击展开 · 一键恢复</span>
          </button>
          {!historyCollapsed && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {historyExternals.map((ext) => (
                <StatusExternalCard
                  key={`${ext.provider}:${ext.sessionId}`}
                  ext={ext}
                  isHistory
                  onObserveSession={onObserveSession}
                  onResumeSession={onResumeSession}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
