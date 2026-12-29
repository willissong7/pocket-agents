import { useCallback, useEffect, useRef } from 'react';

interface StickyScrollOptions {
  resetKey: string;
  itemCount: number;
  lastItemKey?: string | number;
  forceScrollKey?: string | number;
}

/**
 * 保持消息列表在用户贴底阅读时自动跟随最新消息与异步内容扩高（冷启动批量卡片、Mermaid/代码块渲染等），
 * 仅在用户主动向上滑动翻看历史时暂停拉底，滑回底部或发出新指令后自动恢复贴底。
 */
export function useStickyAutoScroll({
  resetKey,
  itemCount,
  lastItemKey,
  forceScrollKey,
}: StickyScrollOptions) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickyRef = useRef(true);
  const lastResetRef = useRef(resetKey);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const programmaticUntilRef = useRef(0);

  if (lastResetRef.current !== resetKey) {
    lastResetRef.current = resetKey;
    stickyRef.current = true;
    lastScrollTopRef.current = 0;
    lastScrollHeightRef.current = 0;
  }

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    programmaticUntilRef.current = Date.now() + 120;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    lastScrollHeightRef.current = el.scrollHeight;
  }, []);

  const scheduleScrollToBottom = useCallback(() => {
    scrollToBottom();
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (stickyRef.current) {
          scrollToBottom();
        }
      });
    }
  }, [scrollToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const prevTop = lastScrollTopRef.current;
    const prevHeight = lastScrollHeightRef.current;
    const curTop = el.scrollTop;
    const curHeight = el.scrollHeight;
    const distanceFromBottom = curHeight - curTop - el.clientHeight;

    lastScrollTopRef.current = curTop;
    lastScrollHeightRef.current = curHeight;

    if (distanceFromBottom <= 72) {
      stickyRef.current = true;
      return;
    }

    // Ignore layout-growth / programmatic scroll events where scrollHeight expanded beneath the viewport
    const grewTallerWithoutScrollingUp = curHeight > prevHeight && curTop >= prevTop - 4;
    if (Date.now() < programmaticUntilRef.current || grewTallerWithoutScrollingUp) {
      if (stickyRef.current) {
        scrollToBottom();
      }
      return;
    }

    // Only disengage stickiness when the user genuinely scrolled upward
    if (curTop < prevTop - 4) {
      stickyRef.current = false;
    }
  }, [scrollToBottom]);

  // Re-stick when user submits a new prompt or switches sessions
  useEffect(() => {
    stickyRef.current = true;
    scheduleScrollToBottom();
  }, [resetKey, forceScrollKey, scheduleScrollToBottom]);

  // Follow newly appended items when user is near the bottom
  useEffect(() => {
    if (stickyRef.current) {
      scheduleScrollToBottom();
    }
  }, [itemCount, lastItemKey, scheduleScrollToBottom]);

  // Follow dynamic height growth (e.g. TypewriterText wrapping, Mermaid SVGs, or tool steps expanding)
  useEffect(() => {
    const target = contentRef.current;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stickyRef.current) {
        scrollToBottom();
      }
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [scrollToBottom, resetKey]);

  return { scrollRef, contentRef, handleScroll };
}
