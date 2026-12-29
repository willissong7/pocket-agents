import type { FileSessionContext } from '@pocket-agent/shared';
import { MarkdownContent } from '../MarkdownContent.js';
import { CodeFileView } from './CodeFileView.js';

interface MarkdownFileViewProps {
  textContent: string;
  resolvedPath: string;
  sessionContext: FileSessionContext;
  mode: 'preview' | 'source';
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onCopyContent: () => void;
}

export function MarkdownFileView({
  textContent,
  resolvedPath,
  sessionContext,
  mode,
  hasMore,
  loadingMore,
  onLoadMore,
  onCopyContent,
}: MarkdownFileViewProps) {
  if (mode === 'source') {
    return (
      <CodeFileView
        textContent={textContent}
        language="markdown"
        wrapped={true}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        onCopyCode={onCopyContent}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="markdown-file-view">
      <div className="rounded-2xl border border-[#1f293d] bg-[#121722] p-4">
        <MarkdownContent
          content={textContent}
          fileContext={sessionContext}
          baseFilePath={resolvedPath}
        />
      </div>

      {hasMore && onLoadMore && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-400/25 bg-sky-400/8 px-3 py-2 text-[11.5px] text-sky-200">
          <span>文档较长，当前仅渲染前段内容</span>
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="shrink-0 h-8 px-3 rounded-lg border border-sky-400/45 bg-sky-400/16 text-[11px] font-bold text-sky-100 hover:bg-sky-400/25 disabled:opacity-50 cursor-pointer"
          >
            {loadingMore ? '加载中...' : '加载更多内容'}
          </button>
        </div>
      )}
    </div>
  );
}
