import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { SlashCommandItem } from '@pocket-agent/shared';
import type { QuickPhrase } from '../stores/quick-phrases-store.js';

const TERMINAL_QUICK_KEYS: { label: string; data: string; primary?: boolean }[] = [
  { label: '↑', data: '\x1b[A' },
  { label: '↓', data: '\x1b[B' },
  { label: 'Enter', data: '\r', primary: true },
  { label: 'Esc', data: '\x1b' },
  { label: 'Tab', data: '\t' },
  { label: 'y', data: 'y\r' },
  { label: 'n', data: 'n\r' },
];

interface ConsoleComposerProps {
  viewMode: 'stream' | 'terminal';
  agentName: string;
  inputText: string;
  isGenerating: boolean;
  slashCommands: SlashCommandItem[];
  quickPhrases: QuickPhrase[];
  onChangeInput: (val: string) => void;
  onSubmit: (e: FormEvent) => void;
  onDirectSend: (text: string) => void;
  onStopGenerating: () => void;
  onSendSigint: () => void;
  onSendRaw: (data: string) => void;
  onOpenPhraseEditor: () => void;
}

export function ConsoleComposer({
  viewMode,
  agentName,
  inputText,
  isGenerating,
  slashCommands,
  quickPhrases,
  onChangeInput,
  onSubmit,
  onDirectSend,
  onStopGenerating,
  onSendSigint,
  onSendRaw,
  onOpenPhraseEditor,
}: ConsoleComposerProps) {
  const [slashOpen, setSlashOpen] = useState(false);
  const [phraseDrawerOpen, setPhraseDrawerOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2200);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (viewMode !== 'stream') {
      if (slashOpen) setSlashOpen(false);
      if (phraseDrawerOpen) setPhraseDrawerOpen(false);
    }
  }, [viewMode, slashOpen, phraseDrawerOpen]);

  const filteredSlashCommands = useMemo(() => {
    const q = inputText.trim().toLowerCase();
    if (!q.startsWith('/') || q.length <= 1) return slashCommands;
    return slashCommands.filter(
      (item) =>
        item.command.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q.slice(1)),
    );
  }, [slashCommands, inputText]);

  const hasText = inputText.trim().length > 0;
  const showStopButton = viewMode === 'stream' && isGenerating && !hasText;

  const toggleSlashOpen = (force?: boolean) => {
    const next = typeof force === 'boolean' ? force : !slashOpen;
    if (next) setPhraseDrawerOpen(false);
    setSlashOpen(next);
  };

  const togglePhraseDrawer = (force?: boolean) => {
    const next = typeof force === 'boolean' ? force : !phraseDrawerOpen;
    if (next) setSlashOpen(false);
    setPhraseDrawerOpen(next);
  };

  const handleInputChange = (val: string) => {
    onChangeInput(val);
    if (viewMode === 'stream') {
      if (val.startsWith('/') && !val.includes(' ')) {
        setPhraseDrawerOpen(false);
        setSlashOpen(true);
      } else if (slashOpen) {
        setSlashOpen(false);
      }
    }
  };

  const handleSelectSlashCommand = (cmd: string) => {
    setSlashOpen(false);
    const nextVal = `${cmd} `;
    onChangeInput(nextVal);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextVal.length, nextVal.length);
    });
  };

  const handleTriggerPhrase = (phrase: QuickPhrase) => {
    setSlashOpen(false);
    setPhraseDrawerOpen(false);
    if (phrase.mode === 'send') {
      onDirectSend(phrase.value);
      showToast(`已直发：${phrase.label}`);
      return;
    }
    onChangeInput(phrase.value);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(phrase.value.length, phrase.value.length);
    });
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (showStopButton) {
      onStopGenerating();
      showToast('已停止当前回复（保留会话，未结束托管）');
      return;
    }
    setSlashOpen(false);
    setPhraseDrawerOpen(false);
    onSubmit(e);
  };

  return (
    <div className="relative bg-gradient-to-t from-[#080b10] via-[#0b0e14]/96 to-transparent px-3 pt-1.5 pb-4 flex flex-col gap-2 shrink-0">
      {toastMsg && (
        <div
          data-testid="composer-toast"
          className="pointer-events-none absolute left-1/2 -top-10 -translate-x-1/2 z-40 rounded-full border border-sky-400/35 bg-[#0f172a]/95 px-3.5 py-1.5 text-[11.5px] font-medium text-[#f1f5f9] whitespace-nowrap shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-md"
        >
          {toastMsg}
        </div>
      )}

      {viewMode === 'stream' && slashOpen && (
        <div
          data-testid="slash-popover"
          className="absolute left-3 right-3 bottom-[calc(100%+2px)] z-30 rounded-[18px] border border-white/[0.12] bg-[#0e1422]/97 p-2.5 shadow-[0_-16px_42px_rgba(0,0,0,0.68)] backdrop-blur-xl flex flex-col gap-1.5"
        >
          <div className="flex items-center justify-between px-1.5 pb-1.5 border-b border-white/[0.07]">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[#f1f5f9] min-w-0">
              <span className="w-4.5 h-4.5 rounded-md bg-sky-400/15 text-[#38bdf8] font-mono-code text-[11px] font-bold grid place-items-center shrink-0">
                /
              </span>
              <span className="truncate">{agentName} · 斜杠指令</span>
              <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-[#94a3b8] shrink-0">
                {filteredSlashCommands.length} 条
              </span>
            </span>
            <button
              type="button"
              onClick={() => setSlashOpen(false)}
              aria-label="关闭斜杠命令列表"
              className="w-6 h-6 rounded-lg text-[#94a3b8] hover:text-[#f1f5f9] hover:bg-white/[0.07] grid place-items-center cursor-pointer transition shrink-0"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="flex flex-col gap-0.5 max-h-[236px] overflow-y-auto no-scrollbar">
            {filteredSlashCommands.length === 0 ? (
              <div className="py-3 text-center text-[11.5px] text-[#64748b]">
                无匹配的斜杠指令，可直接按发送
              </div>
            ) : (
              filteredSlashCommands.map((item) => (
                <button
                  key={item.command}
                  type="button"
                  data-testid={`slash-item-${item.command.slice(1)}`}
                  onClick={() => handleSelectSlashCommand(item.command)}
                  className="flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-[11px] border border-transparent hover:border-sky-400/25 hover:bg-sky-400/[0.08] text-left cursor-pointer transition"
                >
                  <span className="min-w-0 flex flex-col gap-0.5">
                    <span className="font-mono-code text-[12.5px] font-semibold text-[#38bdf8]">
                      {item.command}
                    </span>
                    <span className="text-[11px] text-[#94a3b8] truncate">{item.description}</span>
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {item.source === 'custom' && (
                      <span className="rounded-full border border-violet-400/30 bg-violet-400/12 px-2 py-0.5 text-[10px] font-medium text-violet-300 whitespace-nowrap">
                        自定义
                      </span>
                    )}
                    {item.interactive && (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-300 whitespace-nowrap">
                        终端选择
                      </span>
                    )}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {viewMode === 'stream' && phraseDrawerOpen && (
        <div
          data-testid="phrase-drawer"
          className="absolute left-3 right-3 bottom-[calc(100%+2px)] z-30 rounded-[18px] border border-white/[0.12] bg-[#0f1523]/97 p-3 shadow-[0_-14px_38px_rgba(0,0,0,0.65)] backdrop-blur-xl flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#e2e8f0]">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z" />
              </svg>
              <span>常用快捷短语</span>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="phrase-edit-btn"
                onClick={() => {
                  setPhraseDrawerOpen(false);
                  onOpenPhraseEditor();
                }}
                className="rounded-full bg-sky-400/12 hover:bg-sky-400/20 px-2.5 py-1 text-[11px] font-semibold text-[#38bdf8] cursor-pointer transition"
              >
                管理 / 新增
              </button>
              <button
                type="button"
                aria-label="关闭快捷短语面板"
                onClick={() => setPhraseDrawerOpen(false)}
                className="w-6 h-6 rounded-lg text-[#94a3b8] hover:text-[#f1f5f9] hover:bg-white/[0.07] grid place-items-center cursor-pointer transition"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {quickPhrases.length === 0 ? (
            <div className="py-4 text-center text-[11.5px] text-[#64748b]">
              暂无常用短语，点右上角「管理 / 新增」创建
            </div>
          ) : (
            <div
              data-testid="phrase-chips-bar"
              className="grid grid-cols-2 gap-2 max-h-[224px] overflow-y-auto no-scrollbar"
            >
              {quickPhrases.map((phrase) => (
                <button
                  key={phrase.id}
                  type="button"
                  title={phrase.value}
                  onClick={() => handleTriggerPhrase(phrase)}
                  className="min-w-0 overflow-hidden rounded-[13px] border border-white/[0.08] bg-white/[0.04] hover:border-sky-400/35 hover:bg-sky-400/[0.10] active:scale-[0.98] px-2.5 py-2 text-left flex flex-col gap-1 cursor-pointer transition"
                >
                  <span className="flex items-center justify-between gap-1.5 min-w-0">
                    <span className="text-[12px] font-semibold text-[#f1f5f9] truncate">
                      {phrase.label}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold shrink-0 ${
                        phrase.mode === 'send'
                          ? 'bg-sky-400/15 text-[#38bdf8]'
                          : 'bg-white/[0.07] text-[#94a3b8]'
                      }`}
                    >
                      {phrase.mode === 'send' ? '直发' : '填入'}
                    </span>
                  </span>
                  <span className="text-[10.5px] text-[#64748b] truncate">{phrase.value}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {viewMode === 'terminal' && (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            data-testid="term-key-ctrl-c"
            onClick={onSendSigint}
            className="rounded-full border border-rose-500/35 bg-rose-500/15 px-2.5 py-1 font-mono-code text-[11px] text-rose-400 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ctrl+C
          </button>
          {TERMINAL_QUICK_KEYS.map((k) => (
            <button
              key={k.label}
              type="button"
              data-testid={`term-key-${k.label}`}
              onClick={() => onSendRaw(k.data)}
              className={`rounded-[8px] border px-2.5 py-1 font-mono-code text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                k.primary
                  ? 'border-sky-400/45 bg-sky-400/15 text-[#38bdf8]'
                  : 'border-white/[0.10] bg-white/[0.04] text-[#f1f5f9]'
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}

      {viewMode === 'stream' ? (
        <form
          onSubmit={handleFormSubmit}
          className="rounded-[22px] border border-white/[0.12] bg-[#131926]/96 shadow-[0_14px_36px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl flex flex-col focus-within:border-sky-400/45 focus-within:shadow-[0_0_0_3px_rgba(56,189,248,0.10),0_14px_36px_rgba(0,0,0,0.55)] transition"
        >
          <input
            ref={inputRef}
            data-testid="cmd-input"
            value={inputText}
            onChange={(e) => handleInputChange(e.target.value)}
            placeholder={
              showStopButton
                ? 'Agent 正在回复，点右下角 ⏹ 可停止当前输出...'
                : `向 ${agentName} 发送指令或回复...`
            }
            className="w-full bg-transparent px-4 pt-3 pb-1.5 text-[14.5px] leading-[1.45] text-[#f8fafc] placeholder:text-[#64748b] outline-none"
          />
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1 pb-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="slash-trigger-btn"
                title="当前 CLI 斜杠指令"
                onClick={() => toggleSlashOpen()}
                className={`inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-full border text-[11.5px] font-semibold cursor-pointer transition ${
                  slashOpen
                    ? 'border-sky-400/45 bg-sky-400/20 text-[#e0f2fe]'
                    : 'border-sky-400/22 bg-sky-400/10 text-[#38bdf8] hover:bg-sky-400/16'
                }`}
              >
                <span className="font-mono-code font-extrabold">/</span>
                <span>指令</span>
              </button>
              <button
                type="button"
                data-testid="phrase-drawer-btn"
                title="展开常用快捷短语"
                onClick={() => togglePhraseDrawer()}
                className={`inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-full border text-[11.5px] font-semibold cursor-pointer transition ${
                  phraseDrawerOpen
                    ? 'border-sky-400/45 bg-sky-400/20 text-[#e0f2fe]'
                    : 'border-white/[0.08] bg-white/[0.045] text-[#cbd5e1] hover:bg-white/[0.09] hover:text-[#f8fafc]'
                }`}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z" />
                </svg>
                <span>短语</span>
              </button>
            </div>
            <div className="flex items-center gap-2">
              {isGenerating && (
                <span
                  data-testid="generating-stop-hint"
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-400 whitespace-nowrap"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                  <span>生成中</span>
                </span>
              )}
              <button
                type="submit"
                data-testid={showStopButton ? 'cmd-stop-btn' : 'cmd-send-btn'}
                title={showStopButton ? '停止当前生成（保留会话，不结束托管）' : '发送指令'}
                className={`w-[34px] h-[34px] rounded-full grid place-items-center shrink-0 cursor-pointer transition ${
                  showStopButton
                    ? 'bg-gradient-to-br from-rose-500 to-rose-600 text-white shadow-[0_0_0_3px_rgba(244,63,94,0.22)] hover:from-rose-400 hover:to-rose-500'
                    : hasText
                      ? 'bg-gradient-to-br from-sky-400 to-cyan-500 text-[#04121f] shadow-[0_3px_12px_rgba(56,189,248,0.36)] hover:from-sky-300 hover:to-cyan-400'
                      : 'bg-white/[0.08] text-[#94a3b8] hover:bg-sky-400/20 hover:text-[#38bdf8]'
                }`}
              >
                {showStopButton ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="5" y="5" width="14" height="14" rx="2.5" />
                  </svg>
                ) : (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 19V5M5 12l7-7 7 7" />
                  </svg>
                )}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <form
          onSubmit={handleFormSubmit}
          className="flex items-center gap-1.5 rounded-[18px] border border-white/[0.12] bg-[#131926]/96 p-1.5 shadow-[0_10px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.05)] focus-within:border-sky-400/45 transition"
        >
          <input
            ref={inputRef}
            data-testid="cmd-input"
            value={inputText}
            onChange={(e) => handleInputChange(e.target.value)}
            placeholder={`向 ${agentName} 终端发送输入...`}
            className="flex-1 min-w-0 bg-transparent px-2.5 py-1.5 text-[14px] text-[#f8fafc] placeholder:text-[#64748b] outline-none"
          />
          <button
            type="submit"
            data-testid="cmd-send-btn"
            title="发送指令"
            className={`w-[34px] h-[34px] rounded-full grid place-items-center shrink-0 cursor-pointer transition ${
              hasText
                ? 'bg-gradient-to-br from-sky-400 to-cyan-500 text-[#04121f] shadow-[0_3px_12px_rgba(56,189,248,0.36)]'
                : 'bg-white/[0.08] text-[#94a3b8] hover:bg-sky-400/20 hover:text-[#38bdf8]'
            }`}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 19V5M5 12l7-7 7 7" />
            </svg>
          </button>
        </form>
      )}
    </div>
  );
}
