import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { type QrPayload } from '@pocket-agent/shared';
import { parseQrPayloadContent } from './qr-parser';
import { getCurrentBaseEndpoint } from '../auth/auth-client.js';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDecoded: (payload: QrPayload) => void;
}

export function QrScannerModal({ open, onClose, onDecoded }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onDecodedRef = useRef(onDecoded);
  onDecodedRef.current = onDecoded;

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [jsonInput, setJsonInput] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCameraError(null);
    setParseError(null);

    let stream: MediaStream | null = null;
    let rafId = 0;
    let active = true;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('当前浏览器不支持摄像头访问，请上传二维码图片或粘贴配对 JSON');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();

        const tick = () => {
          if (!active) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(imgData.data, imgData.width, imgData.height);
              if (code?.data) {
                try {
                  const parsed = parseQrPayloadContent(code.data, getCurrentBaseEndpoint());
                  onDecodedRef.current(parsed);
                  onCloseRef.current();
                  return;
                } catch {
                  // Ignore non-matching QR codes
                }
              }
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        setCameraError('无法打开摄像头（无设备或未授权），可使用下方图片识别或粘贴配对链接 / JSON');
      }
    }

    void startCamera();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
    };
  }, [open]);

  if (!open) return null;

  const handleImageFile = (file: File | undefined) => {
    if (!file) return;
    setParseError(null);
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setParseError('图片解码失败');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        if (!code?.data) {
          setParseError('未在图片中识别到有效二维码');
          return;
        }
        const parsed = parseQrPayloadContent(code.data, getCurrentBaseEndpoint());
        onDecoded(parsed);
        onClose();
      } catch {
        setParseError('二维码内容格式无效（需为 #pair=6位配对码 链接或含 endpoint/pairingCode 的 JSON）');
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setParseError('无法加载所选图片');
    };
    img.src = url;
  };

  const handleParseJson = () => {
    setParseError(null);
    try {
      const parsed = parseQrPayloadContent(jsonInput, getCurrentBaseEndpoint());
      onDecoded(parsed);
      onClose();
    } catch {
      setParseError(
        '格式无效，支持 http(s)://.../#pair=849201 或 {"endpoint":"http://192.168.1.10:3100","pairingCode":"849201"}',
      );
    }
  };

  return (
    <div
      data-testid="qr-scanner-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="absolute inset-0 z-30 grid place-items-center p-4 bg-[#03050a]/85 backdrop-blur-xs"
    >
      <div className="w-full rounded-[18px] border border-[#2d3b55] bg-[#121722] p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#f1f5f9]">扫描或导入终端二维码</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[#1f293d] bg-[#0b0e14] text-[#f1f5f9] grid place-items-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        {!cameraError ? (
          <div className="relative rounded-xl overflow-hidden border border-sky-400/40 bg-black aspect-video">
            <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
            <canvas ref={canvasRef} className="hidden" />
          </div>
        ) : (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 aspect-video flex items-center justify-center text-center text-xs text-amber-300 leading-relaxed">
            {cameraError}
          </div>
        )}

        <label className="w-full rounded-[10px] border border-[#2d3b55] bg-[#182030] py-2.5 px-3 text-center text-xs font-semibold text-[#f1f5f9] cursor-pointer hover:border-sky-400/50">
          从本地选择二维码图片识别
          <input
            type="file"
            data-testid="qr-file-input"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              handleImageFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-[#94a3b8]">或粘贴终端配对链接 / QR JSON</label>
          <textarea
            data-testid="qr-json-input"
            rows={2}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder='http://192.168.1.10:3100/#pair=849201 或 {"endpoint":...}'
            className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2 font-mono-code text-xs text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
          />
          <button
            type="button"
            data-testid="qr-json-apply"
            onClick={handleParseJson}
            className="rounded-[10px] bg-[#38bdf8] py-2 text-xs font-bold text-[#06131f] cursor-pointer"
          >
            解析并填充配对表单
          </button>
        </div>

        {parseError && <p className="text-xs text-rose-400">{parseError}</p>}
      </div>
    </div>
  );
}
