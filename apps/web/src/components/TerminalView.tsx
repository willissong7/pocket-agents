import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';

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
  const canvasEl = container.querySelector('.xterm-screen canvas') as HTMLElement | null;
  if (canvasEl && canvasEl.clientHeight > 0 && term.rows > 0) {
    const measured = canvasEl.clientHeight / term.rows;
    if (measured >= 8 && measured <= 48) return measured;
  }
  const rowsEl = container.querySelector('.xterm-rows') as HTMLElement | null;
  if (rowsEl && rowsEl.clientHeight > 0 && term.rows > 0) {
    const measured = rowsEl.clientHeight / term.rows;
    if (measured >= 8 && measured <= 48) return measured;
  }
  const fontSize = typeof term.options.fontSize === 'number' ? term.options.fontSize : 12;
  const lineHeight = typeof term.options.lineHeight === 'number' ? term.options.lineHeight : 1.45;
  return Math.max(12, fontSize * lineHeight);
}

function isCoarsePointerDevice(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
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
  const clearVisualOffsetRef = useRef<() => void>(() => {});
  const isNativeScrollingRef = useRef(false);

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
      if (allowReenableFollow && !isNativeScrollingRef.current) {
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
    clearVisualOffsetRef.current();
    followBottomRef.current = true;
    updateJumpButtonState(false);
    term.scrollToBottom();
    const viewport = containerRef.current?.querySelector('.xterm-viewport') as HTMLElement | null;
    if (viewport) {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, [updateJumpButtonState]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      scrollback: 3000,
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

    // Load GPU-accelerated WebGL renderer (<1ms/frame) with automatic fallback to DOM renderer
    let webglAddon: WebglAddon | null = null;
    try {
      const addon = new WebglAddon();
      addon.onContextLoss(() => {
        try {
          addon.dispose();
        } catch {
          // Ignore dispose error
        }
        if (webglAddon === addon) {
          webglAddon = null;
        }
      });
      term.loadAddon(addon);
      webglAddon = addon;
    } catch {
      webglAddon = null;
    }

    try {
      fitAddon.fit();
    } catch {
      // Ignore fit error when initially hidden
    }

    const viewportEl = el.querySelector('.xterm-viewport') as HTMLElement | null;
    const screenEl = el.querySelector('.xterm-screen') as HTMLElement | null;
    let cachedRowPx = getTerminalRowHeightPx(term, el);
    let renderedLine = term.buffer?.active?.viewportY ?? 0;
    let touchDown = false;
    let scrollIdleTimer = 0;
    let tapStartX = 0;
    let tapStartY = 0;
    let tapMoved = false;

    // Alternate-buffer (full-screen TUI) fallback swipe state
    let altTouchActive = false;
    let altLastY = 0;
    let altPixelRemainder = 0;

    const clearScrollIdleTimer = () => {
      if (scrollIdleTimer) {
        window.clearTimeout(scrollIdleTimer);
        scrollIdleTimer = 0;
      }
    };

    const clearVisualOffset = () => {
      clearScrollIdleTimer();
      isNativeScrollingRef.current = false;
      if (screenEl) {
        screenEl.style.transform = '';
        screenEl.style.willChange = '';
      }
    };
    clearVisualOffsetRef.current = clearVisualOffset;

    // Align subpixel remainder smoothly with browser-native viewport.scrollTop
    const applyNativeSubpixelOffset = () => {
      if (!viewportEl || !screenEl || !isNativeScrollingRef.current) return;
      const buf = term.buffer?.active;
      if (!buf || buf.type === 'alternate' || buf.baseY <= 0) {
        screenEl.style.transform = '';
        return;
      }
      const maxTop = viewportEl.scrollHeight - viewportEl.clientHeight;
      if (maxTop <= 0) {
        screenEl.style.transform = '';
        return;
      }
      const effectiveRowPx = maxTop / buf.baseY;
      const remainderPx = viewportEl.scrollTop - renderedLine * effectiveRowPx;
      // Only shift subpixel remainder within [-rowPx/2, +rowPx/2] so there is zero jump
      const limit = effectiveRowPx * 0.55;
      const clamped = Math.max(-limit, Math.min(limit, remainderPx));
      if (Math.abs(clamped) < 0.25) {
        screenEl.style.transform = '';
      } else {
        screenEl.style.transform = `translate3d(0, ${(-clamped).toFixed(2)}px, 0)`;
      }
    };

    const scheduleScrollIdleCleanup = () => {
      clearScrollIdleTimer();
      scrollIdleTimer = window.setTimeout(() => {
        scrollIdleTimer = 0;
        if (!touchDown) {
          isNativeScrollingRef.current = false;
          if (screenEl) {
            screenEl.style.transform = '';
            screenEl.style.willChange = '';
          }
          syncJumpButton(term, true);
        }
      }, 160);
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
      if (isNativeScrollingRef.current) {
        applyNativeSubpixelOffset();
      }
    });

    const scrollDisposable = term.onScroll(() => {
      if (!visibleRef.current) return;
      if (!isNativeScrollingRef.current) {
        renderedLine = term.buffer?.active?.viewportY ?? 0;
      }
      syncJumpButton(term, !touchDown && !isNativeScrollingRef.current);
    });

    const dataDisposable = term.onData((data) => {
      clearVisualOffset();
      followBottomRef.current = true;
      updateJumpButtonState(false);
      sendRawRef.current(data);
    });

    const unsub = subscribeTerminal((targetId, mode, data) => {
      if (targetId !== agentId) return;
      const userScrolling = touchDown || isNativeScrollingRef.current;
      const shouldFollow =
        mode === 'reset' || (!userScrolling && (!visibleRef.current || followBottomRef.current));
      if (mode === 'reset') {
        clearVisualOffset();
        term.reset();
        renderedLine = 0;
        followBottomRef.current = true;
        updateJumpButtonState(false);
      }
      if (data) {
        term.write(data, () => {
          const activeScrolling = touchDown || isNativeScrollingRef.current;
          if (shouldFollow && !activeScrolling) {
            term.scrollToBottom();
            renderedLine = term.buffer?.active?.viewportY ?? 0;
          }
          if (visibleRef.current) {
            syncJumpButton(term, !activeScrolling);
          }
        });
      } else if (shouldFollow) {
        term.scrollToBottom();
        renderedLine = term.buffer?.active?.viewportY ?? 0;
      }
    });

    // Native browser compositor scroll listeners on .xterm-viewport:
    // - Normal buffer: stopPropagation() ONLY (passive, NO preventDefault!) so xterm's JS handleTouchMove
    //   never runs, letting Chrome/Safari drive genuine 120Hz native touch scrolling & momentum.
    // - Alternate buffer (full-screen TUI): fall back to SGR wheel / arrow escape sequences.
    const onViewportScroll = () => {
      if (!visibleRef.current || !viewportEl) return;
      const buf = term.buffer?.active;
      if (!buf || buf.type === 'alternate') return;

      const maxTop = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
      const nearBottom = maxTop <= 0 || viewportEl.scrollTop >= maxTop - cachedRowPx * 1.5;

      if (touchDown || isNativeScrollingRef.current) {
        if (!nearBottom) {
          followBottomRef.current = false;
        }
        updateJumpButtonState(!nearBottom);
        applyNativeSubpixelOffset();
        scheduleScrollIdleCleanup();
      } else {
        followBottomRef.current = nearBottom;
        updateJumpButtonState(!nearBottom);
      }
    };

    const onViewportTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0]!;
      tapStartX = t.clientX;
      tapStartY = t.clientY;
      tapMoved = false;

      const isAlt = term.buffer?.active?.type === 'alternate';
      if (isAlt) {
        altTouchActive = true;
        altLastY = t.clientY;
        altPixelRemainder = 0;
        e.stopPropagation();
        return;
      }

      // Normal buffer: block xterm's non-passive JS touch handler, let browser handle native scroll
      e.stopPropagation();
      touchDown = true;
      isNativeScrollingRef.current = true;
      clearScrollIdleTimer();
      if (screenEl) {
        screenEl.style.willChange = 'transform';
      }
    };

    const onViewportTouchMovePassive = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0]!;
      if (!tapMoved && (Math.abs(t.clientX - tapStartX) > 6 || Math.abs(t.clientY - tapStartY) > 6)) {
        tapMoved = true;
      }
      // Normal buffer: stop propagation so xterm's JS handleTouchMove doesn't fight native scroll.
      // 100% passive — browser compositor owns the 120Hz scroll & inertia!
      e.stopPropagation();
      if (tapMoved && viewportEl) {
        const maxTop = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
        if (maxTop > 0 && viewportEl.scrollTop < maxTop - cachedRowPx) {
          followBottomRef.current = false;
        }
      }
    };

    const onViewportTouchMoveAlternate = (e: TouchEvent) => {
      if (!altTouchActive || e.touches.length !== 1) return;
      const t = e.touches[0]!;
      if (!tapMoved && (Math.abs(t.clientX - tapStartX) > 6 || Math.abs(t.clientY - tapStartY) > 6)) {
        tapMoved = true;
      }
      const dy = t.clientY - altLastY;
      altLastY = t.clientY;
      e.stopPropagation();
      if (e.cancelable) {
        e.preventDefault();
      }
      scrollAlternateByPixels(-dy);
    };

    let boundAltTouchMove = false;
    const syncViewportTouchMoveMode = () => {
      if (!viewportEl) return;
      const isAlt = term.buffer?.active?.type === 'alternate';
      if (isAlt && !boundAltTouchMove) {
        viewportEl.removeEventListener('touchmove', onViewportTouchMovePassive);
        viewportEl.addEventListener('touchmove', onViewportTouchMoveAlternate, { passive: false });
        boundAltTouchMove = true;
      } else if (!isAlt && boundAltTouchMove) {
        viewportEl.removeEventListener('touchmove', onViewportTouchMoveAlternate);
        viewportEl.addEventListener('touchmove', onViewportTouchMovePassive, { passive: true });
        boundAltTouchMove = false;
      }
    };

    const bufferChangeDisposable = term.buffer.onBufferChange(() => {
      syncViewportTouchMoveMode();
      syncJumpButton(term, !touchDown && !isNativeScrollingRef.current);
    });

    const onViewportTouchEnd = () => {
      if (altTouchActive) {
        altTouchActive = false;
        return;
      }
      if (!touchDown) return;
      touchDown = false;
      scheduleScrollIdleCleanup();
    };

    const onViewportClick = () => {
      if (!tapMoved && isCoarsePointerDevice()) {
        term.focus();
      }
    };

    if (viewportEl) {
      viewportEl.addEventListener('scroll', onViewportScroll, { passive: true });
      viewportEl.addEventListener('touchstart', onViewportTouchStart, { passive: true });
      viewportEl.addEventListener('touchmove', onViewportTouchMovePassive, { passive: true });
      viewportEl.addEventListener('touchend', onViewportTouchEnd, { passive: true });
      viewportEl.addEventListener('touchcancel', onViewportTouchEnd, { passive: true });
      viewportEl.addEventListener('click', onViewportClick, { passive: true });
      syncViewportTouchMoveMode();
    }

    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      try {
        clearVisualOffset();
        fitAddon.fit();
        cachedRowPx = getTerminalRowHeightPx(term, el);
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
      clearVisualOffset();
      if (viewportEl) {
        viewportEl.removeEventListener('scroll', onViewportScroll);
        viewportEl.removeEventListener('touchstart', onViewportTouchStart);
        viewportEl.removeEventListener('touchmove', onViewportTouchMovePassive);
        viewportEl.removeEventListener('touchmove', onViewportTouchMoveAlternate);
        viewportEl.removeEventListener('touchend', onViewportTouchEnd);
        viewportEl.removeEventListener('touchcancel', onViewportTouchEnd);
        viewportEl.removeEventListener('click', onViewportClick);
      }
      observer.disconnect();
      unsub();
      bufferChangeDisposable.dispose();
      renderDisposable.dispose();
      scrollDisposable.dispose();
      dataDisposable.dispose();
      try {
        webglAddon?.dispose();
      } catch {
        // Ignore webgl dispose error
      }
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [agentId, subscribeTerminal, syncJumpButton, updateJumpButtonState]);

  useEffect(() => {
    if (!visible || !fitRef.current || !termRef.current) return;
    clearVisualOffsetRef.current();
    followBottomRef.current = true;
    updateJumpButtonState(false);
    let rafId = 0;
    const snapBottom = () => {
      const term = termRef.current;
      if (!term || !visibleRef.current) return;
      try {
        clearVisualOffsetRef.current();
        fitRef.current?.fit();
        resizeRef.current(term.cols, term.rows);
        term.scrollToBottom();
        term.refresh(0, term.rows - 1);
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
      className={`relative flex-1 min-h-0 mx-4 my-3 rounded-xl border border-[#1f293d] bg-[#080a0f] overflow-hidden overscroll-contain ${
        visible ? 'flex flex-col' : 'hidden'
      }`}
    >
      <div ref={containerRef} className="w-full h-full overscroll-contain overflow-hidden" />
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
