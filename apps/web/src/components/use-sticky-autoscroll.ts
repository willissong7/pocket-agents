import { useCallback, useEffect, useRef } from 'react';

interface StickyScrollOptions {
  resetKey: string;
  itemCount: number;
  lastItemKey?: string | number;
  forceScrollKey?: string | number;
}

/**
 * 保持消息列表在用户贴底阅读时自动跟随最新消息与打字机扩高，
 * 一旦用户主动上滑翻看历史则暂停拉底，直到滑回底部或发出新指令。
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

  if (lastResetRef.current !== resetKey) {
    lastResetRef.current = resetKey;
    stickyRef.current = true;
  }

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickyRef.current = distanceFromBottom <= 72;
  }, []);

  // Re-stick when user submits a new prompt or switches sessions
  useEffect(() => {
    stickyRef.current = true;
    scrollToBottom();
  }, [resetKey, forceScrollKey, scrollToBottom]);

  // Follow newly appended items when user is near the bottom
  useEffect(() => {
    if (stickyRef.current) {
      scrollToBottom();
    }
  }, [itemCount, lastItemKey, scrollToBottom]);

  // Follow dynamic height growth (e.g. TypewriterText wrapping or tool steps expanding)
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
