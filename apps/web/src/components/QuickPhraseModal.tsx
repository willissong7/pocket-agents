import { useState } from 'react';
import type { QuickPhrase } from '../stores/quick-phrases-store.js';

interface QuickPhraseModalProps {
  open: boolean;
  phrases: QuickPhrase[];
  onClose: () => void;
  onAdd: (phrase: Omit<QuickPhrase, 'id'>) => void;
  onToggleMode: (id: string) => void;
  onDelete: (id: string) => void;
  onResetDefaults: () => void;
}

export function QuickPhraseModal({
  open,
  phrases,
  onClose,
  onAdd,
  onToggleMode,
  onDelete,
  onResetDefaults,
}: QuickPhraseModalProps) {
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  const [directSend, setDirectSend] = useState(true);

  if (!open) return null;

  const handleAdd = () => {
    const trimmedLabel = label.trim();
    if (!trimmedLabel) return;
    const trimmedValue = value.trim() || trimmedLabel;
    onAdd({
      label: trimmedLabel,
      value: trimmedValue,
      mode: directSend ? 'send' : 'fill',
    });
    setLabel('');
    setValue('');
  };

  return (
    <div
      data-testid="phrase-editor-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 flex items-end justify-center bg-[#03050a]/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-[460px] max-h-[84vh] bg-[#121722] border-t border-x border-[#2d3b55] rounded-t-[22px] px-4 pt-2.5 pb-6 flex flex-col gap-3 overflow-y-auto shadow-[0_-18px_48px_rgba(0,0,0,0.65)]">
        <div className="w-9 h-1 rounded-full bg-[#2d3b55] mx-auto shrink-0" />

        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-[#f1f5f9]">管理自定义快捷短语</h2>
            <p className="text-[11px] text-[#94a3b8]">
              本地持久保存 · 点右侧标签可切换「点击直发 / 填入输入框」
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭快捷短语管理"
            className="w-8 h-8 rounded-[10px] border border-[#1f293d] bg-[#0b0e14] text-[#f1f5f9] grid place-items-center cursor-pointer shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-2 max-h-[240px] overflow-y-auto">
          {phrases.length === 0 ? (
            <div className="text-xs text-[#64748b] text-center py-4">
              当前没有快捷短语，可在下方新增或恢复默认
            </div>
          ) : (
            phrases.map((item) => (
              <div
                key={item.id}
                data-testid={`phrase-editor-item-${item.id}`}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border border-[#1f293d] bg-[#0b0e14]/85"
              >
                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                  <div className="text-[12.5px] font-semibold text-[#f1f5f9] truncate">
                    {item.label}
                  </div>
                  <div className="text-[11px] text-[#64748b] truncate">{item.value}</div>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleMode(item.id)}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer ${
                    item.mode === 'send'
                      ? 'bg-sky-400/15 text-[#38bdf8] border-sky-400/35'
                      : 'bg-slate-400/12 text-[#94a3b8] border-slate-400/30'
                  }`}
                >
                  {item.mode === 'send' ? '点击直发 ↗' : '填入输入框'}
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(item.id)}
                  aria-label={`删除 ${item.label}`}
                  className="w-6.5 h-6.5 rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-400 grid place-items-center text-xs shrink-0 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-col gap-2 p-2.5 rounded-xl border border-dashed border-[#2d3b55] bg-[#182030]/45">
          <div className="text-[11.5px] font-bold text-[#94a3b8]">＋ 添加新快捷短语</div>
          <input
            data-testid="phrase-new-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="短标签（如：重编安装）"
            className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2 text-xs text-[#f1f5f9] placeholder:text-[#64748b] outline-none focus:border-[#38bdf8]"
          />
          <input
            data-testid="phrase-new-value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="实际发送内容（如：本地重编打包并全局安装）"
            className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2 text-xs text-[#f1f5f9] placeholder:text-[#64748b] outline-none focus:border-[#38bdf8]"
          />
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#94a3b8] cursor-pointer">
              <input
                type="checkbox"
                checked={directSend}
                onChange={(e) => setDirectSend(e.target.checked)}
                className="accent-[#38bdf8]"
              />
              <span>点击直发（取消则填入输入框）</span>
            </label>
            <button
              type="button"
              data-testid="phrase-add-btn"
              disabled={!label.trim()}
              onClick={handleAdd}
              className="rounded-[9px] bg-[#38bdf8] px-3.5 py-1.5 text-xs font-bold text-[#06131f] hover:bg-sky-300 disabled:opacity-45 cursor-pointer"
            >
              添加
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between pt-0.5">
          <button
            type="button"
            data-testid="phrase-reset-btn"
            onClick={onResetDefaults}
            className="rounded-[10px] border border-[#1f293d] bg-[#0b0e14]/75 px-3 py-1.5 text-xs font-semibold text-[#94a3b8] hover:text-[#f1f5f9] hover:border-[#2d3b55] cursor-pointer"
          >
            恢复默认预置
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[10px] bg-[#38bdf8] px-4 py-1.5 text-xs font-bold text-[#06131f] hover:bg-sky-300 cursor-pointer"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
