import { useState } from 'react';
import type { PairAccessMode } from '@pocket-agent/shared';
import { AgentBrandIcon, PocketAgentLogo } from '../components/icons/index.js';
import { useConsoleStore, type HostSummary } from '../stores/console-store.js';

interface HostsPageProps {
  onOpenHost: (hostId: string) => void;
  onAddHost: () => void;
  onPairHost: (hostId: string) => void;
}

function getModeBadge(mode: PairAccessMode): { text: string; cls: string } {
  if (mode === 'lan') {
    return { text: '局域网', cls: 'bg-sky-400/12 text-sky-300 border-sky-400/30' };
  }
  return { text: '公网网关', cls: 'bg-emerald-400/12 text-emerald-300 border-emerald-400/30' };
}

function getStatusPill(item: HostSummary): { label: string; dot: string; text: string; bg: string } {
  if (item.paired === false) {
    return {
      label: '未配对',
      dot: 'bg-slate-400',
      text: 'text-slate-300',
      bg: 'bg-slate-500/15',
    };
  }
  if (item.connectionStatus === 'connected') {
    return {
      label: '在线',
      dot: 'bg-emerald-400',
      text: 'text-emerald-400',
      bg: 'bg-emerald-500/15',
    };
  }
  if (item.connectionStatus === 'auth_error') {
    return {
      label: '鉴权失效',
      dot: 'bg-rose-400',
      text: 'text-rose-300',
      bg: 'bg-rose-500/15',
    };
  }
  if (item.connectionStatus === 'connecting' || item.connectionStatus === 'reconnecting') {
    return {
      label: '连接中',
      dot: 'bg-amber-400 animate-pulse',
      text: 'text-amber-300',
      bg: 'bg-amber-500/15',
    };
  }
  return {
    label: '离线',
    dot: 'bg-slate-500',
    text: 'text-slate-400',
    bg: 'bg-slate-500/15',
  };
}

