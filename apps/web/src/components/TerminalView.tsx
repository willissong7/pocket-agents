import { useEffect, useRef } from 'react';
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
  return buf.viewportY >= Math.max(0, buf.baseY - 2);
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

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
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
    if (initialOutputRef.current) {
      term.write(initialOutputRef.current, () => {
        term.scrollToBottom();
      });
    }

    const scrollDisposable = term.onScroll(() => {
      if (!visibleRef.current) return;
      followBottomRef.current = isTerminalNearBottom(term);
    });

    const dataDisposable = term.onData((data) => {
      followBottomRef.current = true;
      sendRawRef.current(data);
    });

    const unsub = subscribeTerminal((targetId, mode, data) => {
      if (targetId !== agentId) return;
      const shouldFollow = mode === 'reset' || !visibleRef.current || followBottomRef.current;
      if (mode === 'reset') {
        term.reset();
        followBottomRef.current = true;
      }
      if (data) {
        term.write(data, () => {
          if (shouldFollow) {
            term.scrollToBottom();
          }
        });
      } else if (shouldFollow) {
        term.scrollToBottom();
      }
    });

    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      try {
        fitAddon.fit();
        resizeRef.current(term.cols, term.rows);
        if (followBottomRef.current) {
          term.scrollToBottom();
        }
      } catch {
        // Ignore resize error when hidden
      }
    });
    observer.observe(el);

    termRef.current = term;
    fitRef.current = fitAddon;

    return () => {
      observer.disconnect();
      unsub();
      scrollDisposable.dispose();
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [agentId, subscribeTerminal]);

  useEffect(() => {
    if (!visible || !fitRef.current || !termRef.current) return;
    followBottomRef.current = true;
    let rafId = 0;
    const snapBottom = () => {
      const term = termRef.current;
      if (!term || !visibleRef.current) return;
      try {
        fitRef.current?.fit();
        resizeRef.current(term.cols, term.rows);
        term.scrollToBottom();
      } catch {
        // Ignore fit failure
      }
    };
    const timer1 = window.setTimeout(() => {
      snapBottom();
      rafId = window.requestAnimationFrame(() => {
        termRef.current?.scrollToBottom();
      });
    }, 30);
    const timer2 = window.setTimeout(() => {
      if (visibleRef.current && followBottomRef.current) {
        termRef.current?.scrollToBottom();
      }
    }, 150);
    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [visible]);

  return (
    <div
      data-testid="xterm-container"
      className={`flex-1 min-h-0 mx-4 my-3 rounded-xl border border-[#1f293d] bg-[#080a0f] overflow-hidden ${
        visible ? 'flex flex-col' : 'hidden'
      }`}
    >
      <div ref={containerRef} className="w-full h-full" />
    </div>
  );
}
