import { useEffect, useState } from 'react';
import { normalizeEndpoint } from '../auth/auth-client.js';
import { isWebCryptoAvailable } from '../auth/web-crypto-key-provider.js';
import { ConnectionBadge } from '../components/StatusBadge.js';
import { useConsoleStore } from '../stores/console-store.js';

interface SettingsPageProps {
  onBack: () => void;
  onAddHost?: () => void;
  onOpenHosts?: () => void;
}

export function SettingsPage({ onBack, onAddHost, onOpenHosts }: SettingsPageProps) {
  const {
    hosts,
    activeHost,
    binding,
    connectionStatus,
    agents,
    selectedAgentId,
    lastSeqByAgent,
    connectSocket,
    disconnectSocket,
    reconnectWithEndpoint,
    unbindDevice,
    grainEffectEnabled,
    setGrainEffectEnabled,
  } = useConsoleStore();

  const [endpoint, setEndpoint] = useState(binding?.endpoint ?? '');
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const [endpointError, setEndpointError] = useState<string | null>(null);
  const [confirmUnbind, setConfirmUnbind] = useState(false);

  useEffect(() => {
    if (binding?.endpoint) {
      setEndpoint(binding.endpoint);
    }
  }, [binding?.endpoint]);

  const activeAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0];
  const activeSeq = activeAgent ? (lastSeqByAgent[activeAgent.id] ?? activeAgent.lastSeq) : 0;

  const handleSaveAndReconnect = () => {
    setEndpointError(null);
    setSavedFeedback(null);
    try {
      const normalized = normalizeEndpoint(endpoint);
      setEndpoint(normalized);
      reconnectWithEndpoint(normalized);
      setSavedFeedback('已保存 Endpoint 并触发 Challenge-Response 重连');
    } catch (err) {
      setEndpointError(err instanceof Error ? err.message : '宿主机地址格式无效');
    }
  };

  return (
    <section data-testid="settings-page" className="flex-1 flex flex-col overflow-hidden">
      <header className="px-4 py-3 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2.5 shrink-0">
        <button
          type="button"
          data-testid="settings-back-btn"
          onClick={onBack}
          className="w-9 h-9 rounded-[10px] border border-[#1f293d] bg-[#121722] text-[#f1f5f9] grid place-items-center shrink-0 hover:border-[#2d3b55] cursor-pointer"
        >
          ←
        </button>

        <div className="flex-1 min-w-0">
          <h1 className="text-[15px] font-bold text-[#f1f5f9] truncate">连接与安全设置</h1>
          <p className="text-xs text-[#94a3b8] truncate">
            独立配置，兼容 Web 与未来 Capacitor APK
          </p>
        </div>

        <ConnectionBadge status={connectionStatus} />
      </header>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center">
        <div className="w-full max-w-[560px] flex flex-col gap-3.5">
          {(onAddHost || onOpenHosts) && (
            <div className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-[13px] font-semibold text-[#94a3b8]">
                <span>多电脑管理</span>
                <span className="font-mono-code text-xs text-[#64748b]">
                  已登记 {hosts.length} 台 · 按 hostId 独立隔离
                </span>
              </div>
              <div className="text-xs text-[#cbd5e1]">
                当前电脑：<span className="font-semibold text-[#f1f5f9]">{activeHost?.host.label ?? '-'}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {onAddHost && (
                  <button
                    type="button"
                    data-testid="settings-add-host-btn"
                    onClick={onAddHost}
                    className="rounded-[10px] bg-[#38bdf8] py-2 px-3 text-xs font-bold text-[#06131f] hover:bg-sky-300 cursor-pointer"
                  >
                    + 添加其他电脑
                  </button>
                )}
                {onOpenHosts && (
                  <button
                    type="button"
                    data-testid="settings-open-hosts-btn"
                    onClick={onOpenHosts}
                    className="rounded-[10px] border border-[#2d3b55] bg-[#182030] py-2 px-3 text-xs font-semibold text-[#f1f5f9] hover:border-sky-400/50 cursor-pointer"
                  >
                    我的电脑总览 ({hosts.length})
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex flex-col gap-3">
          <div className="flex items-center justify-between text-[13px] font-semibold text-[#94a3b8]">
            <span>连接配置（Endpoint）</span>
            <span className="font-mono-code text-xs text-[#64748b]">25s 心跳保活</span>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="settings-endpoint" className="text-xs font-semibold text-[#94a3b8]">
              服务端地址（不硬编码 host）
            </label>
            <input
              id="settings-endpoint"
              data-testid="settings-endpoint-input"
              value={endpoint}
              onChange={(e) => {
                setEndpoint(e.target.value);
                setSavedFeedback(null);
                setEndpointError(null);
              }}
              className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2.5 font-mono-code text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
            />
          </div>

          {endpointError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-xs text-rose-300">
              {endpointError}
            </div>
          )}

          {savedFeedback && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              {savedFeedback}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="settings-reconnect-btn"
              onClick={handleSaveAndReconnect}
              className="rounded-[10px] border border-[#2d3b55] bg-[#182030] py-2.5 px-3 text-[13px] font-semibold text-[#f1f5f9] hover:border-sky-400/50 cursor-pointer"
            >
              保存并重连
            </button>

            {connectionStatus === 'disconnected' ? (
              <button
                type="button"
                data-testid="settings-connect-btn"
                onClick={() => {
                  setEndpointError(null);
                  setSavedFeedback('正在发起 Challenge-Response 握手重连...');
                  connectSocket();
                }}
                className="rounded-[10px] bg-[#38bdf8] py-2.5 px-3 text-[13px] font-bold text-[#06131f] hover:bg-sky-300 cursor-pointer"
              >
                重新连接
              </button>
            ) : (
              <button
                type="button"
                data-testid="settings-disconnect-btn"
                onClick={() => {
                  setEndpointError(null);
                  disconnectSocket();
                  setSavedFeedback('已主动断开连接（本地密钥已保留，可随时重新连接）');
                }}
                className="rounded-[10px] border border-amber-500/40 bg-amber-500/12 py-2.5 px-3 text-[13px] font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
              >
                断开连接
              </button>
            )}
          </div>
        </div>

        <div className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex flex-col gap-1">
          <div className="flex items-center justify-between text-[13px] font-semibold text-[#94a3b8] mb-1">
            <span>本机密钥状态（IKeyProvider）</span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              正常
            </span>
          </div>

          <div className="flex justify-between items-center py-2 border-b border-[#1f293d]/70 text-[13px]">
            <span className="text-[#94a3b8]">deviceId</span>
            <span className="font-mono-code text-[#f1f5f9]">{binding?.deviceId ?? '-'}</span>
          </div>
          <div className="flex justify-between items-center py-2 border-b border-[#1f293d]/70 text-[13px]">
            <span className="text-[#94a3b8]">公钥指纹</span>
            <span className="font-mono-code text-[#38bdf8]">{binding?.fingerprint ?? '-'}</span>
          </div>
          <div className="flex justify-between items-center py-2 border-b border-[#1f293d]/70 text-[13px]">
            <span className="text-[#94a3b8]">存储引擎</span>
            <span className="font-mono-code text-xs text-[#f1f5f9]">
              {isWebCryptoAvailable()
                ? '本机安全存储（不可导出）'
                : '本机安全存储（局域网兼容）'}
            </span>
          </div>
          <div className="flex justify-between items-center py-2 border-b border-[#1f293d]/70 text-[13px]">
            <span className="text-[#94a3b8]">签名编码 (sigFormat)</span>
            <span className="font-mono-code text-xs text-[#f1f5f9]">
              {binding?.sigFormat ?? 'ieee-p1363'}
            </span>
          </div>
          <div className="flex justify-between items-center py-2 text-[13px]">
            <span className="text-[#94a3b8]">当前同步游标</span>
            <span className="font-mono-code text-[#f1f5f9]">seq #{activeSeq}</span>
          </div>
        </div>

        <div className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[#f1f5f9]">新消息“文字入桶”汇流特效</div>
            <div className="text-[11px] text-[#94a3b8] mt-0.5">
              新消息到达时以渐变字符流落入顶部对应 Agent 图标
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={grainEffectEnabled}
            data-testid="toggle-grain-effect-btn"
            onClick={() => setGrainEffectEnabled(!grainEffectEnabled)}
            className={`w-11 h-6 rounded-full p-0.5 transition shrink-0 cursor-pointer ${
              grainEffectEnabled ? 'bg-[#38bdf8]' : 'bg-[#1f293d]'
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                grainEffectEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex flex-col gap-2.5">
          <div className="text-[13px] font-semibold text-[#94a3b8]">危险区域</div>
          <p className="text-xs leading-relaxed text-[#94a3b8]">
            清除本地私钥后将无法再连上该电脑，需回宿主机执行{' '}
            <span className="font-mono-code text-[#f1f5f9]">pagt pair</span> 重新扫码绑定。
          </p>

          {!confirmUnbind ? (
            <button
              type="button"
              data-testid="unbind-btn"
              onClick={() => setConfirmUnbind(true)}
              className="w-full rounded-[10px] border border-rose-500/35 bg-rose-500/15 py-2.5 px-3.5 text-[13px] font-semibold text-rose-400 hover:bg-rose-500/25 cursor-pointer"
            >
              清除本地密钥并解绑设备
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmUnbind(false)}
                className="rounded-[10px] border border-[#2d3b55] bg-[#182030] py-2.5 text-[13px] font-semibold text-[#f1f5f9] cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="confirm-unbind-btn"
                onClick={() => void unbindDevice()}
                className="rounded-[10px] bg-rose-500 py-2.5 text-[13px] font-bold text-white hover:bg-rose-400 cursor-pointer"
              >
                确认清除密钥
              </button>
            </div>
          )}
        </div>
        </div>
      </div>
    </section>
  );
}
