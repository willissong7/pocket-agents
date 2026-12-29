import { describe, expect, it } from 'vitest';
import type { AgentState, ExternalSessionInfo } from '@pocket-agent/shared';
import {
  areAllGroupsCollapsed,
  buildClientGroups,
  buildProjectGroups,
  getStatusGroupKeys,
} from './inbox-groups.js';

const baseAgent: AgentState = {
  id: 'codex',
  name: 'Codex CLI',
  adapterType: 'pty',
  cwd: '/Users/demo/work/app',
  status: 'running',
  lastSeq: 1,
  updatedAt: 1000,
};

const extA: ExternalSessionInfo = {
  sessionId: 's-1',
  provider: 'agy',
  title: 'Fix repo A',
  cwd: '/Users/demo/personal/app',
  updatedAt: 2000,
};

const extB: ExternalSessionInfo = {
  sessionId: 's-2',
  provider: 'agy',
  title: 'Unknown cwd',
  cwd: '',
  updatedAt: 3000,
};

describe('inbox-groups', () => {
  it('groups by full normalized path without merging same folder names', () => {
    const groups = buildProjectGroups([baseAgent], [extA, extB]);
    expect(groups.map((g) => g.key)).toEqual([
      '/Users/demo/work/app',
      '/Users/demo/personal/app',
      '__unknown__',
    ]);
    expect(groups[0]?.folder).toBe('app');
    expect(groups[1]?.folder).toBe('app');
    expect(groups[2]?.folder).toBe('未知项目');
  });

  it('groups managed and external sessions by client/provider including multi-managed dynamic instances', () => {
    const agyInst1: AgentState = {
      ...baseAgent,
      id: 'agy:inst_aaa111',
      toolId: 'agy',
      name: 'AGY CLI',
      phase: 'active',
    };
    const agyInst2: AgentState = {
      ...baseAgent,
      id: 'agy:inst_bbb222',
      toolId: 'agy',
      name: 'AGY CLI',
      phase: 'active',
    };
    const groups = buildClientGroups([baseAgent, agyInst1, agyInst2], [extA, extB]);
    expect(groups.map((g) => g.key)).toEqual(['codex', 'agy']);
    expect(groups[0]?.managed).toHaveLength(1);
    expect(groups[1]?.managed).toHaveLength(2);
    expect(groups[1]?.ext).toHaveLength(2);
  });

  it('computes status group keys and evaluates all-collapsed helper accurately', () => {
    const keys = getStatusGroupKeys({ attentionCount: 0, hasActiveSection: true, historyCount: 5 });
    expect(keys).toEqual(['active', 'history']);
    expect(areAllGroupsCollapsed({ history: true }, keys)).toBe(false);
    expect(areAllGroupsCollapsed({ active: true, history: true }, keys)).toBe(true);
    expect(areAllGroupsCollapsed({}, [])).toBe(false);
  });
});
