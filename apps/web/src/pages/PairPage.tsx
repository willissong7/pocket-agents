import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PairAccessMode, QrPayload } from '@pocket-agent/shared';
import {
  getCurrentBaseEndpoint,
  normalizeEndpoint,
  PairCancelledError,
  type DeviceBinding,
  type PendingApprovalInfo,
} from '../auth/auth-client.js';
import { detectDefaultDeviceName } from '../auth/client-info.js';
import { inferHostAccessMode } from '../auth/host-registry.js';
import { isWebCryptoAvailable } from '../auth/web-crypto-key-provider.js';
import { PocketAgentLogo } from '../components/icons/index.js';
import { PairDoneView } from '../components/PairDoneView.js';
import { PairPendingView } from '../components/PairPendingView.js';
import { parsePairHash } from '../components/qr-parser.js';
import { QrScannerModal } from '../components/QrScannerModal.js';
import type { PairDeviceParams } from '../stores/console-types.js';

interface PairPageProps {
  initialEndpoint: string;
  initialMode?: PairAccessMode;
  initialLabel?: string;
  canCancel?: boolean;
  onCancel?: () => void;
  onPair: (params: PairDeviceParams) => Promise<DeviceBinding>;
  onEnterConsole: () => void;
}

export function PairPage({
  initialEndpoint,
  initialMode,
  initialLabel,
  canCancel = false,
  onCancel,
  onPair,
  onEnterConsole,
}: PairPageProps) {
  const [endpoint, setEndpoint] = useState(initialEndpoint);
  const [mode, setMode] = useState<PairAccessMode | undefined>(initialMode);
  const [hostLabel, setHostLabel] = useState(initialLabel ?? '');
  const [pairingCode, setPairingCode] = useState('');
  const [deviceName, setDeviceName] = useState(() => detectDefaultDeviceName());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingInfo, setPendingInfo] = useState<PendingApprovalInfo | null>(null);
  const [pairedBinding, setPairedBinding] = useState<DeviceBinding | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const autoPairTriedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const webCryptoReady = isWebCryptoAvailable();

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const executePair = async (params: {
    targetEndpoint: string;
    code: string;
    name: string;
    accessMode?: PairAccessMode;
    label?: string;
  }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setPendingInfo(null);
    setSubmitting(true);

    try {
      const binding = await onPair({
        endpoint: params.targetEndpoint,
        pairingCode: params.code,
        deviceName: params.name,
        mode: params.accessMode ?? inferHostAccessMode(params.targetEndpoint),
        label: params.label?.trim() || undefined,
        signal: controller.signal,
        onPendingApproval: (info) => {
          setPendingInfo(info);
        },
      });
      setPendingInfo(null);
      setPairedBinding(binding);
    } catch (err) {
      setPendingInfo(null);
      if (err instanceof PairCancelledError) {
        setError('已取消等待电脑端审核，可重新发起配对');
      } else {
        setError(err instanceof Error ? err.message : '配对失败，请重试');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const hashParsed = parsePairHash(window.location.hash);
    if (hashParsed && !autoPairTriedRef.current) {
      autoPairTriedRef.current = true;
      const baseEndpoint = getCurrentBaseEndpoint();
      setEndpoint(baseEndpoint);
      setPairingCode(hashParsed.pairingCode);
      setMode(hashParsed.mode);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      void executePair({
        targetEndpoint: baseEndpoint,
        code: hashParsed.pairingCode,
        name: deviceName,
        accessMode: hashParsed.mode,
      });
    }
  }, []);

  const handleQrDecoded = (payload: QrPayload) => {
    setEndpoint(payload.endpoint);
    setPairingCode(payload.pairingCode);
    setMode(payload.mode ?? inferHostAccessMode(payload.endpoint));
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      normalizeEndpoint(endpoint);
    } catch (err) {
      setError(err instanceof Error ? err.message : '请输入合法的宿主机地址');
      return;
    }

    if (!/^\d{6}$/.test(pairingCode.trim())) {
      setError('请输入 6 位数字配对码');
      return;
    }
    if (!deviceName.trim()) {
      setError('请输入本机备注名');
      return;
    }

    await executePair({
      targetEndpoint: endpoint,
      code: pairingCode,
      name: deviceName,
      accessMode: mode,
      label: hostLabel,
    });
  };

  if (pairedBinding) {
    return <PairDoneView binding={pairedBinding} onEnterConsole={onEnterConsole} />;
  }

  if (pendingInfo) {
    return (
      <PairPendingView
        pending={pendingInfo}
        endpoint={endpoint}
        mode={mode ?? inferHostAccessMode(endpoint)}
        onCancel={() => {
          abortRef.current?.abort();
        }}
      />
    );
  }

  return (
    <section data-testid="pair-input-page" className="flex-1 flex flex-col overflow-hidden relative">
      <header className="px-4 py-3 border-b border-[#1f293d] bg-[#0b0e14]/95 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {canCancel && onCancel ? (
            <button
              type="button"
              data-testid="pair-back-btn"
              onClick={onCancel}
              className="h-8 px-2.5 rounded-[10px] border border-[#1f293d] bg-[#121722] text-xs font-semibold text-[#cbd5e1] hover:border-[#38bdf8]/50 shrink-0 cursor-pointer"
            >
              ‹ 返回
            </button>
          ) : (
            <PocketAgentLogo size={32} />
          )}
          <div className="min-w-0">
            <h1 className="text-[15px] font-bold text-[#f1f5f9] truncate">
              Pocket Agent · {canCancel ? '添加新电脑' : '设备配对'}
            </h1>
            <p className="text-xs text-[#94a3b8] truncate">
              私钥本地生成，提交后在电脑端方向键选择确认
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-slate-300 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
          未绑定
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-4 flex flex-col items-center">
        <div className="w-full max-w-[480px] flex flex-col gap-3.5">
          {!webCryptoReady && (
            <div
              data-testid="insecure-lan-notice"
              className="rounded-xl border border-sky-400/35 bg-sky-400/10 px-3.5 py-2.5 text-xs text-sky-200 leading-relaxed"
            >
              当前为局域网直连模式，已自动启用本地兼容签名认证；请扫码或输入下方 6 位配对码，并在电脑终端通过方向键确认授权。
            </div>
          )}

          <div className="rounded-[14px] border border-dashed border-sky-400/45 bg-gradient-to-b from-[#0d1320] to-[#090c14] px-4 py-5 flex flex-col items-center gap-3 text-center">
            <div className="w-24 h-24 rounded-2xl border-2 border-[#38bdf8] bg-sky-400/5 grid place-items-center relative">
              <svg
                width="40"
                height="40"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.6"
              >
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
                <path d="M14 14h3v3h-3zM19 14h2v2h-2zM14 19h2v2h-2zM18 18h3v3h-3z" />
              </svg>
              <div className="absolute left-2.5 right-2.5 top-1/2 h-0.5 bg-gradient-to-r from-transparent via-[#38bdf8] to-transparent" />
            </div>

            <div className="text-sm font-semibold text-[#f1f5f9]">扫描电脑终端二维码</div>
            <p className="text-xs text-[#94a3b8]">
              在电脑运行 <span className="font-mono-code text-[#38bdf8]">pagt pair</span> 获取二维码或 6 位配对码
            </p>
            <button
              type="button"
              data-testid="open-qr-scanner-btn"
              onClick={() => setScannerOpen(true)}
              className="w-full rounded-[10px] border border-[#2d3b55] bg-[#182030] py-2.5 px-3.5 text-[13px] font-semibold text-[#f1f5f9] hover:border-sky-400/50 transition cursor-pointer"
            >
              打开扫码器 / 导入二维码
            </button>
          </div>

          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-[14px] border border-[#1f293d] bg-[#121722] px-4 py-3.5 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between text-[13px] font-semibold text-[#94a3b8]">
              <span>或手动输入 6 位配对码（PC / 手机通用）</span>
              <span className="font-mono-code text-xs text-[#64748b]">ECDSA P-256</span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="pair-endpoint" className="text-xs font-semibold text-[#94a3b8]">
                目标电脑地址（Endpoint）
              </label>
              <input
                id="pair-endpoint"
                data-testid="pair-endpoint-input"
                value={endpoint}
                onChange={(e) => {
                  setEndpoint(e.target.value);
                  setMode(undefined);
                }}
                placeholder="http://192.168.1.231:3100 或 https://pa.example.com"
                className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2.5 font-mono-code text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="pair-code" className="text-xs font-semibold text-[#94a3b8]">
                6 位一次性配对码
              </label>
              <input
                id="pair-code"
                data-testid="pair-code-input"
                value={pairingCode}
                onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                maxLength={6}
                placeholder="输入 6 位数字配对码"
                className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2.5 font-mono-code text-[15px] tracking-[0.35em] placeholder:tracking-normal placeholder:text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pair-host-label" className="text-xs font-semibold text-[#94a3b8]">
                  电脑备注名（可选）
                </label>
                <input
                  id="pair-host-label"
                  data-testid="pair-host-label-input"
                  value={hostLabel}
                  onChange={(e) => setHostLabel(e.target.value)}
                  placeholder="如：家里 Mac Studio"
                  className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2.5 text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="pair-device-name" className="text-xs font-semibold text-[#94a3b8]">
                  当前访问端名称
                </label>
                <input
                  id="pair-device-name"
                  data-testid="pair-device-name-input"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="My-iPhone-15 / Work-PC"
                  className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2.5 font-mono-code text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
                />
              </div>
            </div>

            {error && (
              <div
                data-testid="pair-error"
                className="rounded-lg border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-xs text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              data-testid="pair-submit-btn"
              disabled={submitting}
              className="w-full rounded-[11px] bg-[#38bdf8] py-3 px-4 text-sm font-bold text-[#06131f] hover:bg-sky-300 disabled:opacity-50 transition cursor-pointer"
            >
              {submitting ? '正在生成密钥并提交审批...' : '生成本地私钥并发起配对审批'}
            </button>
          </form>
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDecoded={handleQrDecoded}
      />
    </section>
  );
}
