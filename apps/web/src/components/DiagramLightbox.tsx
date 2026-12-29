import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface DiagramLightboxProps {
  open: boolean;
  title: string;
  svg: string;
  onClose: () => void;
}

export function DiagramLightbox({ open, title, svg, onClose }: DiagramLightboxProps) {
  const [scale, setScale] = useState(1.15);
  const innerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setScale(1.15);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '+' || e.key === '=') setScale((s) => Math.min(3, +(s + 0.2).toFixed(2)));
      else if (e.key === '-' || e.key === '_') setScale((s) => Math.max(0.5, +(s - 0.2).toFixed(2)));
      else if (e.key === '0') setScale(1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !innerRef.current) return;
    innerRef.current.innerHTML = svg;
    const svgEl = innerRef.current.querySelector('svg');
    if (svgEl) {
      svgEl.style.maxWidth = 'none';
      svgEl.style.height = 'auto';
      svgEl.style.display = 'block';
    }
  }, [open, svg]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-testid="diagram-lightbox"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#04060b]/94 backdrop-blur-md flex flex-col"
    >
      <div className="px-4 py-3 border-b border-[#1f293d] flex items-center justify-between gap-2 shrink-0">
        <span className="text-[13px] font-bold text-[#f8fafc] truncate">{title}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-label="缩小图表"
            onClick={() => setScale((s) => Math.max(0.5, +(s - 0.2).toFixed(2)))}
            className="h-7 min-w-7 px-2 rounded-lg border border-[#2d3b55] bg-[#121722] text-xs font-semibold text-[#e2e8f0] hover:border-[#38bdf8] cursor-pointer"
          >
            −
          </button>
          <button
            type="button"
            aria-label="重置缩放"
            onClick={() => setScale(1)}
            className="h-7 px-2 rounded-lg border border-[#2d3b55] bg-[#121722] font-mono-code text-[11px] font-semibold text-[#cbd5e1] hover:border-[#38bdf8] cursor-pointer"
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大图表"
            onClick={() => setScale((s) => Math.min(3, +(s + 0.2).toFixed(2)))}
            className="h-7 min-w-7 px-2 rounded-lg border border-[#2d3b55] bg-[#121722] text-xs font-semibold text-[#e2e8f0] hover:border-[#38bdf8] cursor-pointer"
          >
            +
          </button>
          <button
            type="button"
            aria-label="关闭大图预览"
            data-testid="diagram-lightbox-close"
            onClick={onClose}
            className="h-7 min-w-7 px-2 rounded-lg border border-[#2d3b55] bg-[#121722] text-xs font-semibold text-[#e2e8f0] hover:border-rose-400/60 cursor-pointer"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto p-5 flex items-center justify-center">
        <div
          ref={innerRef}
          style={{ transform: `scale(${scale})`, transformOrigin: 'center center' }}
          className="transition-transform duration-150 ease-out"
        />
      </div>

      <div className="px-4 py-2.5 border-t border-[#182030] text-center text-[11px] text-[#64748b] shrink-0">
        支持按钮缩放与滑动查看，点击空白处或右上角关闭
      </div>
    </div>,
    document.body,
  );
}
