import pty, { type IPty } from 'node-pty';
import type { AgentConfigItem } from '@pocket-agent/shared';
import {
  createPtySpawnStrategy,
  type IPtySpawnStrategy,
} from './pty-spawn-strategy.js';

export interface IAgentAdapter {
  readonly id: string;
  start(override?: { args?: string[]; cwd?: string }): void;
  stop(options?: { silent?: boolean }): void;
  sendInput(text: string): void;
  sendRaw(data: string): void;
  sendSignal(signal: 'SIGINT' | 'SIGTERM'): void;
  resize(cols: number, rows: number): void;
  getPid(): number | undefined;
}

export interface PtyAdapterCallbacks {
  onData: (chunk: string) => void;
  onExit: (exitCode: number | null) => void;
  onError: (err: Error) => void;
}

export class PtyAgentAdapter implements IAgentAdapter {
  readonly id: string;
  private readonly config: AgentConfigItem;
  private readonly callbacks: PtyAdapterCallbacks;
  private readonly spawnStrategy: IPtySpawnStrategy;
  private proc: IPty | null = null;
  private generation = 0;
  private cols = 80;
  private rows = 24;

  constructor(
    config: AgentConfigItem,
    callbacks: PtyAdapterCallbacks,
    spawnStrategy: IPtySpawnStrategy = createPtySpawnStrategy(),
  ) {
    this.id = config.id;
    this.config = config;
    this.callbacks = callbacks;
    this.spawnStrategy = spawnStrategy;
  }

  start(override?: { args?: string[]; cwd?: string }): void {
    if (this.proc) return;
    const gen = ++this.generation;

    try {
      const args = override?.args ?? this.config.args;
      const cwd = override?.cwd ?? this.config.cwd;
      const spec = this.spawnStrategy.resolveSpawn({
        command: this.config.command,
        args,
      });

      const spawned = pty.spawn(spec.file, spec.args, {
        name: 'xterm-256color',
        cols: this.cols,
        rows: this.rows,
        cwd,
        env: spec.env,
      });

      this.proc = spawned;
      spawned.onData((data) => {
        if (gen !== this.generation) return;
        this.callbacks.onData(data);
      });
      spawned.onExit(({ exitCode }) => {
        if (this.proc === spawned) {
          this.proc = null;
        }
        if (gen !== this.generation) return;
        this.callbacks.onExit(exitCode);
      });
    } catch (err) {
      this.proc = null;
      const error = err instanceof Error ? err : new Error(String(err));
      this.callbacks.onError(error);
    }
  }

  stop(options?: { silent?: boolean }): void {
    const proc = this.proc;
    if (!proc) return;
    if (options?.silent) {
      this.generation += 1;
      this.proc = null;
    }
    try {
      this.spawnStrategy.terminate(proc);
    } catch {
      // Ignore already exited PTY
    }
  }

  sendInput(text: string): void {
    const proc = this.proc;
    if (!proc) {
      throw new Error(`Agent ${this.id} is not running`);
    }
    if (text.endsWith('\r') || text.endsWith('\n') || text.length === 0) {
      proc.write(text.length === 0 ? '\r' : text);
      return;
    }

    // Split text and CR slightly so raw TUI apps (e.g. Codex/Ratatui) commit input instead of treating CR as paste
    const gen = this.generation;
    proc.write(text);
    setTimeout(() => {
      if (this.proc === proc && this.generation === gen) {
        try {
          proc.write('\r');
        } catch {
          // Ignore if PTY exited during the 40ms window
        }
      }
    }, 40);
  }

  sendRaw(data: string): void {
    if (!this.proc) {
      throw new Error(`Agent ${this.id} is not running`);
    }
    this.proc.write(data);
  }

  sendSignal(signal: 'SIGINT' | 'SIGTERM'): void {
    if (!this.proc) {
      throw new Error(`Agent ${this.id} is not running`);
    }
    if (signal === 'SIGINT') {
      this.proc.write('\x03');
      return;
    }
    this.spawnStrategy.terminate(this.proc);
  }

  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    if (this.proc) {
      try {
        this.proc.resize(cols, rows);
      } catch {
        // Ignore resize error if PTY already closing
      }
    }
  }

  getPid(): number | undefined {
    return this.proc?.pid;
  }
}
