import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ExternalSessionCardItem,
  ExternalSessionCardsPayload,
  ExternalSessionInfo,
} from '@pocket-agent/shared';

/**
 * OpenCode 新版 SQLite 存储只读解析模块（~/.local/share/opencode/opencode.db）。
 * 与老版 JSON 存储模块（opencode-legacy-json.ts）严格隔离，绝不写入或持锁阻塞 OpenCode。
 */

export interface OpenCodeSqliteSession extends ExternalSessionInfo {
  filePath: string;
}

interface SessionV2Row {
  id: string;
  parent_id: string | null;
  directory: string;
  title: string | null;
  summary_files: number | null;
  summary_additions: number | null;
  summary_deletions: number | null;
  time_created: number;
  time_updated: number;
  time_busy: number | null;
}

interface MessageRow {
  id: string;
  time_created: number;
  time_updated: number;
  data: string;
}

interface PartRow {
  message_id: string;
  ordinal: number;
  type: string;
  time_created: number;
  time_updated: number;
  data: string;
}

function normalizeCwd(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
}

function safeParseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractOpenCodeMessageError(msgObj: Record<string, unknown> | null): string | undefined {
  if (!msgObj) return undefined;
  const rawErr = msgObj.error;
  if (typeof rawErr === 'string' && rawErr.trim()) {
    return rawErr.trim().slice(0, 400);
  }
  if (rawErr && typeof rawErr === 'object') {
    const err = rawErr as Record<string, unknown>;
    const msg = typeof err.message === 'string' ? err.message.trim() : '';
    const type = typeof err.type === 'string' ? err.type.trim() : '';
    const status = typeof err.status === 'number' ? err.status : undefined;
    if (msg) {
      const prefix = [type, status ? `HTTP ${status}` : ''].filter(Boolean).join(' · ');
      return (prefix ? `[${prefix}] ${msg}` : msg).slice(0, 400);
    }
    if (type) return type;
  }
  if (msgObj.outcome === 'failed' || msgObj.finish === 'error') {
    return 'OpenCode 请求失败';
  }
  return undefined;
}

function toSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 96);
}

function extractToolStepLabel(partObj: Record<string, unknown>): string | null {
  const toolName =
    (typeof partObj.tool === 'string' && partObj.tool) ||
    (typeof partObj.name === 'string' && partObj.name) ||
    (typeof partObj.toolName === 'string' && partObj.toolName) ||
    '';
  const stateObj =
    partObj.state && typeof partObj.state === 'object'
      ? (partObj.state as Record<string, unknown>)
      : undefined;
  const title = typeof stateObj?.title === 'string' ? stateObj.title.trim() : '';
  if (toolName && title) return `${toolName}: ${title}`;
  if (toolName) return `调用工具 ${toolName}`;
  if (title) return title;
  return null;
}

export class OpenCodeSqliteStore {
  private readonly homeDir: string;
  private readonly dbPath: string;

  constructor(homeDir: string) {
    this.homeDir = homeDir;
    this.dbPath = path.join(homeDir, 'opencode.db');
  }

  get databasePath(): string {
    return this.dbPath;
  }

  get watchDir(): string {
    return this.homeDir;
  }

  isAvailable(): boolean {
    return fs.existsSync(this.dbPath);
  }

