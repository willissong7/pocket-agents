import { useMemo, useState } from 'react';
import { CodeFileView } from './CodeFileView.js';

interface ImageFileViewProps {
  fileName: string;
  mimeType: string;
  base64Content?: string;
  textContent?: string;
  isSvg: boolean;
  mode: 'render' | 'source';
  onCopyCode: () => void;
}

type BackdropMode = 'checker-dark' | 'checker-light' | 'solid-black' | 'solid-white';

const BACKDROP_STYLE: Record<BackdropMode, React.CSSProperties> = {
  'checker-dark': {
    backgroundColor: '#0b0e14',
    backgroundImage:
      'linear-gradient(45deg, #161d2b 25%, transparent 25%), linear-gradient(-45deg, #161d2b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #161d2b 75%), linear-gradient(-45deg, transparent 75%, #161d2b 75%)',
    backgroundSize: '20px 20px',
    backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
  },
  'checker-light': {
    backgroundColor: '#e2e8f0',
    backgroundImage:
      'linear-gradient(45deg, #cbd5e1 25%, transparent 25%), linear-gradient(-45deg, #cbd5e1 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #cbd5e1 75%), linear-gradient(-45deg, transparent 75%, #cbd5e1 75%)',
    backgroundSize: '20px 20px',
    backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0',
  },
  'solid-black': { backgroundColor: '#030407' },
  'solid-white': { backgroundColor: '#f8fafc' },
};

export function ImageFileView({
  fileName,
  mimeType,
  base64Content,
  textContent,
  isSvg,
  mode,
  onCopyCode,
}: ImageFileViewProps) {
  const [zoom, setZoom] = useState<'fit' | '100' | '200'>('fit');
  const [backdrop, setBackdrop] = useState<BackdropMode>('checker-dark');

  const dataUrl = useMemo(() => {
    if (base64Content) {
      return `data:${mimeType};base64,${base64Content}`;
    }
    if (isSvg && textContent) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(textContent)}`;
    }
    return '';
  }, [base64Content, isSvg, mimeType, textContent]);

  if (isSvg && mode === 'source') {
    return (
      <CodeFileView
        textContent={textContent ?? ''}
        language="xml"
        wrapped={true}
        onCopyCode={onCopyCode}
      />
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5" data-testid="image-file-view">
      <div
        className="flex-1 min-h-[280px] rounded-2xl border border-[#1f293d] overflow-auto flex items-center justify-center p-4"
        style={BACKDROP_STYLE[backdrop]}
      >
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={fileName}
            style={
              zoom === 'fit'
                ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }
                : { width: zoom === '200' ? '200%' : 'auto', maxWidth: 'none' }
            }
            className="rounded shadow-md transition-all"
          />
        ) : (
          <span className="text-xs text-[#94a3b8]">暂无可预览图像数据</span>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap rounded-xl border border-[#1f293d] bg-[#121722] p-2">
        <div className="inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
          {([
            ['fit', '适应'],
            ['100', '100%'],
            ['200', '200%'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setZoom(key)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                zoom === key ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="inline-flex rounded-lg border border-[#1f293d] bg-[#070a10] p-0.5">
          {([
            ['checker-dark', '暗棋盘'],
            ['checker-light', '亮棋盘'],
            ['solid-black', '纯黑'],
            ['solid-white', '纯白'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setBackdrop(key)}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                backdrop === key ? 'bg-[#182030] text-sky-400' : 'text-[#94a3b8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
