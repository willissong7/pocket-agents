import { useEffect, useState } from 'react';
import { useOptionalFileViewer } from '../../stores/file-viewer-store.js';
import { extractDisplayName } from '../../lib/file-link-detector.js';
import { BinaryFallbackView } from './BinaryFallbackView.js';
import { CodeFileView } from './CodeFileView.js';
import { FileAccessErrorView } from './FileAccessErrorView.js';
import { HtmlFileView } from './HtmlFileView.js';
import { ImageFileView } from './ImageFileView.js';
import { MarkdownFileView } from './MarkdownFileView.js';

function formatSize(bytes?: number): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getChipLabel(viewerKind?: string, extension?: string, status?: string): {
  text: string;
  toneClass: string;
} {
  if (status === 'outside_whitelist' || status === 'too_large') {
    return {
      text: status === 'outside_whitelist' ? '未授权' : '过大',
      toneClass: 'bg-amber-500/20 text-amber-300',
    };
  }
  if (status === 'sensitive_blocked') {
    return { text: '受保护', toneClass: 'bg-rose-500/20 text-rose-300' };
  }
  if (status) {
    return { text: '异常', toneClass: 'bg-slate-500/20 text-slate-300' };
  }
  if (viewerKind === 'markdown') return { text: 'MD', toneClass: 'bg-sky-500/20 text-sky-300' };
  if (viewerKind === 'html') return { text: 'HTML', toneClass: 'bg-sky-500/20 text-sky-300' };
  if (viewerKind === 'svg') return { text: 'SVG', toneClass: 'bg-violet-500/20 text-violet-300' };
  if (viewerKind === 'image') return { text: 'IMG', toneClass: 'bg-violet-500/20 text-violet-300' };
  if (viewerKind === 'pdf') return { text: 'PDF', toneClass: 'bg-emerald-500/20 text-emerald-300' };
  const extTag = extension?.replace(/^\./, '').toUpperCase();
  return {
    text: extTag && extTag.length <= 5 ? extTag : 'TXT',
    toneClass: 'bg-sky-500/20 text-sky-300',
  };
}

