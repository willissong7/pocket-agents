import type {
  ExternalSessionCardItem,
  ExternalSessionProvider,
  StreamCardPayload,
} from '@pocket-agent/shared';

export interface ParsedSessionLine {
  sessionId?: string;
  cwd?: string;
  userTitle?: string;
  hasUserInput?: boolean;
  isSubagent?: boolean;
  parentSessionId?: string;
  subagentName?: string;
  card?: ExternalSessionCardItem;
}

function parseTimestamp(raw: unknown): number {
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) return ms;
  }
  return Date.now();
}

function isInternalSystemPrompt(text: string): boolean {
  const trimmed = text.trim();
  return (
    !trimmed ||
    trimmed.startsWith('# AGENTS.md instructions') ||
    trimmed.startsWith('<INSTRUCTIONS>') ||
    trimmed.startsWith('<environment_context>') ||
    trimmed.startsWith('<SYSTEM_MESSAGE>') ||
    trimmed.startsWith('<command-name>') ||
    trimmed.startsWith('<local-command-')
  );
}

function extractTextBlocks(content: unknown, preferredType?: string): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const block = item as Record<string, unknown>;
    if (preferredType && block.type !== preferredType) continue;
    if (typeof block.text === 'string' && block.text.trim()) {
      parts.push(block.text.trim());
    }
  }
  return parts.join('\n').trim();
}

function makeCard(
  id: string,
  timestamp: number,
  card: StreamCardPayload,
): ExternalSessionCardItem {
  return { id, timestamp, card };
}

export function parseCodexJsonlLine(rawLine: string, lineIndex: number): ParsedSessionLine | null {
  let row: Record<string, unknown>;
  try {
    row = JSON.parse(rawLine) as Record<string, unknown>;
  } catch {
    return null;
  }

  const ts = parseTimestamp(row.timestamp);
  const payload =
    row.payload && typeof row.payload === 'object'
      ? (row.payload as Record<string, unknown>)
      : undefined;

  if (row.type === 'session_meta' && payload) {
    const sessionId =
      typeof payload.session_id === 'string'
        ? payload.session_id
        : typeof payload.id === 'string'
          ? payload.id
          : undefined;
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : undefined;
    const source = payload.source;
    const hasSubagentSource =
      (typeof source === 'object' && source !== null && 'subagent' in source) ||
      (typeof source === 'string' && /subagent/i.test(source));
    const parentSessionId =
      typeof payload.parent_thread_id === 'string'
        ? payload.parent_thread_id
        : typeof payload.forked_from_id === 'string' && (hasSubagentSource || Boolean(payload.agent_role))
          ? payload.forked_from_id
          : undefined;
    const subagentName =
      typeof payload.agent_role === 'string'
        ? payload.agent_role
        : typeof payload.agent_nickname === 'string'
          ? payload.agent_nickname
          : undefined;
    const isSubagent = hasSubagentSource || Boolean(payload.parent_thread_id) || Boolean(payload.agent_role);
    return {
      sessionId,
      cwd,
      ...(isSubagent ? { isSubagent: true } : {}),
      ...(parentSessionId ? { parentSessionId } : {}),
      ...(subagentName ? { subagentName } : {}),
    };
  }

  if (row.type === 'response_item' && payload?.type === 'message') {
    const id = typeof payload.id === 'string' ? payload.id : `codex-${lineIndex}`;
    if (payload.role === 'user') {
      const text = extractTextBlocks(payload.content, 'input_text');
      if (!text || isInternalSystemPrompt(text)) return null;
      return {
        userTitle: text,
        hasUserInput: true,
        card: makeCard(id, ts, { kind: 'user', title: '用户指令', body: text }),
      };
    }
    if (payload.role === 'assistant') {
      const text = extractTextBlocks(payload.content, 'output_text');
      if (!text) return null;
      return {
        card: makeCard(id, ts, { kind: 'summary', title: 'Codex 回复', body: text }),
      };
    }
  }

  if (row.type === 'response_item' && payload?.type === 'function_call') {
    const name = typeof payload.name === 'string' ? payload.name : 'tool';
    const id = typeof payload.call_id === 'string' ? payload.call_id : `codex-call-${lineIndex}`;
    const argsText = typeof payload.arguments === 'string' ? payload.arguments.slice(0, 120) : '';
    return {
      card: makeCard(id, ts, {
        kind: 'summary',
        title: `Codex 调用工具 · ${name}`,
        body: `执行 ${name}`,
        steps: argsText ? [`▸ ${name}(${argsText})`] : [`▸ ${name}`],
      }),
    };
  }

  return null;
}

