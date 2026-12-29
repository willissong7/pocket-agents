import type { LogEntry, LogEntryType, SyncBatchPayload, AgentState } from '@pocket-agent/shared';

interface AgentRingState {
  nextSeq: number;
  resetBaseSeq: number;
  entries: LogEntry[];
  rawChunks: string[];
  rawBytes: number;
}

const DEFAULT_MAX_ENTRIES = 1000;
const MAX_RAW_TAIL_CHARS = 65_536;

export class LogBuffer {
  private readonly buffers = new Map<string, AgentRingState>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  private ensure(agentId: string): AgentRingState {
    let state = this.buffers.get(agentId);
    if (!state) {
      state = {
        nextSeq: 1,
        resetBaseSeq: 1,
        entries: [],
        rawChunks: [],
        rawBytes: 0,
      };
      this.buffers.set(agentId, state);
    }
    return state;
  }

  append(
    agentId: string,
    type: LogEntryType,
    payload: LogEntry['payload'],
    timestamp: number = Date.now(),
  ): LogEntry {
    const state = this.ensure(agentId);
    const entry: LogEntry = {
      seq: state.nextSeq++,
      agentId,
      timestamp,
      type,
      payload,
    };

    state.entries.push(entry);
    if (state.entries.length > this.maxEntries) {
      state.entries.shift();
    }

    if (type === 'output' && 'chunk' in payload) {
      state.rawChunks.push(payload.chunk);
      state.rawBytes += payload.chunk.length;
      while (state.rawBytes > MAX_RAW_TAIL_CHARS && state.rawChunks.length > 1) {
        const removed = state.rawChunks.shift();
        if (removed) {
          state.rawBytes -= removed.length;
        }
      }
    }

    return entry;
  }

  getLatestSeq(agentId: string): number {
    const state = this.buffers.get(agentId);
    return state ? state.nextSeq - 1 : 0;
  }

  reset(agentId: string): void {
    const state = this.ensure(agentId);
    state.resetBaseSeq = state.nextSeq;
    state.entries = [];
    state.rawChunks = [];
    state.rawBytes = 0;
  }

  pull(agentId: string, lastSeq: number, agent: AgentState): SyncBatchPayload {
    const state = this.buffers.get(agentId);
    if (!state || state.entries.length === 0) {
      return {
        agentId,
        fromSeq: 0,
        toSeq: 0,
        truncated: false,
        entries: [],
        rawTail: '',
        agent,
      };
    }

    const latestSeq = state.nextSeq - 1;
    const earliestSeq = state.entries[0]?.seq ?? latestSeq;

    if (lastSeq >= latestSeq) {
      return {
        agentId,
        fromSeq: latestSeq,
        toSeq: latestSeq,
        truncated: false,
        entries: [],
        rawTail: '',
        agent,
      };
    }

    const truncated =
      (lastSeq > 0 && lastSeq < earliestSeq - 1) ||
      (lastSeq === 0 && earliestSeq > state.resetBaseSeq);

    const entries = state.entries.filter((entry) => entry.seq > lastSeq);
    const fromSeq = entries[0]?.seq ?? latestSeq;

    return {
      agentId,
      fromSeq,
      toSeq: latestSeq,
      truncated,
      entries,
      rawTail: lastSeq === 0 || truncated ? state.rawChunks.join('') : '',
      agent,
    };
  }
}