  private withReadOnlyDb<T>(fn: (db: DatabaseSync) => T): T | null {
    if (!this.isAvailable()) return null;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(this.dbPath, { readOnly: true });
      return fn(db);
    } catch {
      return null;
    } finally {
      try {
        db?.close();
      } catch {
        // ignore close errors
      }
    }
  }

  private resolveLatestSnippet(db: DatabaseSync, sessionId: string): string | undefined {
    const partRows = db
      .prepare(
        `SELECT type, data FROM session_part
         WHERE session_id = ? AND type IN ('text', 'tool', 'tool-invocation', 'tool_use')
         ORDER BY time_updated DESC, ordinal DESC LIMIT 6`,
      )
      .all(sessionId) as unknown as Array<{ type: string; data: string }>;

    for (const row of partRows) {
      const obj = safeParseJson(row.data);
      if (!obj) continue;
      if (row.type === 'text' && typeof obj.text === 'string' && obj.text.trim()) {
        return toSnippet(obj.text);
      }
      const step = extractToolStepLabel(obj);
      if (step) return toSnippet(step);
    }

    const msgRows = db
      .prepare(
        `SELECT data FROM session_message
         WHERE session_id = ?
         ORDER BY time_updated DESC LIMIT 4`,
      )
      .all(sessionId) as unknown as Array<{ data: string }>;

    for (const row of msgRows) {
      const obj = safeParseJson(row.data);
      if (obj && typeof obj.text === 'string' && obj.text.trim()) {
        return toSnippet(obj.text);
      }
    }
    return undefined;
  }

  listRecentSessions(limit = 32): OpenCodeSqliteSession[] {
    const res = this.withReadOnlyDb((db) => {
      const rows = db
        .prepare(
          `SELECT id, parent_id, directory, title, summary_files, summary_additions,
                  summary_deletions, time_created, time_updated, time_busy
           FROM session_v2
           WHERE time_archived IS NULL
           ORDER BY time_updated DESC
           LIMIT ?`,
        )
        .all(Math.max(limit * 2, 48)) as unknown as SessionV2Row[];

      const sessions: OpenCodeSqliteSession[] = [];
      for (const row of rows) {
        const title = row.title?.trim() || 'OpenCode 会话';
        const isSubagent = Boolean(row.parent_id);
        const latestSnippet = this.resolveLatestSnippet(db, row.id);
        const fallbackSummary =
          row.summary_files && row.summary_files > 0
            ? `变更 ${row.summary_files} 个文件 (+${row.summary_additions ?? 0} / -${row.summary_deletions ?? 0})`
            : undefined;
        sessions.push({
          sessionId: row.id,
          provider: 'opencode',
          title: title.slice(0, 64),
          cwd: normalizeCwd(row.directory),
          updatedAt: Number(row.time_updated || row.time_created || Date.now()),
          lastSnippet: latestSnippet ?? fallbackSummary,
          ...(isSubagent
            ? { isSubagent: true, parentSessionId: row.parent_id ?? undefined }
            : {}),
          filePath: this.dbPath,
        });
      }
      return sessions;
    });
    return res ?? [];
  }

  readSessionCards(sessionId: string, limit = 50): ExternalSessionCardsPayload | null {
    return this.withReadOnlyDb((db) => {
      const session = db
        .prepare(
          `SELECT id, parent_id, directory, title, summary_files, summary_additions,
                  summary_deletions, time_created, time_updated, time_busy
           FROM session_v2
           WHERE id = ?`,
        )
        .get(sessionId) as unknown as SessionV2Row | undefined;
      if (!session) return null;

      const messages = db
        .prepare(
          `SELECT id, time_created, time_updated, data
           FROM session_message
           WHERE session_id = ?
           ORDER BY time_created ASC`,
        )
        .all(sessionId) as unknown as MessageRow[];

      const parts = db
        .prepare(
          `SELECT message_id, ordinal, type, time_created, time_updated, data
           FROM session_part
           WHERE session_id = ?
           ORDER BY time_created ASC, ordinal ASC`,
        )
        .all(sessionId) as unknown as PartRow[];

      const partsByMessage = new Map<string, PartRow[]>();
      for (const p of parts) {
        const list = partsByMessage.get(p.message_id) ?? [];
        list.push(p);
        partsByMessage.set(p.message_id, list);
      }

      const cards: ExternalSessionCardItem[] = [];
      for (const msg of messages) {
        const msgObj = safeParseJson(msg.data);
        const userText = msgObj && typeof msgObj.text === 'string' ? msgObj.text.trim() : '';
        if (userText) {
          cards.push({
            id: `oc-u-${msg.id}`,
            timestamp: Number(msg.time_created || Date.now()),
            card: {
              kind: 'user',
              title: '用户指令',
              body: userText,
            },
          });
          continue;
        }

        const msgParts = partsByMessage.get(msg.id) ?? [];
        const errText = extractOpenCodeMessageError(msgObj);
        if (msgParts.length === 0) {
          if (errText) {
            const prevCard = cards[cards.length - 1];
            if (!(prevCard?.card.kind === 'error' && prevCard.card.body === errText)) {
              cards.push({
                id: `oc-e-${msg.id}`,
                timestamp: Number(msg.time_updated || msg.time_created || Date.now()),
                card: {
                  kind: 'error',
                  title: 'OpenCode 执行报错',
                  body: errText,
                },
              });
            }
          }
          continue;
        }

        const textChunks: string[] = [];
        const steps: string[] = [];
        let latestTs = Number(msg.time_updated || msg.time_created || Date.now());

        for (const p of msgParts) {
          latestTs = Math.max(latestTs, Number(p.time_updated || p.time_created || 0));
          const partObj = safeParseJson(p.data);
          if (!partObj) continue;
          if (p.type === 'text' && typeof partObj.text === 'string' && partObj.text.trim()) {
            textChunks.push(partObj.text.trim());
          } else if (
            p.type === 'tool' ||
            p.type === 'tool-invocation' ||
            p.type === 'tool_use'
          ) {
            const label = extractToolStepLabel(partObj);
            if (label) steps.push(label);
          }
        }

        if (textChunks.length > 0 || steps.length > 0) {
          cards.push({
            id: `oc-a-${msg.id}`,
            timestamp: latestTs,
            card: {
              kind: 'summary',
              title: textChunks.length > 0 ? 'OpenCode 回复' : 'OpenCode 工具调用',
              body: textChunks.join('\n\n') || steps[steps.length - 1] || '',
              ...(steps.length > 0 ? { steps } : {}),
            },
          });
        }
        if (errText) {
          const prevCard = cards[cards.length - 1];
          if (!(prevCard?.card.kind === 'error' && prevCard.card.body === errText)) {
            cards.push({
              id: `oc-e-${msg.id}`,
              timestamp: latestTs,
              card: {
                kind: 'error',
                title: 'OpenCode 执行报错',
                body: errText,
              },
            });
          }
        }
      }

      return {
        sessionId: session.id,
        provider: 'opencode',
        title: (session.title?.trim() || 'OpenCode 会话').slice(0, 64),
        cwd: normalizeCwd(session.directory),
        cards: cards.slice(-limit),
      };
    });
  }
}
