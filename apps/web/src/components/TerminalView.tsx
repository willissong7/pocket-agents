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

  const [showJumpBottom, setShowJumpBottom] = useState(false);

  const syncJumpButton = useCallback((term: Terminal | null) => {
    if (!term) {
      setShowJumpBottom(false);
      return;
    }
    const buf = term.buffer?.active;
    if (!buf || buf.type === 'alternate' || buf.baseY <= 0) {
      setShowJumpBottom(false);
      return;
    }
    const nearBottom = isTerminalNearBottom(term);
    followBottomRef.current = nearBottom;
    setShowJumpBottom(!nearBottom);
  }, []);

  const handleJumpToBottom = useCallback(() => {
    const term = termRef.current;
    if (!term) return;
    followBottomRef.current = true;
    setShowJumpBottom(false);
    term.scrollToBottom();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      scrollback: 3000,
      // Keep 0 so direct viewport scrolling & touch momentum stay 100% synchronous and responsive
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

    followBottomRef.current = true;
    setShowJumpBottom(false);
    if (initialOutputRef.current) {
      term.write(initialOutputRef.current, () => {
        term.scrollToBottom();
        syncJumpButton(term);
      });
    }

    const scrollDisposable = term.onScroll(() => {
      if (!visibleRef.current) return;
      syncJumpButton(term);
    });

    const dataDisposable = term.onData((data) => {
      followBottomRef.current = true;
      setShowJumpBottom(false);
      sendRawRef.current(data);
    });

    const unsub = subscribeTerminal((targetId, mode, data) => {
      if (targetId !== agentId) return;
      const shouldFollow = mode === 'reset' || !visibleRef.current || followBottomRef.current;
      if (mode === 'reset') {
        term.reset();
        followBottomRef.current = true;
        setShowJumpBottom(false);
      }
      if (data) {
        term.write(data, () => {
          if (shouldFollow) {
            term.scrollToBottom();
          }
          if (visibleRef.current) {
            syncJumpButton(term);
          }
        });
      } else if (shouldFollow) {
        term.scrollToBottom();
      }
    });

    // Mobile high-responsiveness touch scrolling:
    // - Normal buffer: directly drives .xterm-viewport.scrollTop at 60fps with 1.8x drag gain + iOS-like momentum
    // - Alternate buffer (full-screen TUI): sends SGR wheel at viewport center (or arrows) with fast responsiveness
    let touchActive = false;
    let startY = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocityPxPerMs = 0;
    let altPixelRemainder = 0;
    let hasDragged = false;
    let momentumRaf = 0;

    const getViewport = () => el.querySelector('.xterm-viewport') as HTMLElement | null;

    const stopMomentum = () => {
      if (momentumRaf) {
        window.cancelAnimationFrame(momentumRaf);
        momentumRaf = 0;
      }
    };

    const scrollNormalByPixels = (deltaPx: number): boolean => {
      if (deltaPx === 0) return false;
      const viewport = getViewport();
      if (viewport && viewport.scrollHeight > viewport.clientHeight) {
        const maxTop = viewport.scrollHeight - viewport.clientHeight;
        const prevTop = viewport.scrollTop;
        const nextTop = Math.max(0, Math.min(maxTop, prevTop + deltaPx));
        viewport.scrollTop = nextTop;
        syncJumpButton(term);
        return Math.abs(viewport.scrollTop - prevTop) >= 0.5;
      }
      const rowPx = getTerminalRowHeightPx(term, el);
      const lines = deltaPx > 0 ? Math.ceil(deltaPx / rowPx) : Math.floor(deltaPx / rowPx);
      if (lines === 0) return false;
      const prevY = term.buffer?.active?.viewportY ?? 0;
      term.scrollLines(lines);
      syncJumpButton(term);
      return (term.buffer?.active?.viewportY ?? 0) !== prevY;
    };

    const scrollAlternateByPixels = (deltaPx: number): void => {
      // Higher gain (~9px per tick) so swiping through long full-screen TUIs feels effortless
      const tickPx = Math.max(8, getTerminalRowHeightPx(term, el) * 0.5);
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

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        touchActive = false;
        stopMomentum();
        return;
      }
      const t = e.touches[0]!;
      stopMomentum();
      touchActive = true;
      startY = t.clientY;
      lastY = t.clientY;
      lastTime = performance.now();
      velocityPxPerMs = 0;
      altPixelRemainder = 0;
      hasDragged = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!touchActive || e.touches.length !== 1) return;
      const t = e.touches[0]!;
      const now = performance.now();
      const dy = t.clientY - lastY;
      const dt = Math.max(1, now - lastTime);
      lastY = t.clientY;
      lastTime = now;

      if (!hasDragged && Math.abs(t.clientY - startY) < 3) {
        return;
      }
      hasDragged = true;
      // Block browser pull-to-refresh and page overscroll completely
      if (e.cancelable) {
        e.preventDefault();
      }

      // 1.8x drag gain makes mobile terminal browsing feel light and responsive
      const scrollDeltaPx = -dy * 1.8;
      const instantV = Math.max(-12, Math.min(12, scrollDeltaPx / dt));
      velocityPxPerMs = velocityPxPerMs * 0.25 + instantV * 0.75;

      if (term.buffer?.active?.type === 'alternate') {
        scrollAlternateByPixels(scrollDeltaPx);
      } else {
        scrollNormalByPixels(scrollDeltaPx);
      }
    };

    const onTouchEnd = () => {
      if (!touchActive) return;
      touchActive = false;

      if (!hasDragged || Math.abs(velocityPxPerMs) < 0.12) {
        return;
      }

      const isAlt = term.buffer?.active?.type === 'alternate';
      // Boost fast flicks gently so one brisk swipe can glide through long output
      let v = velocityPxPerMs * (Math.abs(velocityPxPerMs) > 1.2 ? 1.35 : 1.0);
      let prevTs = performance.now();
      const decayPerFrame = isAlt ? 0.88 : 0.955;

      const step = (ts: number) => {
        const dt = Math.min(40, Math.max(1, ts - prevTs));
        prevTs = ts;
        v *= Math.pow(decayPerFrame, dt / 16.67);
        if (Math.abs(v) < 0.04) {
          momentumRaf = 0;
          return;
        }
        const deltaPx = v * dt;
        if (isAlt) {
          scrollAlternateByPixels(deltaPx);
        } else {
          const moved = scrollNormalByPixels(deltaPx);
          if (!moved) {
            momentumRaf = 0;
            return;
          }
        }
        momentumRaf = window.requestAnimationFrame(step);
      };

      momentumRaf = window.requestAnimationFrame(step);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      try {
        fitAddon.fit();
        resizeRef.current(term.cols, term.rows);
        if (followBottomRef.current) {
          term.scrollToBottom();
        }
        syncJumpButton(term);
      } catch {
        // Ignore resize error when hidden
      }
    });
    observer.observe(el);

    termRef.current = term;
    fitRef.current = fitAddon;

    return () => {
      stopMomentum();
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      observer.disconnect();
      unsub();
      scrollDisposable.dispose();
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [agentId, subscribeTerminal, syncJumpButton]);

  useEffect(() => {
    if (!visible || !fitRef.current || !termRef.current) return;
    followBottomRef.current = true;
    setShowJumpBottom(false);
    let rafId = 0;
    const snapBottom = () => {
      const term = termRef.current;
      if (!term || !visibleRef.current) return;
      try {
        fitRef.current?.fit();
        resizeRef.current(term.cols, term.rows);
        term.scrollToBottom();
        syncJumpButton(term);
      } catch {
        // Ignore fit failure
      }
    };
    const timer1 = window.setTimeout(() => {
      snapBottom();
      rafId = window.requestAnimationFrame(() => {
        termRef.current?.scrollToBottom();
        syncJumpButton(termRef.current);
      });
    }, 30);
    const timer2 = window.setTimeout(() => {
      if (visibleRef.current && followBottomRef.current) {
        termRef.current?.scrollToBottom();
        syncJumpButton(termRef.current);
      }
    }, 150);
    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [visible, syncJumpButton]);

  return (
    <div
      data-testid="xterm-container"
      className={`relative flex-1 min-h-0 mx-4 my-3 rounded-xl border border-[#1f293d] bg-[#080a0f] overflow-hidden overscroll-none ${
        visible ? 'flex flex-col' : 'hidden'
      }`}
    >
      <div ref={containerRef} className="w-full h-full touch-none overscroll-none" />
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
