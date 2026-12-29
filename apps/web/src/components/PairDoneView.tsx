import type { DeviceBinding } from '../auth/auth-client.js';
import { isWebCryptoAvailable } from '../auth/web-crypto-key-provider.js';
import { PocketAgentLogo } from './icons/index.js';

interface PairDoneViewProps {
  binding: DeviceBinding;
  onEnterConsole: () => void;
}

export function PairDoneView({ binding, onEnterConsole }: PairDoneViewProps) {
  const webCryptoReady = isWebCryptoAvailable();

  return (
    <section data-testid="pair-done-page" className="flex-1 flex flex-col overflow-hidden">
      <header className="px-4 py-3 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <PocketAgentLogo size={32} />
          <div className="min-w-0">
            <h1 className="text-[15px] font-bold text-[#f1f5f9] truncate">
              配对成功 · 核对设备指纹
            </h1>
            <p className="text-xs text-[#94a3b8]">双向人工审批通过 · 通行证已签发</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          已绑定
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center">
        <div className="w-full max-w-[460px] flex flex-col gap-3.5">
        <div className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              安全密钥已保存至本机
            </span>
            <span className="font-mono-code text-xs text-[#64748b]">
              {webCryptoReady ? '私钥不可导出' : '局域网兼容签名模式'}
            </span>
          </div>

          <div className="flex justify-between items-center py-2 border-b border-[#1f293d]/70 text-[13px]">
            <span className="text-[#94a3b8]">分配设备 ID</span>
            <span data-testid="paired-device-id" className="font-mono-code text-[#f1f5f9]">
              {binding.deviceId}
            </span>
          </div>

          <div className="flex justify-between items-center py-2 border-b border-[#1f293d]/70 text-[13px]">
            <span className="text-[#94a3b8]">公钥 SHA-256 指纹</span>
            <span data-testid="paired-fingerprint" className="font-mono-code text-[#38bdf8]">
              {binding.fingerprint}
            </span>
          </div>

          <div className="flex justify-between items-center py-2 text-[13px]">
            <span className="text-[#94a3b8]">签名算法 / 格式</span>
            <span className="font-mono-code text-xs text-[#f1f5f9]">
              P-256 · {binding.sigFormat}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-[#94a3b8]">
            请确认上方指纹与电脑终端一致，配对码已在服务端销毁。
          </p>
        </div>

        <div className="rounded-xl border border-sky-400/28 bg-sky-400/8 px-3.5 py-3 flex gap-2.5 items-start">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.8"
            className="shrink-0 mt-0.5"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          <div>
            <div className="text-[13px] font-semibold text-[#38bdf8]">
              建议添加到主屏幕（PWA）
            </div>
            <p className="text-xs leading-relaxed text-[#94a3b8] mt-1">
              避免浏览器长期未访问时清理 IndexedDB 导致本地私钥丢失。点击 Safari 分享按钮 →「添加到主屏幕」。
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="enter-console-btn"
          onClick={onEnterConsole}
          className="w-full rounded-[11px] bg-[#38bdf8] py-3 px-4 text-sm font-bold text-[#06131f] hover:bg-sky-300 transition cursor-pointer"
        >
          进入指挥中心 Inbox
        </button>
        </div>
      </div>
    </section>
  );
}