export function parseClaudeJsonlLine(rawLine: string, lineIndex: number): ParsedSessionLine | null {
  let row: Record<string, unknown>;
  try {
    row = JSON.parse(rawLine) as Record<string, unknown>;
  } catch {
    return null;
  }

  const ts = parseTimestamp(row.timestamp);
  const sessionId = typeof row.sessionId === 'string' ? row.sessionId : undefined;
  const cwd = typeof row.cwd === 'string' ? row.cwd : undefined;
  const isSidechain = row.isSidechain === true;
  const message =
    row.message && typeof row.message === 'object'
      ? (row.message as Record<string, unknown>)
      : undefined;

  if (row.type === 'user' && message) {
    const text = extractTextBlocks(message.content);
    if (!text || isInternalSystemPrompt(text)) {
      return { sessionId, cwd, ...(isSidechain ? { isSubagent: true } : {}) };
    }
    const id = typeof row.uuid === 'string' ? row.uuid : `claude-u-${lineIndex}`;
    return {
      sessionId,
      cwd,
      userTitle: text,
      hasUserInput: !isSidechain,
      ...(isSidechain ? { isSubagent: true } : {}),
      card: makeCard(id, ts, { kind: 'user', title: '用户指令', body: text }),
    };
  }

  if (row.type === 'assistant' && message) {
    const content = message.content;
    const text = extractTextBlocks(content, 'text');
    const toolSteps: string[] = [];
    if (Array.isArray(content)) {
      for (const item of content) {
        if (item && typeof item === 'object') {
          const b = item as Record<string, unknown>;
          if (b.type === 'tool_use' && typeof b.name === 'string') {
            toolSteps.push(`▸ 调用 ${b.name}`);
          }
        }
      }
    }
    if (!text && toolSteps.length === 0) return { sessionId, cwd };
    const id = typeof row.uuid === 'string' ? row.uuid : `claude-a-${lineIndex}`;
    return {
      sessionId,
      cwd,
      card: makeCard(id, ts, {
        kind: 'summary',
        title: 'Claude 回复',
        body: text || toolSteps.join('\n'),
        steps: toolSteps.length > 0 ? toolSteps : undefined,
      }),
    };
  }

  return sessionId || cwd ? { sessionId, cwd } : null;
}

export function parseAgyJsonlLine(rawLine: string, lineIndex: number): ParsedSessionLine | null {
  let row: Record<string, unknown>;
  try {
    row = JSON.parse(rawLine) as Record<string, unknown>;
  } catch {
    return null;
  }

  const ts = parseTimestamp(row.created_at);
  const stepIdx = typeof row.step_index === 'number' ? row.step_index : lineIndex;

  if (row.type === 'USER_INPUT' && typeof row.content === 'string') {
    const cleaned = row.content
      .replace(/<USER_REQUEST>\s*/g, '')
      .replace(/\s*<\/USER_REQUEST>[\s\S]*/g, '')
      .trim();
    if (!cleaned || isInternalSystemPrompt(cleaned)) return null;
    return {
      userTitle: cleaned,
      hasUserInput: true,
      card: makeCard(`agy-u-${stepIdx}`, ts, { kind: 'user', title: '用户指令', body: cleaned }),
    };
  }

  if (row.type === 'SYSTEM_MESSAGE' && (row.source === 'SYSTEM_SDK' || row.source === 'SYSTEM')) {
    const text = typeof row.content === 'string' ? row.content : '';
    const senderMatch = /(?:^|\s)sender=([a-zA-Z0-9._-]{4,})/i.exec(text);
    if (senderMatch) {
      return {
        isSubagent: true,
        parentSessionId: senderMatch[1],
      };
    }
  }

  if (row.type === 'PLANNER_RESPONSE') {
    const text = typeof row.content === 'string' ? row.content.trim() : '';
    const tools: string[] = [];
    if (Array.isArray(row.tool_calls)) {
      for (const call of row.tool_calls) {
        if (call && typeof call === 'object' && typeof (call as { name?: unknown }).name === 'string') {
          tools.push(`▸ ${(call as { name: string }).name}`);
        }
      }
    }
    if (!text && tools.length === 0) return null;
    return {
      card: makeCard(`agy-m-${stepIdx}`, ts, {
        kind: 'summary',
        title: 'AGY 回复',
        body: text || `正在执行工具调用 (${tools.length})`,
        steps: tools.length > 0 ? tools : undefined,
      }),
    };
  }

  return null;
}

export function parseProviderJsonlLine(
  provider: ExternalSessionProvider,
  rawLine: string,
  lineIndex: number,
): ParsedSessionLine | null {
  if (provider === 'codex') return parseCodexJsonlLine(rawLine, lineIndex);
  if (provider === 'claude') return parseClaudeJsonlLine(rawLine, lineIndex);
  return parseAgyJsonlLine(rawLine, lineIndex);
}
