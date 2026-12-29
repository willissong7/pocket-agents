import type { FileProbeResultItem, FileProbeSource, FileSessionContext } from '@pocket-agent/shared';
import { extractDisplayName, stripAnchorSuffix } from '../../lib/file-link-detector.js';
import { useOptionalFileViewer } from '../../stores/file-viewer-store.js';

interface FileCapsuleProps {
  rawRef: string;
  source: FileProbeSource;
  fileContext: FileSessionContext;
  baseFilePath?: string;
  probe?: FileProbeResultItem;
  label?: React.ReactNode;
}

export function FileCapsule({
  rawRef,
  source,
  fileContext,
  baseFilePath,
  probe,
  label,
}: FileCapsuleProps) {
  const viewer = useOptionalFileViewer();
  const displayName = probe?.fileName ?? extractDisplayName(rawRef);
  const parsedAnchor = stripAnchorSuffix(rawRef);
  const lineStart = probe?.lineStart ?? parsedAnchor.lineStart;
  const lineEnd = probe?.lineEnd ?? parsedAnchor.lineEnd;
  const lineSuffix =
    lineStart !== undefined
      ? lineEnd && lineEnd > lineStart
        ? `:L${lineStart}-L${lineEnd}`
        : `:L${lineStart}`
      : '';

  const status = probe?.status;

  let linkClass =
    'text-[#38bdf8] decoration-current hover:text-sky-300';
  let statusHint: string | null = null;

  if (status === 'outside_whitelist') {
    linkClass =
      'text-amber-300 decoration-current decoration-dashed hover:text-amber-200';
    statusHint = '(未授权)';
  } else if (status === 'sensitive_blocked') {
    linkClass =
      'text-rose-300 decoration-current decoration-dashed hover:text-rose-200';
    statusHint = '(受保护)';
  } else if (status === 'not_found' || status === 'not_a_file' || status === 'invalid_path') {
    linkClass =
      'text-slate-400 decoration-current decoration-dashed hover:text-slate-300';
    statusHint = status === 'not_a_file' ? '(非文件)' : '(未找到)';
  } else if (status === 'too_large') {
    linkClass =
      'text-amber-200 decoration-current decoration-dashed hover:text-amber-100';
    statusHint = '(过大)';
  } else if (probe?.viewerKind === 'svg' || probe?.viewerKind === 'image') {
    linkClass =
      'text-violet-300 decoration-current hover:text-violet-200';
  }

  const shownText =
    label ??
    (source === 'inline_code' && rawRef.length <= 64 ? rawRef : `${displayName}${lineSuffix}`);
  const fontClass =
    source === 'inline_code' || !label ? 'font-mono-code text-[0.94em]' : 'font-sans text-[inherit]';

  return (
    <button
      type="button"
      data-testid="file-capsule"
      data-file-status={status ?? 'pending'}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        viewer?.openFile({
          sessionContext: fileContext,
          rawRef,
          source,
          baseFilePath,
          cachedProbe: probe,
        });
      }}
      className={`inline p-0 m-0 border-0 bg-transparent text-left ${fontClass} underline decoration-[1px] underline-offset-[3px] [text-decoration-skip-ink:auto] break-all cursor-pointer transition-colors ${linkClass}`}
      title={probe?.resolvedPath ?? rawRef}
    >
      <span>{shownText}</span>
      {statusHint && (
        <span className="ml-1 font-sans text-[11px] no-underline opacity-80">
          {statusHint}
        </span>
      )}
    </button>
  );
}
