import type { AgentState } from '@pocket-agent/shared';
import type { ConnectionStatus } from '../socket/socket-client.js';
import { AgentBrandIcon } from './icons/index.js';
import { folderBaseName, getAgentToolId } from './session-utils.js';
import { AgentStatusBadge } from './StatusBadge.js';

interface ConsoleHeaderProps {
  activeAgent: AgentState | undefined;
  activeLabel?: string;
  activeCwd?: string;
  activeBrandId?: string;
  observedStatus?: 'active' | 'history';
  draftBadgeLabel?: string;
  draftPending?: boolean;
  otherActiveCount: number;
  connectionStatus: ConnectionStatus;
  connectionError: string | null;
  onBackToInbox: () => void;
  onOpenSwitcher: () => void;
  onOpenSettings: () => void;
}

export function ConsoleHeader({
  activeAgent,
  activeLabel,
  activeCwd,
  activeBrandId,
  observedStatus,
  draftBadgeLabel,
  draftPending,
  otherActiveCount,
  connectionStatus,
  connectionError,
  onBackToInbox,
  onOpenSwitcher,
  onOpenSettings,
}: ConsoleHeaderProps) {
  const displayName = activeLabel ?? activeAgent?.name ?? 'Pocket Agent';
  const displayFolder = folderBaseName(activeCwd ?? activeAgent?.cwd ?? '');
  const brandId = activeBrandId ?? (activeAgent ? getAgentToolId(activeAgent) : 'codex');
  const dotColor = observedStatus
    ? observedStatus === 'active'
      ? 'bg-emerald-400'
      : 'bg-slate-400'
    : draftBadgeLabel
      ? draftPending
        ? 'bg-[#38bdf8] animate-pulse'
        : 'bg-slate-400'
      : activeAgent?.status === 'waiting_approval'
        ? 'bg-amber-400'
        : activeAgent?.status === 'running'
          ? 'bg-[#38bdf8]'
          : 'bg-emerald-400';

  const connLabel =
    connectionStatus === 'connected'
      ? observedStatus
        ? '在线 · 只读观测'
        : draftBadgeLabel
          ? '在线'
          : `在线 · #${activeAgent?.lastSeq ?? 0}`
      : connectionStatus === 'connecting'
        ? '握手中...'
        : connectionStatus === 'reconnecting'
          ? '重连中...'
          : connectionStatus === 'auth_error'
            ? connectionError ?? '401 鉴权失败'
            : '未连接';

  return (
    <header className="px-3 py-2 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2 shrink-0">
      <button
        type="button"
        data-testid="back-to-inbox-btn"
        title="返回指挥中心 Inbox"
        onClick={onBackToInbox}
        className="h-[34px] px-2.5 rounded-[10px] border border-[#1f293d] bg-[#121722] text-[#f1f5f9] inline-flex items-center gap-1.5 text-[13px] font-semibold shrink-0 hover:border-[#2d3b55] cursor-pointer"
      >
        <span>‹</span>
        {otherActiveCount > 0 && (
          <span className="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 font-bold">
            {otherActiveCount}
          </span>
        )}
      </button>

      <div className="flex-1 min-w-0 flex flex-col items-center gap-0.5">
        <button
          type="button"
          data-testid="open-switcher-btn"
          title="点击底部拉起 2 列实时工作台"
          onClick={onOpenSwitcher}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#2d3b55] bg-[#121722] px-2.5 py-1 max-w-full hover:border-[#38bdf8] hover:bg-[#182030] transition cursor-pointer"
        >
          <span className={`w-[7px] h-[7px] rounded-full shrink-0 ${dotColor}`} />
          <AgentBrandIcon agent={brandId} size={15} />
          <span
            data-testid="active-agent-name"
            className="text-[13px] font-bold text-[#f1f5f9] truncate"
          >
            {displayName}
          </span>
          {displayFolder && (
            <span className="text-[11px] text-[#94a3b8] whitespace-nowrap truncate max-w-[96px]">
              · {displayFolder}
            </span>
          )}
          <span className="text-[11px] text-[#94a3b8]">▾</span>
        </button>

        <div data-testid="conn-meta" className="flex items-center gap-1.5 text-[10px]">
          {observedStatus ? (
            <span
              data-testid="observed-status-badge"
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                observedStatus === 'active'
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-slate-500/15 text-slate-400'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  observedStatus === 'active'
                    ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                    : 'bg-slate-500'
                }`}
              />
              {observedStatus === 'active' ? '本机运行中' : '历史会话'}
            </span>
          ) : draftBadgeLabel ? (
            <span
              data-testid="draft-status-badge"
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                draftPending
                  ? 'bg-sky-400/15 text-[#38bdf8]'
                  : 'bg-slate-500/15 text-[#cbd5e1]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  draftPending ? 'bg-[#38bdf8] animate-pulse' : 'bg-slate-400'
                }`}
              />
              {draftBadgeLabel}
            </span>
          ) : (
            activeAgent && <AgentStatusBadge status={activeAgent.status} />
          )}
          <span
            className={`font-mono-code truncate ${
              connectionStatus === 'connected'
                ? 'text-[#64748b]'
                : connectionStatus === 'auth_error'
                  ? 'text-rose-400'
                  : 'text-amber-400'
            }`}
          >
            {connLabel}
          </span>
        </div>
      </div>

      <button
        type="button"
        data-testid="open-settings-btn"
        title="连接与安全设置"
        onClick={onOpenSettings}
        className="w-[34px] h-[34px] rounded-[10px] border border-[#1f293d] bg-[#121722] text-[#f1f5f9] grid place-items-center shrink-0 hover:border-[#2d3b55] cursor-pointer"
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
    </header>
  );
}
