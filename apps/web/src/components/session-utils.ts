import type { AgentState, ExternalSessionInfo, ExternalSessionProvider } from '@pocket-agent/shared';

export const RECENT_EXTERNAL_MS = 5 * 60 * 1000;

export function normalizeProjectPath(cwd: string): string {
  const trimmed = cwd.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}\\`;
  }
  return trimmed.replace(/[\\/]+$/, '');
}

export function folderBaseName(cwd: string): string {
  const cleaned = normalizeProjectPath(cwd);
  if (!cleaned) return '未知项目';
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || cleaned || '/';
}

export function formatProjectSubtitle(cwd: string): string {
  const cleaned = normalizeProjectPath(cwd);
  if (!cleaned) return '未记录工作目录';
  const macHomeMatch = /^\/Users\/[^/]+(\/.*)?$/.exec(cleaned);
  if (macHomeMatch) {
    return `~${macHomeMatch[1] || ''}`;
  }
  const winHomeMatch = /^[a-zA-Z]:\\Users\\[^\\]+(\\.*)?$/i.exec(cleaned);
  if (winHomeMatch) {
    return `~${(winHomeMatch[1] || '').replace(/\\/g, '/')}`;
  }
  return cleaned;
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 30) return '刚刚';
  if (diffSec < 60) return `${diffSec}秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  const diffDay = Math.floor(diffHr / 24);
  return diffDay === 1 ? '昨天' : `${diffDay}天前`;
}

export function isAgentRunning(agent: AgentState): boolean {
  return agent.status !== 'stopped' && agent.status !== 'error';
}

export function getAgentToolId(agent: Pick<AgentState, 'id' | 'toolId'>): string {
  return agent.toolId ?? agent.id;
}

export function isExternalMirroredByManaged(
  ext: Pick<ExternalSessionInfo, 'provider' | 'sessionId'>,
  managedAgents: AgentState[],
): boolean {
  return managedAgents.some(
    (a) =>
      isAgentRunning(a) &&
      getAgentToolId(a) === ext.provider &&
      Boolean(a.sessionId) &&
      a.sessionId === ext.sessionId,
  );
}

export function isRecentExternalSession(updatedAt: number, now = Date.now()): boolean {
  return now - updatedAt <= RECENT_EXTERNAL_MS;
}

export function isExternalSessionActive(
  session: Pick<ExternalSessionInfo, 'processAlive' | 'updatedAt'>,
  now = Date.now(),
): boolean {
  if (typeof session.processAlive === 'boolean') {
    return session.processAlive;
  }
  return isRecentExternalSession(session.updatedAt, now);
}

export function providerDisplayName(provider: ExternalSessionProvider): string {
  switch (provider) {
    case 'codex':
      return 'Codex CLI';
    case 'claude':
      return 'Claude Code';
    case 'agy':
      return 'AGY CLI';
    case 'opencode':
      return 'OpenCode';
    case 'pi':
      return 'Pi Agent';
  }
}
