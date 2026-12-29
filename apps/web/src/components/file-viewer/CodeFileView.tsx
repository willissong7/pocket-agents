import { useEffect, useMemo, useRef, useState } from 'react';
import { splitHighlightedHtmlLines } from '../../lib/file-link-detector.js';
import { highlightCodeAsync } from '../code-highlight.js';

interface CodeFileViewProps {
  textContent: string;
  language?: string;
  startLineNumber?: number;
  lineStart?: number;
  lineEnd?: number;
  truncated?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  wrapped: boolean;
  onLoadMore?: () => void;
  onCopyCode: () => void;
}

const MAX_HIGHLIGHT_CHARS = 180_000;

export function CodeFileView({
  textContent,
  language,
  startLineNumber = 1,
  lineStart,
  lineEnd,
  truncated,
  hasMore,
  loadingMore,
  wrapped,
  onLoadMore,
  onCopyCode,
}: CodeFileViewProps) {
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const firstHighlightedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHighlightedHtml(null);
    if (!language || textContent.length > MAX_HIGHLIGHT_CHARS) return;

    let cancelled = false;
    void highlightCodeAsync(textContent, language).then((html) => {
      if (!cancelled && html) {
        setHighlightedHtml(html);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [textContent, language]);

  const rawLines = useMemo(() => {
    const split = textContent.split('\n');
    if (split.length > 1 && split[split.length - 1] === '') {
      split.pop();
    }
    return split;
  }, [textContent]);

  const htmlLines = useMemo(() => {
    if (!highlightedHtml) return null;
    const split = splitHighlightedHtmlLines(highlightedHtml);
    if (split.length > 1 && split[split.length - 1] === '') {
      split.pop();
    }
    return split;
  }, [highlightedHtml]);

  const effectiveEnd = lineStart !== undefined ? (lineEnd ?? lineStart) : undefined;

  useEffect(() => {
    if (lineStart !== undefined && firstHighlightedRef.current) {
      firstHighlightedRef.current.scrollIntoView({ block: 'center' });
    }
  }, [lineStart, textContent]);

  return (
    <div className="flex flex-col gap-2.5" data-testid="code-file-view">
      {(lineStart !== undefined || truncated) && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/25 bg-sky-400/8 px-3 py-2 text-[11.5px] text-sky-200">
          <span>
            {lineStart !== undefined
              ? `定位至 ${effectiveEnd && effectiveEnd > lineStart ? `L${lineStart}–L${effectiveEnd}` : `L${lineStart}`}`
              : `大文件局部预览（从第 ${startLineNumber} 行起）`}
          </span>
          <button
            type="button"
            onClick={onCopyCode}
            className="shrink-0 h-7 px-2.5 rounded-lg border border-sky-400/45 bg-sky-400/15 text-[11px] font-bold text-sky-100 hover:bg-sky-400/25 cursor-pointer"
          >
            复制代码
          </button>
        </div>
      )}

      <div className="rounded-xl border border-[#1f293d] bg-[#070a10] overflow-x-auto font-mono-code text-[11.5px] leading-[1.65]">
        {rawLines.map((plainLine, idx) => {
          const lineNo = startLineNumber + idx;
          const isHighlighted =
            lineStart !== undefined &&
            effectiveEnd !== undefined &&
            lineNo >= lineStart &&
            lineNo <= effectiveEnd;
          const isFirstTarget = lineStart !== undefined && lineNo === lineStart;
          const htmlLine = htmlLines?.[idx];

          return (
            <div
              key={lineNo}
              ref={isFirstTarget ? firstHighlightedRef : undefined}
              data-line-number={lineNo}
              data-highlighted={isHighlighted ? 'true' : 'false'}
              className={`flex items-start pr-3 border-l-2 ${
                wrapped ? 'w-full' : 'min-w-full w-max'
              } ${
                isHighlighted
                  ? 'bg-sky-400/16 border-sky-400'
                  : 'border-transparent hover:bg-white/[0.025]'
              }`}
            >
              <span
                className={`w-11 shrink-0 select-none text-right pr-2.5 pl-1.5 ${
                  isHighlighted ? 'text-sky-300 font-bold' : 'text-[#475569]'
                }`}
              >
                {lineNo}
              </span>
              {htmlLine !== undefined ? (
                <span
                  className={`hljs flex-1 text-[#e2e8f0] ${
                    wrapped ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                  }`}
                  // highlight.js escapes HTML entities in user source before wrapping hljs spans
                  dangerouslySetInnerHTML={{ __html: htmlLine || ' ' }}
                />
              ) : (
                <span
                  className={`flex-1 text-[#e2e8f0] ${
                    wrapped ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                  }`}
                >
                  {plainLine || ' '}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {hasMore && onLoadMore && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/25 bg-sky-400/8 px-3 py-2 text-[11.5px] text-sky-200">
          <span>文件较长，已截断后续内容</span>
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="shrink-0 h-8 px-3 rounded-lg border border-sky-400/45 bg-sky-400/16 text-[11px] font-bold text-sky-100 hover:bg-sky-400/25 disabled:opacity-50 cursor-pointer"
          >
            {loadingMore ? '加载中...' : '加载下一段'}
          </button>
        </div>
      )}
    </div>
  );
}
