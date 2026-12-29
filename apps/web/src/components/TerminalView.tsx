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
    fitAddon.fit();

    if (initialOutputRef.current) {
      term.write(initialOutputRef.current);
    }

    const dataDisposable = term.onData((data) => {
      sendRawRef.current(data);
    });

    const unsub = subscribeTerminal((targetId, mode, data) => {
      if (targetId !== agentId) return;
      if (mode === 'reset') {
        term.reset();
      }
      if (data) {
        term.write(data);
      }
    });

    const observer = new ResizeObserver(() => {
      try {
        fitAddon.fit();
        resizeRef.current(term.cols, term.rows);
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
      dataDisposable.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [agentId, subscribeTerminal]);

  useEffect(() => {
    if (!visible || !fitRef.current || !termRef.current) return;
    const timer = window.setTimeout(() => {
      try {
        fitRef.current?.fit();
        if (termRef.current) {
          resizeRef.current(termRef.current.cols, termRef.current.rows);
        }
      } catch {
        // Ignore fit failure
      }
    }, 30);
    return () => window.clearTimeout(timer);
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