export function FileViewerSheet() {
  const viewer = useOptionalFileViewer();
  const [mdMode, setMdMode] = useState<'preview' | 'source'>('preview');
  const [htmlMode, setHtmlMode] = useState<'preview' | 'source'>('preview');
  const [svgMode, setSvgMode] = useState<'render' | 'source'>('render');
  const [wrapped, setWrapped] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const active = viewer?.activeEntry ?? null;
  const entryId = active?.id;

  useEffect(() => {
    setMdMode('preview');
    setHtmlMode('preview');
    setSvgMode('render');
    setWrapped(false);
  }, [entryId]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 1800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!viewer || !active) return null;

  const copyText = (text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(
        () => setToast(label),
        () => setToast('复制失败，请手动选中复制'),
      );
      return;
    }
    setToast('当前环境不支持剪贴板写入');
  };

  const file = active.file;
  const titleName = file?.fileName ?? extractDisplayName(active.rawRef);
  const pathText =
    file?.resolvedPath ?? active.error?.resolvedPath ?? active.rawRef;
  const sizeLabel = formatSize(file?.sizeBytes);
  const chip = getChipLabel(file?.viewerKind, file?.extension, active.error?.status);
  const canGoBack = viewer.history.length > 1;

  return (
    <div
      data-testid="file-viewer-sheet"
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) viewer.closeViewer();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={`文件预览 ${titleName}`}
        className={`relative w-full h-dvh bg-[#0b0e14] md:border-l md:border-[#1f293d] flex flex-col shadow-2xl ${
          file?.viewerKind === 'html' ? 'md:max-w-[1140px]' : 'md:max-w-[780px]'
        }`}
      >
        <header className="shrink-0 border-b border-[#1f293d] bg-[#0f1420]/95 px-3 pb-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] flex flex-col gap-2">
          <div className="flex items-center gap-2">
            {canGoBack && (
              <button
                type="button"
                data-testid="file-viewer-back"
                onClick={viewer.popHistory}
                className="h-[34px] px-2.5 rounded-lg border border-[#1f293d] bg-[#121722] text-xs font-semibold text-[#f1f5f9] hover:border-sky-400/60 cursor-pointer shrink-0"
              >
                ← 返回
              </button>
            )}
            <div className="min-w-0 flex-1 flex items-center gap-2">
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono-code text-[10px] font-bold ${chip.toneClass}`}
              >
                {chip.text}
              </span>
              <span className="truncate text-[13.5px] font-bold text-[#f8fafc]">
                {titleName}
              </span>
            </div>

            {file?.textContent !== undefined && (
              <button
                type="button"
                onClick={() => copyText(file.textContent ?? '', '已复制文件内容')}
                className="hidden sm:inline-flex h-[34px] px-2.5 rounded-lg border border-[#1f293d] bg-[#121722] text-[11.5px] font-semibold text-[#cbd5e1] hover:border-sky-400/60 items-center cursor-pointer shrink-0"
              >
                复制内容
              </button>
            )}
            <button
              type="button"
              onClick={() => copyText(pathText, '已复制路径')}
              className="h-[34px] px-2.5 rounded-lg border border-[#1f293d] bg-[#121722] text-[11.5px] font-semibold text-[#f1f5f9] hover:border-sky-400/60 cursor-pointer shrink-0"
            >
              复制路径
            </button>
            <button
              type="button"
              data-testid="file-viewer-close"
              aria-label="关闭阅读器"
              onClick={viewer.closeViewer}
              className="h-[34px] w-[34px] rounded-lg border border-[#1f293d] bg-[#121722] text-sm font-bold text-[#cbd5e1] hover:border-sky-400/60 cursor-pointer shrink-0"
            >
              ✕
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 overflow-x-auto no-scrollbar whitespace-nowrap font-mono-code text-[10.5px] text-[#64748b] pr-2">
              {pathText}
              {sizeLabel ? ` · ${sizeLabel}` : ''}
            </div>

            {file?.viewerKind === 'markdown' && (
              <div className="shrink-0 inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
                <button
                  type="button"
                  onClick={() => setMdMode('preview')}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    mdMode === 'preview' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                  }`}
                >
                  预览
                </button>
                <button
                  type="button"
                  onClick={() => setMdMode('source')}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    mdMode === 'source' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                  }`}
                >
                  源码
                </button>
              </div>
            )}

            {file?.viewerKind === 'html' && (
              <div className="flex items-center gap-1.5 shrink-0">
                {htmlMode === 'source' && (
                  <div className="inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
                    <button
                      type="button"
                      onClick={() => setWrapped(false)}
                      className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                        !wrapped ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                      }`}
                    >
                      不换行
                    </button>
                    <button
                      type="button"
                      onClick={() => setWrapped(true)}
                      className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                        wrapped ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                      }`}
                    >
                      自动换行
                    </button>
                  </div>
                )}
                <div className="inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
                  <button
                    type="button"
                    data-testid="html-mode-preview"
                    onClick={() => setHtmlMode('preview')}
                    className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                      htmlMode === 'preview' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                    }`}
                  >
                    预览
                  </button>
                  <button
                    type="button"
                    data-testid="html-mode-source"
                    onClick={() => setHtmlMode('source')}
                    className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                      htmlMode === 'source' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                    }`}
                  >
                    源码
                  </button>
                </div>
              </div>
            )}

            {file?.viewerKind === 'svg' && (
              <div className="shrink-0 inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
                <button
                  type="button"
                  onClick={() => setSvgMode('render')}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    svgMode === 'render' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                  }`}
                >
                  渲染
                </button>
                <button
                  type="button"
                  onClick={() => setSvgMode('source')}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    svgMode === 'source' ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                  }`}
                >
                  源码
                </button>
              </div>
            )}

            {(file?.viewerKind === 'code' || file?.viewerKind === 'text') && (
              <div className="shrink-0 inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
                <button
                  type="button"
                  onClick={() => setWrapped(false)}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    !wrapped ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                  }`}
                >
                  不换行
                </button>
                <button
                  type="button"
                  onClick={() => setWrapped(true)}
                  className={`px-2 py-1 rounded-md text-[10.5px] font-semibold cursor-pointer ${
                    wrapped ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
                  }`}
                >
                  自动换行
                </button>
              </div>
            )}
          </div>
        </header>

        <div
          className={`flex-1 min-h-0 flex flex-col pb-[calc(0.75rem+env(safe-area-inset-bottom))] ${
            file?.viewerKind === 'html' && htmlMode === 'preview'
              ? 'overflow-hidden p-2'
              : 'overflow-y-auto p-3.5 pb-[calc(1rem+env(safe-area-inset-bottom))]'
          }`}
        >
          {active.loading && (
            <div className="my-auto flex flex-col items-center gap-2.5 text-xs text-[#94a3b8]">
              <div className="w-6 h-6 rounded-full border-2 border-sky-400/30 border-t-sky-400 animate-spin" />
              <span>正在从宿主机安全读取文件...</span>
            </div>
          )}

          {!active.loading && active.error && (
            <FileAccessErrorView
              rawRef={active.rawRef}
              resolvedPath={active.error.resolvedPath}
              status={active.error.status}
              reason={active.error.reason}
              suggestedAllowDir={active.error.suggestedAllowDir}
              onRecheck={() => void viewer.recheckCurrent()}
              onCopyText={copyText}
              onClose={viewer.closeViewer}
            />
          )}

          {!active.loading && !active.error && file && (
            <>
              {file.viewerKind === 'markdown' && (
                <MarkdownFileView
                  textContent={file.textContent ?? ''}
                  resolvedPath={file.resolvedPath}
                  sessionContext={active.sessionContext}
                  mode={mdMode}
                  hasMore={file.hasMore}
                  loadingMore={active.loadingMore}
                  onLoadMore={() => void viewer.loadNextChunk()}
                  onCopyContent={() => copyText(file.textContent ?? '', '已复制文档源码')}
                />
              )}

              {file.viewerKind === 'html' && (
                <HtmlFileView
                  fileName={file.fileName}
                  textContent={file.textContent ?? ''}
                  mode={htmlMode}
                  wrapped={wrapped}
                  truncated={file.truncated}
                  hasMore={file.hasMore}
                  loadingMore={active.loadingMore}
                  onLoadMore={() => void viewer.loadNextChunk()}
                  onCopyContent={() => copyText(file.textContent ?? '', '已复制 HTML 源码')}
                />
              )}

              {(file.viewerKind === 'code' || file.viewerKind === 'text') && (
                <CodeFileView
                  textContent={file.textContent ?? ''}
                  language={file.language}
                  startLineNumber={file.startLineNumber}
                  lineStart={file.lineStart}
                  lineEnd={file.lineEnd}
                  truncated={file.truncated}
                  hasMore={file.hasMore}
                  loadingMore={active.loadingMore}
                  wrapped={wrapped}
                  onLoadMore={() => void viewer.loadNextChunk()}
                  onCopyCode={() => copyText(file.textContent ?? '', '已复制文件内容')}
                />
              )}

              {(file.viewerKind === 'image' || file.viewerKind === 'svg') && (
                <ImageFileView
                  fileName={file.fileName}
                  mimeType={file.mimeType}
                  base64Content={file.base64Content}
                  textContent={file.textContent}
                  isSvg={file.viewerKind === 'svg'}
                  mode={svgMode}
                  onCopyCode={() => copyText(file.textContent ?? '', '已复制 SVG 源码')}
                />
              )}

              {(file.viewerKind === 'pdf' || file.viewerKind === 'binary') && (
                <BinaryFallbackView
                  file={file}
                  sessionContext={active.sessionContext}
                  rawRef={active.rawRef}
                  baseFilePath={active.baseFilePath}
                  readFile={viewer.readFile}
                  onCopyPath={() => copyText(file.resolvedPath, '已复制文件路径')}
                />
              )}
            </>
          )}
        </div>

        {toast && (
          <div className="pointer-events-none absolute left-1/2 bottom-6 -translate-x-1/2 rounded-full border border-sky-400/45 bg-[#0f172a]/95 px-3.5 py-1.5 text-[11.5px] font-semibold text-sky-100 shadow-lg">
            {toast}
          </div>
        )}
      </section>
    </div>
  );
}
