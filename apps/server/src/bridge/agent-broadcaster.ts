import type { Server } from 'socket.io';
import {
  SOCKET_EVENTS,
  type AgentCardEvent,
  type AgentConfigItem,
  type AgentOutputEvent,
  type AgentResetEvent,
  type AgentSnapshotPayload,
  type AgentState,
  type AgentStatus,
  type AgentStatusEvent,
  type AgentToolState,
  type SessionBootstrapCommittedEvent,
  type SessionBootstrapFailedEvent,
} from '@pocket-agent/shared';
import type { LogBuffer } from './log-buffer.js';
import type { IAgentAdapter } from './pty-adapter.js';
import type { StateParser } from './state-parser.js';

export interface ManagedAgent {
  config: AgentConfigItem;
  state: AgentState;
  adapter: IAgentAdapter;
  parser: StateParser;
}

export class AgentBroadcaster {
  private io: Server | null = null;

  constructor(private readonly logBuffer: LogBuffer) {}

  attachServer(io: Server): void {
    this.io = io;
  }

  emitOutput(managed: ManagedAgent, chunk: string): number {
    const entry = this.logBuffer.append(managed.config.id, 'output', { chunk });
    managed.state.lastSeq = entry.seq;
    managed.state.updatedAt = entry.timestamp;

    const event: AgentOutputEvent = {
      agentId: managed.config.id,
      seq: entry.seq,
      chunk,
      timestamp: entry.timestamp,
    };
    this.io?.emit(SOCKET_EVENTS.AGENT_OUTPUT, event);
    return entry.seq;
  }

  emitCard(
    managed: ManagedAgent,
    card: AgentCardEvent['card'],
    options?: { timestamp?: number; isHistory?: boolean },
  ): void {
    const entry = this.logBuffer.append(managed.config.id, 'card', card, options?.timestamp);
    managed.state.lastSeq = entry.seq;
    if (!options?.isHistory) {
      managed.state.updatedAt = entry.timestamp;
    }
    const rawSnippet = card.commandPreview || card.body || card.title;
    if (rawSnippet) {
      managed.state.lastSnippet = rawSnippet.replace(/\s+/g, ' ').trim().slice(0, 96);
    }

    const event: AgentCardEvent = {
      agentId: managed.config.id,
      seq: entry.seq,
      timestamp: entry.timestamp,
      card,
      ...(options?.isHistory ? { isHistory: true } : {}),
    };
    this.io?.emit(SOCKET_EVENTS.AGENT_CARD, event);
  }

  updateStatus(
    managed: ManagedAgent,
    status: AgentStatus,
    extra?: { exitCode?: number | null; pid?: number; clearApproval?: boolean },
  ): void {
    managed.state.status = status;
    if (extra && 'exitCode' in extra) {
      managed.state.exitCode = extra.exitCode;
    }
    if (extra && 'pid' in extra) {
      managed.state.pid = extra.pid;
    }
    if (extra?.clearApproval) {
      managed.state.pendingApproval = undefined;
    }

    const entry = this.logBuffer.append(managed.config.id, 'status', {
      status,
      exitCode: managed.state.exitCode,
    });
    managed.state.lastSeq = entry.seq;
    managed.state.updatedAt = entry.timestamp;

    const event: AgentStatusEvent = {
      agentId: managed.config.id,
      seq: entry.seq,
      status,
      exitCode: managed.state.exitCode,
      pid: managed.state.pid,
      timestamp: entry.timestamp,
      pendingApproval: managed.state.pendingApproval,
    };
    this.io?.emit(SOCKET_EVENTS.AGENT_STATUS, event);
  }

  emitSnapshot(agents: AgentState[], tools?: AgentToolState[]): void {
    const payload: AgentSnapshotPayload = tools ? { agents, tools } : { agents };
    this.io?.emit(SOCKET_EVENTS.AGENT_SNAPSHOT, payload);
  }

  emitBootstrapCommitted(event: SessionBootstrapCommittedEvent): void {
    this.io?.emit(SOCKET_EVENTS.SESSION_BOOTSTRAP_COMMITTED, event);
  }

  emitBootstrapFailed(event: SessionBootstrapFailedEvent): void {
    this.io?.emit(SOCKET_EVENTS.SESSION_BOOTSTRAP_FAILED, event);
  }

  emitReset(managed: ManagedAgent, reason: AgentResetEvent['reason']): void {
    this.logBuffer.reset(managed.config.id);
    managed.state.lastSnippet = undefined;
    managed.state.updatedAt = Date.now();
    const event: AgentResetEvent = {
      agentId: managed.config.id,
      reason,
      timestamp: managed.state.updatedAt,
    };
    this.io?.emit(SOCKET_EVENTS.AGENT_RESET, event);
  }
}
