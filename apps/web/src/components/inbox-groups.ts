import type { AgentState, ExternalSessionInfo } from '@pocket-agent/shared';
import {
  folderBaseName,
  formatProjectSubtitle,
  normalizeProjectPath,
  providerDisplayName,
} from './session-utils.js';

export interface InboxProjectGroup {
  key: string;
  folder: string;
  subtitle: string;
  managed: AgentState[];
  ext: ExternalSessionInfo[];
}

export interface InboxClientGroup {
  key: string;
  label: string;
  managed: AgentState[];
  ext: ExternalSessionInfo[];
}

export function buildProjectGroups(
  managedAgents: AgentState[],
  externals: ExternalSessionInfo[],
): InboxProjectGroup[] {
  const map = new Map<string, InboxProjectGroup>();
  const ensure = (rawCwd: string) => {
    const normalized = normalizeProjectPath(rawCwd);
    const key = normalized || '__unknown__';
    const existing = map.get(key);
    if (existing) return existing;
    const created: InboxProjectGroup = {
      key,
      folder: folderBaseName(normalized),
      subtitle: formatProjectSubtitle(normalized),
      managed: [],
      ext: [],
    };
    map.set(key, created);
    return created;
  };

  for (const agent of managedAgents) ensure(agent.cwd).managed.push(agent);
  for (const ext of externals) ensure(ext.cwd).ext.push(ext);
  return Array.from(map.values());
}

export function buildClientGroups(
  managedAgents: AgentState[],
  externals: ExternalSessionInfo[],
): InboxClientGroup[] {
  const map = new Map<string, InboxClientGroup>();
  const ensure = (key: string, label: string) => {
    const existing = map.get(key);
    if (existing) return existing;
    const created: InboxClientGroup = { key, label, managed: [], ext: [] };
    map.set(key, created);
    return created;
  };

  for (const agent of managedAgents) {
    ensure(agent.toolId ?? agent.id, agent.name).managed.push(agent);
  }
  for (const ext of externals) ensure(ext.provider, providerDisplayName(ext.provider)).ext.push(ext);
  return Array.from(map.values());
}

export function getStatusGroupKeys(params: {
  attentionCount: number;
  hasActiveSection?: boolean;
  historyCount: number;
}): string[] {
  const keys: string[] = [];
  if (params.attentionCount > 0) keys.push('attention');
  if (params.hasActiveSection !== false) keys.push('active');
  if (params.historyCount > 0) keys.push('history');
  return keys;
}

export function areAllGroupsCollapsed(
  collapsedMap: Record<string, boolean>,
  groupKeys: string[],
): boolean {
  return groupKeys.length > 0 && groupKeys.every((key) => Boolean(collapsedMap[key]));
}
