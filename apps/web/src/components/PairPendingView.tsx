import { useEffect, useState } from 'react';
import type { PairAccessMode } from '@pocket-agent/shared';
import type { PendingApprovalInfo } from '../auth/auth-client.js';
import { PocketAgentLogo } from './icons/index.js';

interface PairPendingViewProps {
  pending: PendingApprovalInfo;
  endpoint: string;
  mode?: PairAccessMode;
  onCancel: () => void;
}

function modeLabel(mode?: PairAccessMode): string {
  if (mode === 'lan') return '局域网直连';
  if (mode === 'public') return '公网反代网关';
  return '安全连接';
}

export function PairPendingView({ pending, endpoint, mode, onCancel }: PairPendingViewProps) {
  const [remainingSec, setRemainingSec] = useState(() =>
    Math.max(0, Math.ceil((pending.expiresAt - Date.now()) / 1000)),
  );

  useEffect(() => {
    const tick = () => {
      setRemainingSec(Math.max(0, Math.ceil((pending.expiresAt - Date.now()) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [pending.expiresAt]);

  return (
    <section
      data-testid="pair-pending-page"
      className="flex-1 flex flex-col overflow-hidden"
    >
      <header className="px-4 py-3 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <PocketAgentLogo size={32} />
          <div className="min-w-0">
            <h1 className="text-[15px] font-bold text-[#f1f5f9] truncate">
              等待电脑端审核确认
            </h1>
            <p className="text-xs text-[#94a3b8] truncate">
              双向人工审批 · {modeLabel(mode)}
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
          待确认 · {remainingSec}s
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center">
        <div className="w-full max-w-[460px] flex flex-col gap-3.5 my-auto py-2">
          <div className="rounded-[16px] border border-amber-500/40 bg-gradient-to-b from-amber-500/10 to-[#121722] px-5 py-6 flex flex-col items-center text-center gap-3">
            <div className="w-16 h-16 rounded-2xl border border-amber-400/50 bg-amber-500/15 grid place-items-center relative">
              <svg
                width="30"
                height="30"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#fbbf24"
                strokeWidth="1.8"
              >
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <path d="M12 8v4" />
                <path d="M12 16h.01" />
              </svg>
              <span className="absolute -inset-1 rounded-2xl border border-amber-400/35 animate-ping opacity-40" />
            </div>

            <div className="text-[16px] font-bold text-[#f1f5f9]">
              请在电脑终端方向键选择「同意接入」
            </div>
            <p className="text-xs leading-relaxed text-[#94a3b8]">
              配对请求与本机设备信息已送达电脑端，正在安全等待您的确认。审核通过前，电脑端不会写入任何设备凭证。
            </p>

            <div className="w-full rounded-xl border border-[#2d3b55] bg-[#0b0e14] px-4 py-3 mt-1 flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-[#94a3b8]">
                请核对电脑终端显示的 16 位公钥指纹
              </span>
              <span
                data-testid="pending-fingerprint"
                className="font-mono-code text-[18px] font-bold tracking-wider text-[#38bdf8]"
              >
                {pending.fingerprint}
              </span>
            </div>

            <div className="w-full flex flex-col gap-1 text-left pt-1">
              <div className="flex items-center justify-between text-xs py-1 border-b border-[#1f293d]/70">
                <span className="text-[#94a3b8]">目标电脑</span>
                <span className="font-mono-code text-[#cbd5e1] truncate max-w-[240px]">
                  {endpoint}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs py-1">
                <span className="text-[#94a3b8]">剩余有效期</span>
                <span className="font-mono-code font-semibold text-amber-300">
                  {remainingSec} 秒
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            data-testid="cancel-pending-pair-btn"
            onClick={onCancel}
            className="w-full rounded-[11px] border border-[#2d3b55] bg-[#182030] py-2.5 px-4 text-[13px] font-semibold text-[#f1f5f9] hover:border-rose-400/50 hover:text-rose-200 transition cursor-pointer"
          >
            取消等待并返回
          </button>
        </div>
      </div>
    </section>
  );
}
