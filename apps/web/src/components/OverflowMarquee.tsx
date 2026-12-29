import { useEffect, useRef, useState } from 'react';

interface OverflowMarqueeProps {
  text: string;
  tone?: 'default' | 'amber';
  className?: string;
}

/**
 * 单行溢出阅读型跑马灯（方案 1 · 柔淡复位 + 边缘羽化）：
 * - 仅当内容实际宽度超过容器可见宽度时才启用滚动；
 * - 配合 IntersectionObserver 在滚出视口时自动暂停省电。
 */
export function OverflowMarquee({ text, tone = 'default', className = '' }: OverflowMarqueeProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const box = boxRef.current;
    const track = trackRef.current;
    if (!box || !track) return;

    const measure = () => {
      const style = window.getComputedStyle(box);
      const padLeft = parseFloat(style.paddingLeft) || 0;
      const padRight = parseFloat(style.paddingRight) || 0;
      const innerWidth = box.clientWidth - padLeft - padRight;
      const diff = Math.ceil(track.scrollWidth - innerWidth);
      setOverflowPx(innerWidth > 0 && diff > 2 ? diff : 0);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    ro.observe(track);
    return () => ro.disconnect();
  }, [text]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box || overflowPx <= 0 || typeof IntersectionObserver === 'undefined') {
      setPaused(false);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setPaused(!entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    io.observe(box);
    return () => io.disconnect();
  }, [overflowPx]);

  const isOverflow = overflowPx > 0;
  const durationSecs = isOverflow ? (Math.max(2.4, overflowPx / 40) + 3.1).toFixed(2) : undefined;
  const toneClasses =
    tone === 'amber'
      ? 'border-amber-500/35 text-amber-300'
      : 'border-[#1f293d] text-[#94a3b8]';

  return (
    <div
      ref={boxRef}
      style={
        isOverflow
          ? ({
              '--marquee-shift': `-${overflowPx}px`,
              '--marquee-dur': `${durationSecs}s`,
            } as React.CSSProperties)
          : undefined
      }
      className={`snippet-marquee rounded-lg border bg-[#0b0e14] px-2.5 py-1.5 font-mono-code text-xs ${toneClasses} ${
        isOverflow ? 'is-overflow' : ''
      } ${paused ? 'is-paused' : ''} ${className}`}
    >
      <span ref={trackRef} className="snippet-marquee-track">
        {text}
      </span>
    </div>
  );
}
