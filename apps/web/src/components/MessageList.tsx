import { useRef } from 'react';
import type { AgentState } from '@pocket-agent/shared';
import type { CardEntry, SyncNotice } from '../stores/console-store.js';
import { AgentBrandIcon } from './icons/index.js';
import { MarkdownTypewriter } from './MarkdownContent.js';
import { getAgentToolId } from './session-utils.js';
import { useStickyAutoScroll } from './use-sticky-autoscroll.js';

interface MessageListProps {
  agent: AgentState | undefined;
  cards: CardEntry[];
  syncNotice: SyncNotice | null;
  onDismissSyncNotice: () => void;
  onStartAgent: () => void;
  onRejectApproval: () => void;
  onRequestApproveModal: (commandPreview: string) => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

export function MessageList({
  agent,
  cards,
  syncNotice,
  onDismissSyncNotice,
  onStartAgent,
  onRejectApproval,
  onRequestApproveModal,
}: MessageListProps) {
  const mountedAtRef = useRef<number>(Date.now());
  const seenAgentRef = useRef<string | undefined>(agent?.id);

  if (seenAgentRef.current !== agent?.id) {
    seenAgentRef.current = agent?.id;
    mountedAtRef.current = Date.now();
  }

  const lastCard = cards[cards.length - 1];
  const lastItemKey = lastCard
    ? `${lastCard.seq}:${lastCard.card.body.length}:${lastCard.card.steps?.length ?? 0}`
    : '';
  const lastUserSeq =
    lastCard?.card.kind === 'user' ? lastCard.seq : 0;

  const { scrollRef, contentRef, handleScroll } = useStickyAutoScroll({
    resetKey: agent?.id ?? '',
    itemCount: cards.length,
    lastItemKey,
    forceScrollKey: lastUserSeq,
  });

  if (!agent) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-sm text-[#94a3b8]">
        暂无可用的白名单 Agent，请检查宿主机 agents.config.json
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {syncNotice && (
        <div
          data-testid="sync-banner"
          className="mx-4 mt-3 shrink-0 rounded-[10px] border border-emerald-500/35 bg-[#0e221e]/95 px-3 py-2 text-xs text-emerald-300 flex items-center justify-between gap-2 shadow-md"
        >
          <span>
            {syncNotice.truncated
              ? `重连成功 · 缓冲已截断，已同步最新 ${syncNotice.count} 条与尾部日志`
              : `重连成功 · 已自动补拉 ${syncNotice.count} 条增量日志`}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono-code">
              #{syncNotice.fromSeq} → #{syncNotice.toSeq}
            </span>
            <button
              type="button"
              onClick={onDismissSyncNotice}
              className="text-emerald-200/70 hover:text-emerald-100 cursor-pointer"
              aria-label="关闭同步提示"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="stream-view"
        className="flex-1 min-h-0 overflow-y-auto px-4 py-4"
      >
      <div ref={contentRef} className="flex flex-col gap-3.5">

      {cards.length === 0 && (
        <div className="rounded-2xl border border-[#1f293d] bg-[#121722] p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between text-xs text-[#64748b]">
            <span>{agent.name}</span>
            <span className="font-mono-code">{agent.status}</span>
          </div>
          <p className="text-sm leading-relaxed text-[#cbd5e1]">
            {agent.status === 'stopped'
              ? '当前会话尚未启动。你可以点击下方按钮拉起白名单进程，或从左上角抽屉切换其他 Agent。'
              : '已连接到会话，等待 Agent 输出事件...'}
          </p>
          {agent.status === 'stopped' && (
            <button
              type="button"
              data-testid="start-agent-inline"
              onClick={onStartAgent}
              className="w-full rounded-xl bg-[#38bdf8] py-2.5 px-4 text-sm font-bold text-[#06131f] hover:bg-sky-300 transition cursor-pointer"
            >
              ▶ 启动 {agent.name} 会话
            </button>
          )}
        </div>
      )}

      {cards.map((item, idx) => {
        const { card, seq, timestamp } = item;
        const isFreshSummary =
          !item.isHistory &&
          idx === cards.length - 1 &&
          card.kind === 'summary' &&
          timestamp >= mountedAtRef.current - 500;

        if (card.kind === 'user') {
          return (
            <div
              key={seq}
              className="self-end max-w-[86%] rounded-[14px_14px_4px_14px] border border-sky-400/25 bg-[#1a2d47] px-3.5 py-2.5 text-sm leading-relaxed text-[#f1f5f9]"
            >
              {card.body}
            </div>
          );
        }

        if (card.kind === 'approval') {
          const isPending =
            agent.status === 'waiting_approval' &&
            agent.pendingApproval?.seq === seq &&
            !agent.pendingApproval.resolved &&
            !card.resolved;

          return (
            <div
              key={seq}
              data-testid="approval-card"
              className={`rounded-2xl border p-3.5 flex flex-col gap-2.5 ${
                card.resolved
                  ? 'border-[#1f293d] bg-[#121722]'
                  : 'border-amber-500/45 bg-gradient-to-b from-amber-500/12 to-[#121722]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px]">
                {card.resolved === 'approved' ? (
                  <span className="font-bold text-emerald-400">✓ 已发送批准指令 (y)</span>
                ) : card.resolved === 'rejected' ? (
                  <span className="font-bold text-rose-400">✕ 已拒绝执行 (n)</span>
                ) : (
                  <span className="font-bold text-amber-400">{card.title}</span>
                )}
                <span className="font-mono-code text-[#64748b]">seq #{seq}</span>
              </div>
              <div className="text-sm leading-relaxed text-[#f1f5f9] whitespace-pre-wrap">
                {card.body}
              </div>
              {card.commandPreview && (
                <div className="rounded-lg border border-[#1f293d] bg-[#080a0f] px-3 py-2 font-mono-code text-xs text-amber-300 break-all leading-relaxed">
                  {card.commandPreview}
                </div>
              )}
              {isPending && (
                <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                  <button
                    type="button"
                    data-testid="approval-reject-btn"
                    onClick={onRejectApproval}
                    className="rounded-[9px] border border-rose-500/35 bg-rose-500/15 py-2.5 text-[13px] font-semibold text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                  >
                    拒绝 (n)
                  </button>
                  <button
                    type="button"
                    data-testid="approval-approve-btn"
                    onClick={() =>
                      onRequestApproveModal(card.commandPreview ?? card.body)
                    }
                    className="rounded-[9px] bg-emerald-500 py-2.5 text-[13px] font-bold text-[#041d14] hover:bg-emerald-400 cursor-pointer"
                  >
                    批准执行 (y)
                  </button>
                </div>
              )}
            </div>
          );
        }

        const isError = card.kind === 'error';
        return (
          <div
            key={seq}
            className={`rounded-2xl border p-3.5 flex flex-col gap-2 ${
              isError
                ? 'border-rose-500/40 bg-rose-500/10'
                : 'border-[#1f293d] bg-[#121722]'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] text-[#64748b]">
              <span className={`inline-flex items-center gap-1.5 ${isError ? 'text-rose-400 font-semibold' : ''}`}>
                <AgentBrandIcon agent={getAgentToolId(agent)} size={13} />
                <span>{card.title}</span>
              </span>
              <span className="font-mono-code">
                {formatTime(timestamp)} · seq #{seq}
              </span>
            </div>
            <MarkdownTypewriter
              text={card.body}
              animate={isFreshSummary}
              fileContext={{ kind: 'agent', agentId: agent.id }}
            />
            {card.steps &&
              card.steps.length > 0 &&
              !(card.steps.length === 1 && card.steps[0] === card.body) && (
                <div className="rounded-lg bg-[#0b0e14] px-3 py-2 font-mono-code text-xs text-[#94a3b8] flex flex-col gap-1">
                  {card.steps.map((step, idx) => (
                    <div key={`${seq}-${idx}`} className="truncate">
                      {step}
                    </div>
                  ))}
                </div>
              )}
          </div>
        );
      })}
      {cards.length > 0 && (agent.status === 'stopped' || agent.status === 'error') && (
        <div
          data-testid="agent-stopped-footer"
          className="rounded-2xl border border-[#2d3b55] bg-[#121722] p-3.5 flex flex-col gap-2.5"
        >
          <div className="text-xs text-[#94a3b8]">
            {agent.status === 'error'
              ? `${agent.name} 异常退出（可在顶部切换至「原始终端」排查详细日志，或重新拉起会话）`
              : `${agent.name} 当前已停止`}
          </div>
          <button
            type="button"
            data-testid="restart-agent-inline"
            onClick={onStartAgent}
            className="w-full rounded-xl bg-[#38bdf8] py-2.5 px-4 text-sm font-bold text-[#06131f] hover:bg-sky-300 transition cursor-pointer"
          >
            ▶ 重新启动 {agent.name}
          </button>
        </div>
      )}
      </div>
      </div>
    </div>
  );
}
