import { useState } from 'react';
import type {
  AgentState,
  AgentToolState,
  ExternalSessionInfo,
  ExternalSessionProvider,
} from '@pocket-agent/shared';
import { AgentBrandIcon, WorkspaceFolderIcon } from './icons/index.js';
import {
  folderBaseName,
  getAgentToolId,
  isAgentRunning,
  isExternalMirroredByManaged,
  isExternalSessionActive,
  providerDisplayName,
} from './session-utils.js';

interface SwitcherSheetProps {
  open: boolean;
  tools: AgentToolState[];
  agents: AgentState[];
  selectedAgentId: string;
  externalSessions: ExternalSessionInfo[];
  onClose: () => void;
  onSelectAgent: (agentId: string) => void;
  onObserveSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onResumeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onOpenLaunch: (toolId: string) => void;
  onBackToInbox: () => void;
}

export function SwitcherSheet({
  open,
  tools,
  agents,
  selectedAgentId,
  externalSessions,
  onClose,
  onSelectAgent,
  onObserveSession,
  onResumeSession,
  onOpenLaunch,
  onBackToInbox,
}: SwitcherSheetProps) {
  const [filter, setFilter] = useState<'all' | 'attention'>('all');

  if (!open) return null;

  const runningAgents = agents.filter((a) => isAgentRunning(a));
  const recentExternals = externalSessions.filter(
    (s) =>
      !s.isSubagent &&
      isExternalSessionActive(s) &&
      !isExternalMirroredByManaged(s, runningAgents),
  );
  const totalCount = runningAgents.length + recentExternals.length;

  const shownAgents =
    filter === 'attention'
      ? runningAgents.filter((a) => a.status === 'waiting_approval' || a.status === 'waiting_input' || a.status === 'running')
      : runningAgents;
  const shownExternals = filter === 'attention' ? [] : recentExternals;

  return (
    <div
      data-testid="switcher-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="absolute inset-0 z-25 flex items-end bg-[#03050a]/75 backdrop-blur-xs"
    >
      <div className="w-full max-h-[82%] bg-[#121722] border-t border-[#2d3b55] rounded-t-[22px] px-3.5 pt-2.5 pb-5 flex flex-col gap-3 overflow-y-auto shadow-[0_-18px_48px_rgba(0,0,0,0.65)]">
        <div className="w-9 h-1 rounded-full bg-[#2d3b55] mx-auto shrink-0" />

        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-[#f1f5f9]">
              活跃工作台概览 ({totalCount})
            </h2>
            <p className="text-[11px] text-[#94a3b8]">
              单手秒切 · 橙框代表等待人工确认
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭切换面板"
            className="w-8 h-8 rounded-[10px] border border-[#1f293d] bg-[#0b0e14] text-[#f1f5f9] grid place-items-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 rounded-[10px] border border-[#1f293d] bg-[#0b0e14] p-[3px]">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-[7px] py-1.5 text-[11px] font-semibold cursor-pointer transition ${
              filter === 'all' ? 'bg-[#182030] text-[#f1f5f9]' : 'text-[#94a3b8]'
            }`}
          >
            全部活跃 ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('attention')}
            className={`rounded-[7px] py-1.5 text-[11px] font-semibold cursor-pointer transition ${
              filter === 'attention' ? 'bg-[#182030] text-[#f1f5f9]' : 'text-[#94a3b8]'
            }`}
          >
            托管 / 待确认 ({runningAgents.length})
          </button>
        </div>

        {shownAgents.length === 0 && shownExternals.length === 0 ? (
          <div className="rounded-xl border border-[#1f293d] bg-[#0b0e14] p-4 text-center flex flex-col gap-2">
            <span className="text-xs text-[#94a3b8]">暂无进行中的会话，可从下方快捷启动或返回 Inbox。</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {shownAgents.map((agent) => {
              const isCurrent = agent.id === selectedAgentId;
              const isApproval = agent.status === 'waiting_approval';
              const preview =
                agent.pendingApproval?.commandPreview ||
                agent.sessionTitle ||
                agent.lastSnippet ||
                (agent.status === 'running' ? '正在执行任务...' : '等待指令输入');

              return (
                <div
                  key={agent.id}
                  data-testid={`switcher-agent-${agent.id}`}
                  onClick={() => {
                    onSelectAgent(agent.id);
                    onClose();
                  }}
                  className={`rounded-xl border p-2.5 flex flex-col gap-1.5 cursor-pointer min-w-0 ${
                    isApproval
                      ? 'border-amber-500/60 bg-gradient-to-b from-amber-500/12 to-[#0b0e14]'
                      : isCurrent
                        ? 'border-[#38bdf8] bg-sky-400/8'
                        : 'border-[#1f293d] bg-[#0b0e14]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <AgentBrandIcon agent={getAgentToolId(agent)} size={14} />
                      <span className="text-xs font-bold text-[#f1f5f9] truncate">
                        {agent.name}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold ${
                        isApproval
                          ? 'bg-amber-500/15 text-amber-300'
                          : isCurrent
                            ? 'bg-sky-400/15 text-[#38bdf8]'
                            : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {isApproval ? '等确认' : isCurrent ? '当前' : '托管'}
                    </span>
                  </div>

                  <div className="rounded-[7px] border border-[#1f293d]/80 bg-[#080a0f] px-2 py-1.5 font-mono-code text-[10.5px] leading-[1.4] text-[#94a3b8]">
                    <span className="line-clamp-2 min-h-[29px] break-all">{preview}</span>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-[10px]">
                    <span className="inline-flex items-center gap-1 font-mono-code text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5 max-w-[104px] truncate">
                      <WorkspaceFolderIcon size={11} />
                      <span className="truncate">{folderBaseName(agent.cwd)}</span>
                    </span>
                    <span
                      className={`font-semibold shrink-0 ${
                        isApproval ? 'text-amber-300' : 'text-[#38bdf8]'
                      }`}
                    >
                      {isApproval ? '处理 →' : '📱托管'}
                    </span>
                  </div>
                </div>
              );
            })}

            {shownExternals.map((ext) => (
              <div
                key={`${ext.provider}:${ext.sessionId}`}
                data-testid={`switcher-ext-${ext.provider}`}
                onClick={() => {
                  onObserveSession(ext.provider, ext.sessionId);
                  onClose();
                }}
                className="rounded-xl border border-emerald-500/35 bg-[#0b0e14] p-2.5 flex flex-col gap-1.5 cursor-pointer min-w-0"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <AgentBrandIcon agent={ext.provider} size={14} />
                    <span className="text-xs font-bold text-[#f1f5f9] truncate">
                      {providerDisplayName(ext.provider)}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                    本地
                  </span>
                </div>

                <div className="rounded-[7px] border border-[#1f293d]/80 bg-[#080a0f] px-2 py-1.5 font-mono-code text-[10.5px] leading-[1.4] text-[#94a3b8]">
                  <span className="line-clamp-2 min-h-[29px] break-all">
                    {ext.lastSnippet || ext.title}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className="inline-flex items-center gap-1 font-mono-code text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5 max-w-[104px] truncate">
                    <WorkspaceFolderIcon size={11} />
                    <span className="truncate">{folderBaseName(ext.cwd)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onResumeSession(ext.provider, ext.sessionId);
                      onClose();
                    }}
                    className="font-semibold text-[#38bdf8] shrink-0 cursor-pointer"
                  >
                    ⚡接管
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-[#1f293d] pt-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-[#94a3b8]">快速新建其他客户端</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onBackToInbox();
              }}
              className="text-[#38bdf8] cursor-pointer"
            >
              完整 Inbox &amp; 历史 →
            </button>
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {tools.map((tool) => {
              const missing = tool.installed === false;
              const managedCount = runningAgents.filter((a) => getAgentToolId(a) === tool.id).length;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenLaunch(tool.id);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] whitespace-nowrap cursor-pointer shrink-0 transition ${
                    missing
                      ? 'border-slate-400/18 bg-[#0b0e14]/70 text-[#94a3b8] hover:border-amber-500/35'
                      : 'border-[#1f293d] bg-[#0b0e14] text-[#94a3b8] hover:border-[#2d3b55]'
                  }`}
                >
                  <span className={missing ? 'opacity-65 saturate-50' : ''}>
                    <AgentBrandIcon agent={tool.id} size={12} />
                  </span>
                  <span>{missing ? tool.name : `+ ${tool.name}`}</span>
                  {missing ? (
                    <span className="rounded-full bg-amber-500/14 border border-amber-500/25 px-1.5 py-[0.5px] text-[9.5px] font-semibold text-amber-400">
                      未安装
                    </span>
                  ) : managedCount > 0 ? (
                    <span className="text-[10px] text-[#38bdf8] font-semibold">
                      (托管×{managedCount})
                    </span>
                  ) : (
                    (tool.externalActiveCount ?? 0) > 0 && (
                      <span className="text-[10px] text-emerald-400 font-semibold">
                        (本机×{tool.externalActiveCount})
                      </span>
                    )
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
