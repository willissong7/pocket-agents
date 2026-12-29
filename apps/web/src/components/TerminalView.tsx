import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

interface TerminalViewProps {
  agentId: string;
  initialOutput: string;
  subscribeTerminal: (
    listener: (targetAgentId: string, mode: 'reset' | 'append', data: string) => void,
  ) => () => void;
  onSendRaw: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
  visible: boolean;
}

function isTerminalNearBottom(term: Terminal): boolean {
  const buf = term.buffer?.active;
  if (!buf) return true;
  if (buf.type === 'alternate') return true;
  return buf.viewportY >= Math.max(0, buf.baseY - 2);
}

function getTerminalRowHeightPx(term: Terminal, container: HTMLElement): number {
  const rowsEl = container.querySelector('.xterm-rows') as HTMLElement | null;
  if (rowsEl && rowsEl.clientHeight > 0 && term.rows > 0) {
    const measured = rowsEl.clientHeight / term.rows;
    if (measured >= 8 && measured <= 48) return measured;
  }
  const fontSize = typeof term.options.fontSize === 'number' ? term.options.fontSize : 12;
  const lineHeight = typeof term.options.lineHeight === 'number' ? term.options.lineHeight : 1.45;
  return Math.max(12, fontSize * lineHeight);
}

export function TerminalView({
  agentId,
  initialOutput,
  subscribeTerminal,
  onSendRaw,
  onResize,
  visible,
}: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const followBottomRef = useRef(true);
  const initialOutputRef = useRef(initialOutput);
  initialOutputRef.current = initialOutput;

  const sendRawRef = useRef(onSendRaw);
  sendRawRef.current = onSendRaw;
  const resizeRef = useRef(onResize);
  resizeRef.current = onResize;
  const clearTouchScrollRef = useRef<() => void>(() => {});
  const isTouchScrollingRef = useRef(false);

  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const showJumpBottomRef = useRef(false);

  const updateJumpButtonState = useCallback((next: boolean) => {
    if (showJumpBottomRef.current !== next) {
      showJumpBottomRef.current = next;
      setShowJumpBottom(next);
    }
  }, []);

  const syncJumpButton = useCallback(
    (term: Terminal | null, allowReenableFollow = true) => {
      if (!term) {
        updateJumpButtonState(false);
        return;
      }
      const buf = term.buffer?.active;
      if (!buf || buf.type === 'alternate' || buf.baseY <= 0) {
        updateJumpButtonState(false);
        return;
      }
      const nearBottom = isTerminalNearBottom(term);
      if (allowReenableFollow && !isTouchScrollingRef.current) {
        followBottomRef.current = nearBottom;
      } else if (!nearBottom) {
        followBottomRef.current = false;
      }
      updateJumpButtonState(!nearBottom);
    },
    [updateJumpButtonState],
  );

  const handleJumpToBottom = useCallback(() => {
    const term = termRef.current;
    if (!term) return;
    clearTouchScrollRef.current();
    followBottomRef.current = true;
    updateJumpButtonState(false);
    term.scrollToBottom();
  }, [updateJumpButtonState]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      scrollback: 3000,
      // Keep 0 so scrollToLine updates buffer.ydisp immediately without async animation lag
      smoothScrollDuration: 0,
      fontFamily: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
      fontSize: 12,
      lineHeight: 1.45,
      convertEol: false,
      theme: {
        background: '#080a0f',
        foreground: '#cbd5e1',
        cursor: '#38bdf8',
        selectionBackground: 'rgba(56, 189, 248, 0.25)',
        black: '#0f172a',
        red: '#fb7185',
        green: '#34d399',
        yellow: '#fbbf24',
        blue: '#38bdf8',
        magenta: '#a78bfa',
        cyan: '#22d3ee',
        white: '#f1f5f9',
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    try {
      fitAddon.fit();
    } catch {
      // Ignore fit error when initially hidden
    }

    // Cached DOM metrics & elements to keep touch/rAF hot paths 100% reflow-free
    let cachedScreenEl: HTMLElement | null = null;
    let cachedRowPx = getTerminalRowHeightPx(term, el);
    const refreshCachedMetrics = () => {
      cachedScreenEl = el.querySelector('.xterm-screen') as HTMLElement | null;
      cachedRowPx = getTerminalRowHeightPx(term, el);
    };
    refreshCachedMetrics();

    // Subpixel GPU-accelerated touch scroll state (Normal buffer) + capture-phase isolation
    let touchActive = false;
    let hasDragged = false;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    let subpixelActive = false;
    let virtualScrollPx = 0;
    let renderedLine = term.buffer?.active?.viewportY ?? 0;
    let altPixelRemainder = 0;
    let momentumRaf = 0;
    let settleRaf = 0;
    const recentSamples: Array<{ y: number; t: number }> = [];

    const stopAnimations = () => {
      if (momentumRaf) {
        window.cancelAnimationFrame(momentumRaf);
        momentumRaf = 0;
      }
      if (settleRaf) {
        window.cancelAnimationFrame(settleRaf);
        settleRaf = 0;
      }
    };

    const clearSubpixelOffset = () => {
      subpixelActive = false;
      isTouchScrollingRef.current = touchActive;
      if (cachedScreenEl) {
        cachedScreenEl.style.transform = '';
        cachedScreenEl.style.willChange = '';
      }
    };

    const clearTouchScroll = () => {
      stopAnimations();
      touchActive = false;
      hasDragged = false;
      clearSubpixelOffset();
    };
    clearTouchScrollRef.current = clearTouchScroll;

    const applyVisualTransform = () => {
      if (!subpixelActive || !cachedScreenEl) return;
      const offsetPx = virtualScrollPx - renderedLine * cachedRowPx;
      const maxShift = cachedRowPx;
      const clamped = Math.max(-maxShift, Math.min(maxShift, offsetPx));
      if (Math.abs(clamped) < 0.2) {
        cachedScreenEl.style.transform = '';
      } else {
        cachedScreenEl.style.transform = `translate3d(0, ${(-clamped).toFixed(2)}px, 0)`;
      }
    };

    const syncVirtualScroll = (nextPx: number): boolean => {
      const buf = term.buffer?.active;
      if (!buf || buf.type === 'alternate') return false;
      const maxScrollPx = Math.max(0, buf.baseY * cachedRowPx);
      const clampedPx = Math.max(0, Math.min(maxScrollPx, nextPx));
      const moved = Math.abs(clampedPx - virtualScrollPx) >= 0.05;
      virtualScrollPx = clampedPx;

      if (maxScrollPx <= 0) {
        clearSubpixelOffset();
        return false;
      }

      if (!subpixelActive) {
        subpixelActive = true;
        if (cachedScreenEl) {
          cachedScreenEl.style.willChange = 'transform';
        }
      }

      // Centered rounding keeps subpixel shift within [-rowPx/2, +rowPx/2] and 100% continuous
      const targetLine = Math.max(0, Math.min(buf.baseY, Math.round(virtualScrollPx / cachedRowPx)));
      if (targetLine !== buf.viewportY) {
        term.scrollToLine(targetLine);
      }
      applyVisualTransform();
      syncJumpButton(term, false);
      return moved;
    };

    const settleToNearestLine = () => {
      stopAnimations();
      const buf = term.buffer?.active;
      if (!subpixelActive || !buf || buf.type === 'alternate') {
        clearSubpixelOffset();
        syncJumpButton(term, true);
        return;
      }
      const targetLine = Math.max(0, Math.min(buf.baseY, Math.round(virtualScrollPx / cachedRowPx)));
      const targetPx = targetLine * cachedRowPx;
      const startPx = virtualScrollPx;
      const diff = targetPx - startPx;
      if (Math.abs(diff) < 0.5) {
        virtualScrollPx = targetPx;
        if (targetLine !== buf.viewportY) {
          term.scrollToLine(targetLine);
        }
        clearSubpixelOffset();
        syncJumpButton(term, true);
        return;
      }

      const startTs = performance.now();
      const durationMs = 75;
      const tick = (ts: number) => {
        const t = Math.min(1, (ts - startTs) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        virtualScrollPx = startPx + diff * eased;
        applyVisualTransform();
        if (t < 1) {
          settleRaf = window.requestAnimationFrame(tick);
        } else {
          settleRaf = 0;
          virtualScrollPx = targetPx;
          if (targetLine !== term.buffer?.active?.viewportY) {
            term.scrollToLine(targetLine);
          }
          clearSubpixelOffset();
          syncJumpButton(term, true);
        }
      };
      settleRaf = window.requestAnimationFrame(tick);
    };

    const scrollAlternateByPixels = (deltaPx: number): void => {
      const tickPx = Math.max(9, cachedRowPx * 0.55);
      altPixelRemainder += deltaPx;
      const ticks = Math.trunc(altPixelRemainder / tickPx);
      if (ticks === 0) return;
      altPixelRemainder -= ticks * tickPx;

      const steps = Math.min(Math.abs(ticks), 6);
      const scrollUp = ticks < 0;
      const mouseMode = term.modes?.mouseTrackingMode;
      const midCol = Math.max(1, Math.ceil((term.cols || 80) / 2));
      const midRow = Math.max(1, Math.ceil((term.rows || 24) / 2));
      const seq =
        mouseMode && mouseMode !== 'none'
          ? scrollUp
            ? `\x1b[<64;${midCol};${midRow}M`
            : `\x1b[<65;${midCol};${midRow}M`
          : scrollUp
            ? '\x1b[A'
            : '\x1b[B';
      for (let i = 0; i < steps; i += 1) {
        sendRawRef.current(seq);
      }
    };

    followBottomRef.current = true;
    updateJumpButtonState(false);
    if (initialOutputRef.current) {
      term.write(initialOutputRef.current, () => {
        term.scrollToBottom();
        renderedLine = term.buffer?.active?.viewportY ?? 0;
        syncJumpButton(term, true);
      });
    }

    const renderDisposable = term.onRender(() => {
      renderedLine = term.buffer?.active?.viewportY ?? 0;
      if (subpixelActive) {
        applyVisualTransform();
      }
    });

    const scrollDisposable = term.onScroll(() => {
      if (!visibleRef.current) return;
      if (!subpixelActive) {
        renderedLine = term.buffer?.active?.viewportY ?? 0;
      }
      syncJumpButton(term, !isTouchScrollingRef.current);
    });

    const dataDisposable = term.onData((data) => {
      clearTouchScroll();
      followBottomRef.current = true;
      updateJumpButtonState(false);
      sendRawRef.current(data);
    });

    const unsub = subscribeTerminal((targetId, mode, data) => {
      if (targetId !== agentId) return;
      const userScrolling = touchActive || momentumRaf !== 0 || settleRaf !== 0;
      const shouldFollow =
        mode === 'reset' || (!userScrolling && (!visibleRef.current || followBottomRef.current));
      if (mode === 'reset') {
        clearTouchScroll();
        term.reset();
        renderedLine = 0;
        followBottomRef.current = true;
        updateJumpButtonState(false);
      }
      if (data) {
        term.write(data, () => {
          const activeScrolling = touchActive || momentumRaf !== 0 || settleRaf !== 0;
          if (shouldFollow && !activeScrolling) {
            clearSubpixelOffset();
            term.scrollToBottom();
            renderedLine = term.buffer?.active?.viewportY ?? 0;
          }
          if (visibleRef.current) {
            syncJumpButton(term, !activeScrolling);
          }
        });
      } else if (shouldFollow) {
        clearSubpixelOffset();
        term.scrollToBottom();
        renderedLine = term.buffer?.active?.viewportY ?? 0;
      }
    });

    const pushSample = (y: number, now: number) => {
      recentSamples.push({ y, t: now });
      while (recentSamples.length > 2 && now - recentSamples[0]!.t > 90) {
        recentSamples.shift();
      }
    };

    const computeReleaseVelocity = (now: number): number => {
      if (recentSamples.length < 2) return 0;
      const last = recentSamples[recentSamples.length - 1]!;
      // If finger paused on screen before lifting, do not launch phantom momentum
      if (now - last.t > 65) return 0;
      let first = recentSamples[0]!;
      for (let i = recentSamples.length - 2; i >= 0; i -= 1) {
        const sample = recentSamples[i]!;
        first = sample;
        if (last.t - sample.t >= 35) break;
      }
      const dt = last.t - first.t;
      if (dt < 6) return 0;
      const v = (first.y - last.y) / dt;
      return Math.max(-6, Math.min(6, v));
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearTouchScroll();
        return;
      }
      const t = e.touches[0]!;
      const now = performance.now();
      stopAnimations();
      if (!subpixelActive || !cachedScreenEl) {
        refreshCachedMetrics();
      }
      touchActive = true;
      isTouchScrollingRef.current = true;
      hasDragged = false;
      startX = t.clientX;
      startY = t.clientY;
      lastY = t.clientY;
      altPixelRemainder = 0;
      recentSamples.length = 0;
      pushSample(t.clientY, now);

      // Preserve current subpixel position when catching mid-momentum to avoid jumps
      if (!subpixelActive) {
        const curLine = term.buffer?.active?.viewportY ?? 0;
        renderedLine = curLine;
        virtualScrollPx = curLine * cachedRowPx;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!touchActive || e.touches.length !== 1) return;
      const t = e.touches[0]!;
      const now = performance.now();
      const dy = t.clientY - lastY;
      lastY = t.clientY;
      pushSample(t.clientY, now);

      // Capture-phase stopPropagation blocks xterm's built-in handleTouchMove from double-scrolling
      e.stopPropagation();

      if (!hasDragged) {
        const totalDy = Math.abs(t.clientY - startY);
        const totalDx = Math.abs(t.clientX - startX);
        if (totalDy < 2 && totalDx < 2) {
          return;
        }
        hasDragged = true;
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      // True 1:1 finger tracking for natural mobile feel (no artificial jump vs momentum)
      const scrollDeltaPx = -dy;
      if (scrollDeltaPx < 0) {
        followBottomRef.current = false;
      }

      if (term.buffer?.active?.type === 'alternate') {
        scrollAlternateByPixels(scrollDeltaPx);
      } else {
        syncVirtualScroll(virtualScrollPx + scrollDeltaPx);
      }
    };

    const onTouchEnd = () => {
      if (!touchActive) return;
      touchActive = false;

      if (!hasDragged) {
        isTouchScrollingRef.current = false;
        return;
      }

      const now = performance.now();
      const isAlt = term.buffer?.active?.type === 'alternate';
      let v = computeReleaseVelocity(now);

      if (Math.abs(v) < 0.08) {
        if (isAlt) {
          isTouchScrollingRef.current = false;
        } else {
          settleToNearestLine();
        }
        return;
      }

      let prevTs = now;
      // Exponential deceleration matching native mobile scroll physics
      const decayTauMs = isAlt ? 140 : 340;

      const step = (ts: number) => {
        const dt = Math.min(40, Math.max(1, ts - prevTs));
        prevTs = ts;
        v *= Math.exp(-dt / decayTauMs);

        if (Math.abs(v) < 0.035) {
          momentumRaf = 0;
          if (isAlt) {
            isTouchScrollingRef.current = false;
          } else {
            settleToNearestLine();
          }
          return;
        }

        const deltaPx = v * dt;
        if (isAlt) {
          scrollAlternateByPixels(deltaPx);
        } else {
          const moved = syncVirtualScroll(virtualScrollPx + deltaPx);
          if (!moved) {
            momentumRaf = 0;
            clearSubpixelOffset();
            syncJumpButton(term, true);
            return;
          }
        }
        momentumRaf = window.requestAnimationFrame(step);
      };

      momentumRaf = window.requestAnimationFrame(step);
    };

    // Capture phase ensures our single touch handler runs BEFORE xterm's internal bubble listener
    el.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    el.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    el.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true });

    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      try {
        clearTouchScroll();
        fitAddon.fit();
        refreshCachedMetrics();
        resizeRef.current(term.cols, term.rows);
        if (followBottomRef.current) {
          term.scrollToBottom();
        }
        renderedLine = term.buffer?.active?.viewportY ?? 0;
        syncJumpButton(term, true);
      } catch {
        // Ignore resize error when hidden
      }
    });
    observer.observe(el);

    termRef.current = term;
    fitRef.current = fitAddon;

    return () => {
      clearTouchScroll();
      el.removeEventListener('touchstart', onTouchStart, true);
      el.removeEventListener('touchmove', onTouchMove, true);
      el.removeEventListener('touchend', onTouchEnd, true);
      el.removeEventListener('touchcancel', onTouchEnd, true);
      observer.disconnect();
      unsub();
      renderDisposable.dispose();
      scrollDisposable.dispose();
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [agentId, subscribeTerminal, syncJumpButton, updateJumpButtonState]);

  useEffect(() => {
    if (!visible || !fitRef.current || !termRef.current) return;
    clearTouchScrollRef.current();
    followBottomRef.current = true;
    updateJumpButtonState(false);
    let rafId = 0;
    const snapBottom = () => {
      const term = termRef.current;
      if (!term || !visibleRef.current) return;
      try {
        clearTouchScrollRef.current();
        fitRef.current?.fit();
        resizeRef.current(term.cols, term.rows);
        term.scrollToBottom();
        syncJumpButton(term, true);
      } catch {
        // Ignore fit failure
      }
    };
    const timer1 = window.setTimeout(() => {
      snapBottom();
      rafId = window.requestAnimationFrame(() => {
        termRef.current?.scrollToBottom();
        syncJumpButton(termRef.current, true);
      });
    }, 30);
    const timer2 = window.setTimeout(() => {
      if (visibleRef.current && followBottomRef.current) {
        termRef.current?.scrollToBottom();
        syncJumpButton(termRef.current, true);
      }
    }, 150);
    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [visible, syncJumpButton, updateJumpButtonState]);

  return (
    <div
      data-testid="xterm-container"
      className={`relative flex-1 min-h-0 mx-4 my-3 rounded-xl border border-[#1f293d] bg-[#080a0f] overflow-hidden overscroll-none ${
        visible ? 'flex flex-col' : 'hidden'
      }`}
    >
      <div ref={containerRef} className="w-full h-full touch-none overscroll-none overflow-hidden" />
      {showJumpBottom && (
        <button
          type="button"
          data-testid="xterm-jump-bottom-btn"
          onClick={handleJumpToBottom}
          className="absolute right-3 bottom-3 z-10 inline-flex items-center gap-1 rounded-full border border-sky-400/45 bg-[#0f172a]/90 px-3 py-1.5 text-[11px] font-semibold text-[#38bdf8] shadow-[0_6px_18px_rgba(0,0,0,0.45)] backdrop-blur hover:bg-[#1e293b] active:scale-95 transition cursor-pointer"
        >
          <span>↓</span>
          <span>回到底部</span>
        </button>
      )}
    </div>
  );
}
