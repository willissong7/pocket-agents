import { useEffect, useMemo, useState } from 'react';
import type { FileReadAck, FileReadPayload, FileReadRequest, FileSessionContext } from '@pocket-agent/shared';

interface BinaryFallbackViewProps {
  file: FileReadPayload;
  sessionContext: FileSessionContext;
  rawRef: string;
  baseFilePath?: string;
  readFile: (payload: FileReadRequest) => Promise<FileReadAck>;
  onCopyPath: () => void;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = window.atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BinaryFallbackView({
  file,
  sessionContext,
  rawRef,
  baseFilePath,
  readFile,
  onCopyPath,
}: BinaryFallbackViewProps) {
  const [assembling, setAssembling] = useState(false);
  const [assembleError, setAssembleError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  const canExport = useMemo(
    () => Boolean(file.base64Content) || file.hasMore,
    [file.base64Content, file.hasMore],
  );

  const ensureBlobUrl = async (): Promise<string | null> => {
    if (blobUrl) return blobUrl;
    if (!file.base64Content) return null;

    setAssembling(true);
    setAssembleError(null);
    try {
      const parts: ArrayBuffer[] = [
        base64ToUint8Array(file.base64Content).buffer as ArrayBuffer,
      ];
      let hasMore = file.hasMore;
      let nextOffset = file.nextByteOffset;

      while (hasMore && nextOffset !== undefined) {
        const res = await readFile({
          sessionContext,
          rawRef,
          baseFilePath,
          mode: 'chunk',
          byteOffset: nextOffset,
          maxBytes: 524_288,
        });
        if (!res.ok || !res.file?.base64Content) {
          throw new Error(res.reason ?? '分片拉取失败');
        }
        parts.push(base64ToUint8Array(res.file.base64Content).buffer as ArrayBuffer);
        hasMore = res.file.hasMore;
        nextOffset = res.file.nextByteOffset;
      }

      const blob = new Blob(parts, { type: file.mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      setBlobUrl(url);
      return url;
    } catch (err) {
      setAssembleError(err instanceof Error ? err.message : '准备文件下载失败');
      return null;
    } finally {
      setAssembling(false);
    }
  };

  const handleOpenPdf = async () => {
    const url = await ensureBlobUrl();
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleDownload = async () => {
    const url = await ensureBlobUrl();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = file.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div
      data-testid="binary-fallback-view"
      className="my-auto rounded-2xl border border-[#2d3b55] bg-[#121722] p-4 flex flex-col gap-3.5"
    >
      <div className="w-10 h-10 rounded-xl border border-emerald-400/35 bg-emerald-500/15 text-emerald-300 flex items-center justify-center font-mono-code text-xs font-bold">
        {file.viewerKind === 'pdf' ? 'PDF' : 'BIN'}
      </div>

      <div className="text-[15.5px] font-bold text-[#f8fafc] leading-snug">
        {file.viewerKind === 'pdf'
          ? 'PDF 文档已就绪，可在新标签页打开或保存'
          : '二进制文件暂不支持移动端直接渲染'}
      </div>

      <div className="rounded-xl border border-[#1f293d] bg-[#070a10] p-3 text-[12px] text-[#94a3b8] flex flex-col gap-1.5 font-mono-code">
        <div>文件名: {file.fileName}</div>
        <div>类型: {file.mimeType}</div>
        <div>大小: {formatBytes(file.sizeBytes)}</div>
      </div>

      {assembleError && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {assembleError}
        </div>
      )}

      <div className="flex flex-col gap-2 pt-1">
        {file.viewerKind === 'pdf' && canExport && (
          <button
            type="button"
            disabled={assembling}
            onClick={() => void handleOpenPdf()}
            className="h-11 rounded-xl bg-emerald-500 text-[#041d14] text-[13px] font-bold hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
          >
            {assembling ? '正在拉取文档分片...' : '在新标签页预览 PDF'}
          </button>
        )}
        {canExport && (
          <button
            type="button"
            disabled={assembling}
            onClick={() => void handleDownload()}
            className="h-[42px] rounded-xl border border-[#2d3b55] bg-[#182030] text-[#f1f5f9] text-[12.5px] font-semibold disabled:opacity-50 cursor-pointer"
          >
            下载到当前设备
          </button>
        )}
        <button
          type="button"
          onClick={onCopyPath}
          className="h-[42px] rounded-xl border border-[#1f293d] bg-[#121722] text-[#cbd5e1] text-[12.5px] font-semibold cursor-pointer"
        >
          复制文件路径
        </button>
      </div>
    </div>
  );
}