export function HostsPage({ onOpenHost, onAddHost, onPairHost }: HostsPageProps) {
  const { hosts, activeHostId, renameHost, removeHost, reconnectHost } = useConsoleStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const onlineCount = hosts.filter(
    (h) => h.paired && h.connectionStatus === 'connected',
  ).length;
  const totalPending = hosts.reduce((sum, h) => sum + h.pendingApprovalCount, 0);

  const commitRename = (hostId: string) => {
    if (draftLabel.trim()) {
      renameHost(hostId, draftLabel.trim());
    }
    setEditingId(null);
    setDraftLabel('');
  };

  return (
    <section data-testid="hosts-page" className="flex-1 flex flex-col overflow-hidden">
      <header className="px-4 py-3 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <PocketAgentLogo size={32} />
          <div className="min-w-0">
            <h1 className="text-[15px] font-bold text-[#f1f5f9] truncate">
              我的电脑 · 指挥总览
            </h1>
            <p className="font-mono-code text-[11px] text-[#94a3b8] truncate">
              在线 {onlineCount} / 共 {hosts.length} 台
              {totalPending > 0 ? ` · ${totalPending} 项待审批` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="hosts-add-btn"
            onClick={onAddHost}
            className="rounded-[10px] bg-[#38bdf8] px-3 py-1.5 text-xs font-bold text-[#06131f] hover:bg-sky-300 transition shrink-0 cursor-pointer"
          >
            + 添加电脑
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3.5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {hosts.map((item) => {
            const { host } = item;
            const status = getStatusPill(item);
            const modeBadge = getModeBadge(host.mode);
            const isEditing = editingId === host.hostId;
            const isRemoving = confirmRemoveId === host.hostId;
            const isActive = host.hostId === activeHostId;
            const hasApproval = item.pendingApprovalCount > 0;

            return (
              <div
                key={host.hostId}
                data-testid={`host-card-${host.hostId}`}
                onClick={() => {
                  if (isEditing || isRemoving) return;
                  if (item.paired) {
                    onOpenHost(host.hostId);
                  } else {
                    onPairHost(host.hostId);
                  }
                }}
                className={`rounded-[16px] border bg-[#121722] p-4 flex flex-col gap-3 transition cursor-pointer hover:border-[#38bdf8]/60 ${
                  hasApproval
                    ? 'border-amber-500/55 bg-gradient-to-b from-amber-500/8 to-[#121722] firefly-amber'
                    : isActive
                      ? 'border-sky-400/40'
                      : 'border-[#1f293d]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitRename(host.hostId);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          autoFocus
                          value={draftLabel}
                          onChange={(e) => setDraftLabel(e.target.value)}
                          onBlur={() => commitRename(host.hostId)}
                          className="w-full rounded-lg border border-[#38bdf8] bg-[#0b0e14] px-2 py-1 text-xs text-[#f1f5f9] outline-none"
                        />
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[14px] font-bold text-[#f1f5f9] truncate">
                          {host.label}
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${modeBadge.cls}`}
                        >
                          {modeBadge.text}
                        </span>
                      </div>
                    )}
                    <div className="font-mono-code text-[11px] text-[#64748b] truncate mt-0.5">
                      {host.endpoint}
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shrink-0 ${status.bg} ${status.text}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
                    {status.label}
                  </span>
                </div>

                {hasApproval && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-200 flex items-center justify-between gap-2">
                    <span>🔴 {item.pendingApprovalCount} 个 Agent 等待你的审批</span>
                    <span className="text-[11px] text-amber-300 shrink-0">立即处理 →</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 min-h-[28px]">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {item.activeAgentIds.length > 0 ? (
                      <>
                        {item.activeAgentIds.slice(0, 5).map((agentId) => (
                          <span
                            key={agentId}
                            className="w-6 h-6 rounded-lg border border-[#1f293d] bg-[#0b0e14] grid place-items-center"
                            title={agentId}
                          >
                            <AgentBrandIcon agent={agentId} size={14} />
                          </span>
                        ))}
                        <span className="text-[11px] text-emerald-300 font-medium ml-0.5">
                          {item.activeSessionCount} 活跃会话
                        </span>
                      </>
                    ) : (
                      <span className="text-[11px] text-[#64748b]">
                        {item.paired
                          ? item.connectionStatus === 'connected'
                            ? '当前暂无运行中会话'
                            : item.connectionError ?? '等待电脑端上线'
                          : '尚未完成安全配对'}
                      </span>
                    )}
                  </div>

                  {item.totalUnreadCount > 0 && !hasApproval && (
                    <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-[10px] font-semibold text-[#38bdf8] shrink-0">
                      {item.totalUnreadCount} 新动态
                    </span>
                  )}
                </div>

                <div
                  className="pt-2.5 border-t border-[#1f293d]/80 flex items-center justify-between gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {isRemoving ? (
                    <div className="flex items-center justify-between w-full gap-2">
                      <span className="text-[11px] text-rose-300">确认移除并清除该电脑密钥？</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="rounded-md border border-[#2d3b55] bg-[#182030] px-2 py-1 text-[11px] text-[#cbd5e1] cursor-pointer"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          data-testid={`host-confirm-remove-${host.hostId}`}
                          onClick={() => {
                            setConfirmRemoveId(null);
                            void removeHost(host.hostId);
                          }}
                          className="rounded-md bg-rose-500 px-2.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                        >
                          移除
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(host.hostId);
                            setDraftLabel(host.label);
                          }}
                          className="rounded-md border border-[#1f293d] bg-[#0b0e14] px-2 py-1 text-[11px] text-[#94a3b8] hover:text-[#f1f5f9] cursor-pointer"
                        >
                          重命名
                        </button>
                        {item.paired && item.connectionStatus !== 'connected' && (
                          <button
                            type="button"
                            onClick={() => reconnectHost(host.hostId)}
                            className="rounded-md border border-[#1f293d] bg-[#0b0e14] px-2 py-1 text-[11px] text-sky-300 hover:border-sky-400/50 cursor-pointer"
                          >
                            重连
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid={`host-remove-${host.hostId}`}
                          onClick={() => setConfirmRemoveId(host.hostId)}
                          className="rounded-md border border-[#1f293d] bg-[#0b0e14] px-2 py-1 text-[11px] text-rose-300/80 hover:text-rose-300 cursor-pointer"
                        >
                          移除
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => (item.paired ? onOpenHost(host.hostId) : onPairHost(host.hostId))}
                        className="rounded-lg bg-sky-400/15 px-2.5 py-1 text-xs font-semibold text-[#38bdf8] hover:bg-sky-400/25 cursor-pointer"
                      >
                        {item.paired ? '进入指挥中心 →' : '去配对 →'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}

          <button
            type="button"
            data-testid="hosts-add-card"
            onClick={onAddHost}
            className="rounded-[16px] border border-dashed border-[#2d3b55] bg-[#0d1320]/70 hover:border-[#38bdf8]/60 p-5 flex flex-col items-center justify-center gap-2 text-center min-h-[148px] transition cursor-pointer"
          >
            <span className="w-10 h-10 rounded-xl border border-sky-400/35 bg-sky-400/10 text-[#38bdf8] text-xl font-bold grid place-items-center">
              +
            </span>
            <span className="text-sm font-semibold text-[#f1f5f9]">添加新电脑</span>
            <span className="text-xs text-[#94a3b8]">
              支持局域网多 IP 与自有公网反代，凭证按电脑独立隔离
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
