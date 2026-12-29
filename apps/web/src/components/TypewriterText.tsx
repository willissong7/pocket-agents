import { useEffect, useRef, useState } from 'react';

interface TypewriterTextProps {
  text: string;
  animate: boolean;
}

export function useTypewriterText(text: string, animate: boolean): {
  displayed: string;
  isTyping: boolean;
} {
  const [shownCount, setShownCount] = useState(() => (animate ? 0 : text.length));
  const animatedOnceRef = useRef(animate);

  useEffect(() => {
    if (!animate && !animatedOnceRef.current) {
      setShownCount(text.length);
      return;
    }

    const step = Math.max(2, Math.ceil(text.length / 55));
    const timer = window.setInterval(() => {
      setShownCount((prev) => {
        if (prev >= text.length) {
          window.clearInterval(timer);
          return prev;
        }
        const next = Math.min(text.length, prev + step);
        if (next >= text.length) {
          window.clearInterval(timer);
        }
        return next;
      });
    }, 24);

    return () => window.clearInterval(timer);
  }, [animate, text]);

  const isTyping = shownCount < text.length;
  return {
    displayed: isTyping ? text.slice(0, shownCount) : text,
    isTyping,
  };
}

/**
 * 为实时推送到达的最新回复提供平滑打字机展示；历史加载内容直接完整渲染。
 */
export function TypewriterText({ text, animate }: TypewriterTextProps) {
  const { displayed, isTyping } = useTypewriterText(text, animate);
  return (
    <>
      {displayed}
      {isTyping && (
        <span
          aria-hidden="true"
          className="inline-block w-[6px] h-[14px] bg-[#38bdf8] align-[-2px] ml-0.5 animate-pulse"
        />
      )}
    </>
  );
}
