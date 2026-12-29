import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export interface AgyConversationMeta {
  conversationId: string;
  cwd?: string;
  title?: string;
  isSubagent: boolean;
  parentConversationId?: string;
  subagentName?: string;
  isRunning: boolean;
}

function stripTrailingSeparators(p: string): string {
  if (/^[a-zA-Z]:[\\/]?$/.test(p)) {
    return `${p.slice(0, 2)}\\`;
  }
  return p.replace(/[\\/]+$/, '') || '/';
}

function decodeWorkspaceUri(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('file://')) {
    try {
      return stripTrailingSeparators(fileURLToPath(trimmed));
    } catch {
      return undefined;
    }
  }
  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return stripTrailingSeparators(trimmed);
  }
  return undefined;
}

function parseWorkspaceUrisJson(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const arr: unknown = JSON.parse(raw);
    if (Array.isArray(arr) && typeof arr[0] === 'string') {
      return decodeWorkspaceUri(arr[0]);
    }
  } catch {
    // Ignore malformed workspace_uris JSON
  }
  return undefined;
}

/**
 * 跨平台 AGY 会话元数据读取器：
 * - 先读取 history.jsonl 建立 conversationId -> workspace 基础映射；
 * - 再用 Node 22.5 内置 node:sqlite 只读查询 conversation_summaries.db，
 *   彻底零外部 CLI 依赖，macOS / Linux / Windows 行为完全一致。
 */
export class AgyMetaStore {
  private readonly homeDir: string;
  private cache: { at: number; map: Map<string, AgyConversationMeta> } | null = null;

  constructor(homeDir: string = path.join(os.homedir(), '.gemini', 'antigravity-cli')) {
    this.homeDir = homeDir;
  }

  invalidateCache(): void {
    this.cache = null;
  }

  async loadMap(maxAgeMs = 3000): Promise<Map<string, AgyConversationMeta>> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < maxAgeMs) {
      return this.cache.map;
    }

    const map = new Map<string, AgyConversationMeta>();

    // 1. Read history.jsonl first as portable baseline for conversationId -> workspace
    try {
      const historyPath = path.join(this.homeDir, 'history.jsonl');
      const raw = await fs.readFile(historyPath, 'utf8');
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line) as {
            conversationId?: unknown;
            workspace?: unknown;
          };
          if (typeof row.conversationId === 'string' && typeof row.workspace === 'string') {
            const cwd = decodeWorkspaceUri(row.workspace);
            if (cwd) {
              const prev = map.get(row.conversationId);
              map.set(row.conversationId, {
                conversationId: row.conversationId,
                cwd,
                title: prev?.title,
                isSubagent: prev?.isSubagent ?? false,
                parentConversationId: prev?.parentConversationId,
                subagentName: prev?.subagentName,
                isRunning: prev?.isRunning ?? false,
              });
            }
          }
        } catch {
          // Ignore malformed history lines
        }
      }
    } catch {
      // Ignore missing history.jsonl
    }

    // 2. Enrich from conversation_summaries.db via built-in node:sqlite (read-only)
    const dbPath = path.join(this.homeDir, 'conversation_summaries.db');
    let db: DatabaseSync | null = null;
    try {
      await fs.access(dbPath);
      db = new DatabaseSync(dbPath, { readOnly: true });
      const sql =
        'SELECT conversation_id, title, workspace_uris, parent_conversation_id, nesting_depth, agent_name, status ' +
        'FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 300';
      const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
      for (const row of rows) {
        const id = typeof row.conversation_id === 'string' ? row.conversation_id : '';
        if (!id) continue;
        const prev = map.get(id);
        const dbCwd = parseWorkspaceUrisJson(row.workspace_uris);
        const parentId =
          typeof row.parent_conversation_id === 'string' && row.parent_conversation_id.trim()
            ? row.parent_conversation_id.trim()
            : undefined;
        const nestingDepth = typeof row.nesting_depth === 'number' ? row.nesting_depth : 0;
        const agentName =
          typeof row.agent_name === 'string' && row.agent_name.trim()
            ? row.agent_name.trim()
            : undefined;
        const dbTitle =
          typeof row.title === 'string' && row.title.trim() ? row.title.trim() : undefined;
        const isRunning = row.status === 'CASCADE_RUN_STATUS_RUNNING';
        map.set(id, {
          conversationId: id,
          cwd: dbCwd ?? prev?.cwd,
          title: dbTitle ?? prev?.title,
          isSubagent: Boolean(parentId) || nestingDepth > 0 || Boolean(agentName),
          parentConversationId: parentId,
          subagentName: agentName,
          isRunning,
        });
      }
    } catch {
      // DB absent or temporarily locked -> keep history.jsonl + transcript fallback
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    }

    this.cache = { at: now, map };
    return map;
  }
}
