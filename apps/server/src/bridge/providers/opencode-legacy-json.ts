import path from 'node:path';
import type { ParsedSessionLine } from '../session-parsers.js';

/**
 * OpenCode 老版 JSON 存储解析模块（~/.local/share/opencode/storage/session/ses_*.json）。
 * 与新版 SQLite 存储模块（opencode-sqlite-store.ts）严格隔离，互不混写。
 */

export function extractLegacyOpenCodeSessionId(filePath: string): string {
  return path.basename(filePath, '.json');
}

export function matchesLegacyOpenCodeSessionFile(filePath: string): boolean {
  const base = path.basename(filePath);
  return base.startsWith('ses_') && base.endsWith('.json');
}

export function parseLegacyOpenCodeJsonLine(
  rawLine: string,
  lineIndex: number,
): ParsedSessionLine | null {
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(rawLine) as Record<string, unknown>;
  } catch {
    return null;
  }

  const sessionId = typeof obj.id === 'string' ? obj.id : undefined;
  const cwd = typeof obj.directory === 'string' ? obj.directory : undefined;
  const title = typeof obj.title === 'string' ? obj.title.trim() : undefined;
  const timeObj =
    obj.time && typeof obj.time === 'object' ? (obj.time as Record<string, unknown>) : undefined;
  const updated =
    typeof timeObj?.updated === 'number'
      ? timeObj.updated
      : typeof timeObj?.created === 'number'
        ? timeObj.created
        : Date.now();

  if (!sessionId && !title && !cwd) return null;

  const summary =
    obj.summary && typeof obj.summary === 'object'
      ? (obj.summary as Record<string, unknown>)
      : undefined;
  const files = typeof summary?.files === 'number' ? summary.files : 0;
  const additions = typeof summary?.additions === 'number' ? summary.additions : 0;
  const deletions = typeof summary?.deletions === 'number' ? summary.deletions : 0;
  const summaryText =
    files > 0
      ? `变更 ${files} 个文件 (+${additions} / -${deletions})`
      : title || 'OpenCode 本地会话';

  return {
    sessionId,
    cwd,
    userTitle: title,
    hasUserInput: Boolean(title),
    card: {
      id: `opencode-${lineIndex + 1}`,
      timestamp: updated,
      card: {
        kind: 'summary',
        title: 'OpenCode 会话摘要',
        body: summaryText,
      },
    },
  };
}
