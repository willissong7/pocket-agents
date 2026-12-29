import { useRef, useState } from 'react';
import type { ObservedExternalSession } from '../stores/console-types.js';
import { AgentBrandIcon, WorkspaceFolderIcon } from './icons/index.js';
import { folderBaseName } from './session-utils.js';
import { MarkdownTypewriter } from './MarkdownContent.js';
import { useStickyAutoScroll } from './use-sticky-autoscroll.js';

interface ExternalSessionViewProps {
  session: ObservedExternalSession;
  onBack: () => void;
  onResume: () => void;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
}

export function ExternalSessionView({ session, onBack, onResume }: ExternalSessionViewProps) {
  const mountedAtRef = useRef<number>(Date.now());
  const seenKeyRef = useRef<string>(`${session.provider}:${session.sessionId}`);
  const [titleExpanded, setTitleExpanded] = useState(false);

  const currentKey = `${session.provider}:${session.sessionId}`;
  if (seenKeyRef.current !== currentKey) {
    seenKeyRef.current = currentKey;
    mountedAtRef.current = Date.now();
    if (titleExpanded) setTitleExpanded(false);
  }

  const lastCard = session.cards[session.cards.length - 1];
  const lastItemKey = lastCard
    ? `${lastCard.id}:${lastCard.timestamp}:${lastCard.card.body.length}:${lastCard.card.steps?.length ?? 0}`
    : '';

  const { scrollRef, contentRef, handleScroll } = useStickyAutoScroll({
    resetKey: currentKey,
    itemCount: session.cards.length,
    lastItemKey,
  });

  return (
    <div
      data-testid="external-session-view"
      className="flex-1 flex flex-col overflow-hidden bg-[#0b0e14]"
    >
      <div
        data-testid="external-session-title-bar"
        onClick={() => setTitleExpanded((v) => !v)}
        title="点击展开/收起完整会话标题"
        className="mx-3.5 mt-2 rounded-xl border border-sky-400/30 bg-gradient-to-br from-sky-400/10 to-[#121722]/95 px-3 py-2.5 flex items-start justify-between gap-2.5 shrink-0 cursor-pointer hover:border-sky-400/55 transition"
      >
        <div className="min-w-0 flex-1 flex flex-col gap-1">
          <div
            className={`text-[13.5px] font-semibold leading-[1.45] text-[#f1f5f9] break-words ${
              titleExpanded ? '' : 'line-clamp-2'
            }`}
          >
            {session.title}
          </div>
          <div className="flex items-center flex-wrap gap-1.5 text-[11px] text-[#94a3b8]">
            <span className="rounded-full bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#38bdf8] whitespace-nowrap">
              只读观测 · 电脑本地
            </span>
            <span
              className="inline-flex items-center gap-1 font-mono-code text-[10px] text-[#94a3b8] bg-[#182030] border border-[#2d3b55]/60 rounded px-1.5 py-0.5 max-w-[160px] truncate"
              title={session.cwd}
            >
              <WorkspaceFolderIcon size={12} />
              <span className="truncate">{folderBaseName(session.cwd)}</span>
            </span>
            {session.title.length > 22 && (
              <span className="text-[10px] text-[#64748b] whitespace-nowrap">
                · {titleExpanded ? '收起' : '展开全称'}
              </span>
            )}
          </div>
        </div>
        <div
          className="flex items-center gap-1.5 shrink-0 self-center"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-[#2d3b55] bg-[#121722] px-2.5 py-1.5 text-xs text-[#cbd5e1] cursor-pointer"
          >
            返回
          </button>
          <button
            type="button"
            data-testid="external-resume-btn"
            disabled={Boolean(session.resuming)}
            onClick={onResume}
            className="rounded-lg bg-[#38bdf8] px-2.5 py-1.5 text-xs font-bold text-[#06131f] disabled:opacity-65 cursor-pointer"
          >
            {session.resuming ? '接管中...' : '⚡ 接管续聊'}
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-4 py-3"
      >
        <div ref={contentRef} className="flex flex-col gap-3">
        {session.cards.length === 0 ? (
          session.loading || session.resuming ? (
            <div className="rounded-2xl border border-[#1f293d] bg-[#121722] p-4 flex items-center gap-2.5 text-xs text-[#94a3b8]">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin shrink-0" />
              <span>
                {session.resuming
                  ? '正在恢复并接管电脑会话...'
                  : '正在同步会话详情与历史记录...'}
              </span>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#1f293d] bg-[#121722] p-4 text-xs text-[#94a3b8]">
              暂无结构化对话记录。
            </div>
          )
        ) : (
          session.cards.map(({ id, timestamp, card }, idx) =>
            card.kind === 'user' ? (
              <div
                key={id}
                className="self-end max-w-[88%] rounded-[14px_14px_4px_14px] border border-sky-400/25 bg-[#1a2d47] px-3.5 py-2.5 text-sm leading-relaxed text-[#f1f5f9] whitespace-pre-wrap break-words"
              >
                {card.body}
              </div>
            ) : (
              <div
                key={id}
                className="rounded-2xl border border-[#1f293d] bg-[#121722] p-3.5 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between text-[11px] text-[#64748b]">
                  <span className="inline-flex items-center gap-1.5">
                    <AgentBrandIcon agent={session.provider} size={13} />
                    <span>{card.title}</span>
                  </span>
                  <span className="font-mono-code">{formatTime(timestamp)}</span>
                </div>
                <MarkdownTypewriter
                  text={card.body}
                  animate={
                    idx === session.cards.length - 1 &&
                    card.kind === 'summary' &&
                    timestamp >= mountedAtRef.current - 500
                  }
                  fileContext={{
                    kind: 'external',
                    provider: session.provider,
                    sessionId: session.sessionId,
                  }}
                />
                {card.steps && card.steps.length > 0 && (
                  <div className="rounded-lg bg-[#0b0e14] px-3 py-2 font-mono-code text-xs text-[#94a3b8] flex flex-col gap-1">
                    {card.steps.map((s, idx) => (
                      <div key={`${id}-${idx}`} className="truncate">
                        {s}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ),
          )
        )}
        </div>
      </div>
    </div>
  );
}
