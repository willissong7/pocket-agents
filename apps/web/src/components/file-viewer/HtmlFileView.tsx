import { useEffect, useRef, useState } from 'react';
import { CodeFileView } from './CodeFileView.js';

type HtmlViewportMode = 'fit' | 'pan' | 'responsive';

const VIRTUAL_DESKTOP_WIDTH = 1280;

interface HtmlFileViewProps {
  fileName: string;
  textContent: string;
  mode: 'preview' | 'source';
  wrapped?: boolean;
  truncated?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onCopyContent: () => void;
}

/**
 * 远程 HTML 文件双模阅读器：
 * - 预览模式提供「全景缩放 (1280px) / 原尺横滑 (1280px 1:1) / 屏幕自适」三种视口，
 *   确保包含桌面侧边总控台或固定宽度的 HTML 页面在手机与窄抽屉内也能完整展现；
 * - 使用无 allow-same-origin 的隔离沙盒 iframe（支持脚本/表单交互且隔绝主站凭据）；
 * - 源码模式复用高亮代码阅读器，支持换行切换与大文件分段加载。
 */
export function HtmlFileView({
  fileName,
  textContent,
  mode,
  wrapped = false,
  truncated,
  hasMore,
  loadingMore,
  onLoadMore,
  onCopyContent,
}: HtmlFileViewProps) {
  const [viewportMode, setViewportMode] = useState<HtmlViewportMode>('fit');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 360,
    height: 540,
  });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w > 0 && h > 0) {
        setStageSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  if (mode === 'source') {
    return (
      <CodeFileView
        textContent={textContent}
        language="xml"
        wrapped={wrapped}
        truncated={truncated}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        onCopyCode={onCopyContent}
      />
    );
  }

  const fitScale = Math.min(1, stageSize.width / VIRTUAL_DESKTOP_WIDTH);
  const scaledHeight = Math.max(stageSize.height, Math.round(stageSize.height / fitScale));

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2" data-testid="html-file-view">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div
          data-testid="html-viewport-switcher"
          className="inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5"
        >
          <button
            type="button"
            data-testid="html-vp-fit"
            onClick={() => setViewportMode('fit')}
            className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
              viewportMode === 'fit' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
            }`}
          >
            全景缩放
          </button>
          <button
            type="button"
            data-testid="html-vp-pan"
            onClick={() => setViewportMode('pan')}
            className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
              viewportMode === 'pan' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
            }`}
          >
            原尺横滑
          </button>
          <button
            type="button"
            data-testid="html-vp-responsive"
            onClick={() => setViewportMode('responsive')}
            className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
              viewportMode === 'responsive' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
            }`}
          >
            屏幕自适
          </button>
        </div>

        <span className="font-mono-code text-[10.5px] text-[#64748b]">
          {viewportMode === 'fit'
            ? `${VIRTUAL_DESKTOP_WIDTH}px · ${Math.round(fitScale * 100)}%`
            : viewportMode === 'pan'
              ? `${VIRTUAL_DESKTOP_WIDTH}px · 100%`
              : `${stageSize.width}px · 100%`}
        </span>
      </div>

      {(truncated || hasMore) && (
        <div className="shrink-0 flex items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[11.5px] text-amber-200">
          <span>HTML 文件超过单次预览上限（256 KB），当前仅渲染前段内容；可切至「源码」查看分段</span>
          {hasMore && onLoadMore && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="shrink-0 h-7 px-2.5 rounded-lg border border-amber-400/40 bg-amber-400/15 text-[11px] font-bold text-amber-100 hover:bg-amber-400/25 disabled:opacity-50 cursor-pointer"
            >
              {loadingMore ? '加载中...' : '追加片段'}
            </button>
          )}
        </div>
      )}

      <div
        ref={stageRef}
        className={`relative flex-1 min-h-[380px] rounded-2xl border border-[#1f293d] bg-[#080b11] shadow-inner ${
          viewportMode === 'pan' ? 'overflow-auto' : 'overflow-hidden'
        }`}
      >
        {viewportMode === 'fit' && (
          <iframe
            data-testid="html-file-preview"
            data-viewport-mode="fit"
            title={`HTML 预览 ${fileName}`}
            srcDoc={textContent}
            sandbox="allow-scripts allow-forms"
            style={{
              width: `${VIRTUAL_DESKTOP_WIDTH}px`,
              height: `${scaledHeight}px`,
              transform: `scale(${fitScale})`,
              transformOrigin: 'top left',
            }}
            className="block border-0 bg-white"
          />
        )}

        {viewportMode === 'pan' && (
          <iframe
            data-testid="html-file-preview"
            data-viewport-mode="pan"
            title={`HTML 预览 ${fileName}`}
            srcDoc={textContent}
            sandbox="allow-scripts allow-forms"
            style={{
              width: `${VIRTUAL_DESKTOP_WIDTH}px`,
              height: `${Math.max(stageSize.height, 900)}px`,
            }}
            className="block border-0 bg-white"
          />
        )}

        {viewportMode === 'responsive' && (
          <iframe
            data-testid="html-file-preview"
            data-viewport-mode="responsive"
            title={`HTML 预览 ${fileName}`}
            srcDoc={textContent}
            sandbox="allow-scripts allow-forms"
            className="block w-full h-full border-0 bg-white"
          />
        )}
      </div>
    </div>
  );
}
