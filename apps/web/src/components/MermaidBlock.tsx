import { useEffect, useMemo, useRef, useState } from 'react';
import { DiagramLightbox } from './DiagramLightbox.js';
import { parseMermaidMeta } from './markdown-utils.js';
import { getCachedMermaidSvg, renderMermaidSvg } from './mermaid-renderer.js';

interface MermaidBlockProps {
  code: string;
  isStreamingUnclosed?: boolean;
}

export function MermaidBlock({ code, isStreamingUnclosed = false }: MermaidBlockProps) {
  const meta = useMemo(() => parseMermaidMeta(code), [code]);
  const cachedInitial = useMemo(
    () => (isStreamingUnclosed ? undefined : getCachedMermaidSvg(code)),
    [code, isStreamingUnclosed],
  );
  const [svg, setSvg] = useState<string | null>(() => cachedInitial ?? null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'svg' | 'code'>('svg');
  const [copied, setCopied] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isStreamingUnclosed) {
      setSvg(null);
      setRenderError(null);
      return;
    }

    const hit = getCachedMermaidSvg(code);
    if (hit) {
      setSvg(hit);
      setRenderError(null);
      return;
    }

    let cancelled = false;
    setRenderError(null);
    void renderMermaidSvg(code).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setSvg(res.svg);
        setRenderError(null);
      } else {
        setSvg(null);
        setRenderError(res.error);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [code, isStreamingUnclosed]);

  useEffect(() => {
    if (stageRef.current && svg && viewMode === 'svg' && !isStreamingUnclosed) {
      stageRef.current.innerHTML = svg;
      const svgEl = stageRef.current.querySelector('svg');
      if (svgEl) {
        const vb = svgEl.viewBox?.baseVal;
        if (vb && vb.width > 380) {
          svgEl.style.minWidth = `${Math.min(Math.round(vb.width), 780)}px`;
        }
      }
    }
  }, [svg, viewMode, isStreamingUnclosed]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const showSourceMode = isStreamingUnclosed || Boolean(renderError) || viewMode === 'code';

  return (
    <div
      data-testid="mermaid-block"
      className="my-1.5 rounded-[12px] border border-[#233049] bg-[#0a0f18] overflow-hidden flex flex-col"
    >
      <div className="px-2.5 py-1.5 bg-[#0f1624] border-b border-[#1f293d] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`rounded-full px-1.5 py-[1px] text-[10px] font-semibold whitespace-nowrap shrink-0 ${
              renderError
                ? 'bg-amber-500/15 text-amber-400'
                : 'bg-sky-400/14 text-[#38bdf8]'
            }`}
          >
            {isStreamingUnclosed ? '接收图表代码' : renderError ? 'Mermaid 源码' : meta.tag}
          </span>
          <span className="text-[11.5px] font-semibold text-[#e2e8f0] truncate">
            {renderError ? '已自动降级为源码' : meta.title}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isStreamingUnclosed && !renderError && svg && (
            <>
              <button
                type="button"
                onClick={() => setViewMode('svg')}
                className={`rounded-[6px] border px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition ${
                  viewMode === 'svg'
                    ? 'border-[#38bdf8]/60 bg-sky-400/14 text-[#e0f2fe]'
                    : 'border-[#26334d] bg-[#121a2a] text-[#94a3b8]'
                }`}
              >
                图表
              </button>
              <button
                type="button"
                onClick={() => setViewMode('code')}
                className={`rounded-[6px] border px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer transition ${
                  viewMode === 'code'
                    ? 'border-[#38bdf8]/60 bg-sky-400/14 text-[#e0f2fe]'
                    : 'border-[#26334d] bg-[#121a2a] text-[#94a3b8]'
                }`}
              >
                源码
              </button>
              <button
                type="button"
                data-testid="mermaid-zoom-btn"
                onClick={() => setLightboxOpen(true)}
                className="rounded-[6px] border border-[#26334d] bg-[#121a2a] px-1.5 py-0.5 text-[10px] font-semibold text-[#94a3b8] hover:border-[#38bdf8]/60 hover:text-[#e0f2fe] cursor-pointer transition"
              >
                放大
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="rounded-[6px] border border-[#26334d] bg-[#121a2a] px-1.5 py-0.5 text-[10px] font-semibold text-[#94a3b8] hover:border-[#38bdf8]/60 hover:text-[#e0f2fe] cursor-pointer transition"
          >
            {copied ? '已复制 ✓' : '复制'}
          </button>
        </div>
      </div>

      {isStreamingUnclosed ? (
        <div className="p-2.5 bg-[#070a10] flex flex-col gap-2">
          <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[10.5px] text-[#7dd3fc]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#38bdf8] animate-pulse" />
            <span>流式接收中，代码块闭合后自动渲染图表...</span>
          </span>
          <pre className="m-0 overflow-x-auto font-mono-code text-[11.5px] leading-[1.55] text-[#cbd5e1]">
            <code>{code}</code>
          </pre>
        </div>
      ) : renderError ? (
        <div className="flex flex-col">
          <div
            data-testid="mermaid-fallback-banner"
            className="px-2.5 py-1.5 bg-amber-500/10 border-b border-amber-500/20 text-[11px] text-amber-300"
          >
            该图表语法冲突或内容被截断，已保留源码供查看
          </div>
          <pre className="m-0 p-2.5 bg-[#070a10] overflow-x-auto font-mono-code text-[11.5px] leading-[1.55] text-[#e2e8f0]">
            <code>{code}</code>
          </pre>
        </div>
      ) : showSourceMode ? (
        <pre className="m-0 p-2.5 bg-[#070a10] overflow-x-auto font-mono-code text-[11.5px] leading-[1.55] text-[#e2e8f0]">
          <code>{code}</code>
        </pre>
      ) : svg ? (
        <div className="relative bg-[#090d16]">
          <div
            ref={stageRef}
            onClick={() => setLightboxOpen(true)}
            className="mermaid-stage p-3 overflow-x-auto cursor-zoom-in"
          />
          <span className="pointer-events-none absolute right-2 bottom-1.5 rounded-full border border-[#1f293d] bg-[#0b0e14]/85 px-1.5 py-[1px] text-[9.5px] text-[#64748b]">
            点击放大
          </span>
        </div>
      ) : (
        <div className="p-4 flex items-center justify-center gap-2 text-xs text-[#94a3b8]">
          <span className="w-2 h-2 rounded-full bg-[#38bdf8] animate-pulse" />
          <span>正在绘制矢量图表...</span>
        </div>
      )}

      {svg && (
        <DiagramLightbox
          open={lightboxOpen}
          title={meta.title}
          svg={svg}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  );
}
