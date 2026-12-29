import { describe, expect, it } from 'vitest';
import type { AgentState } from '@pocket-agent/shared';
import {
  folderBaseName,
  formatProjectSubtitle,
  getAgentToolId,
  isExternalMirroredByManaged,
  isExternalSessionActive,
  normalizeProjectPath,
} from './session-utils.js';

describe('session-utils', () => {
  it('normalizes project paths without collapsing distinct paths that share a folder name', () => {
    expect(normalizeProjectPath('/Users/alice/work/app/')).toBe('/Users/alice/work/app');
    expect(normalizeProjectPath('/Users/alice/personal/app')).toBe('/Users/alice/personal/app');
    expect(folderBaseName('')).toBe('未知项目');
    expect(formatProjectSubtitle('/Users/alice/projects/demo-app/chrome-extension')).toBe(
      '~/projects/demo-app/chrome-extension',
    );
    expect(normalizeProjectPath('C:\\Users\\alice\\Gitee\\pocket-agent\\')).toBe(
      'C:\\Users\\alice\\Gitee\\pocket-agent',
    );
    expect(folderBaseName('C:\\Users\\alice\\Gitee\\pocket-agent')).toBe('pocket-agent');
    expect(formatProjectSubtitle('C:\\Users\\alice\\Gitee\\pocket-agent')).toBe(
      '~/Gitee/pocket-agent',
    );
    expect(formatProjectSubtitle('')).toBe('未记录工作目录');
  });

  it('prefers real processAlive boolean over 5-minute mtime heuristic', () => {
    const now = Date.now();
    // Exited 10s ago -> must be inactive when processAlive === false
    expect(isExternalSessionActive({ processAlive: false, updatedAt: now - 10_000 }, now)).toBe(false);
    // Idle for 2 hours but OS process is still alive -> active!
    expect(
      isExternalSessionActive({ processAlive: true, updatedAt: now - 2 * 60 * 60 * 1000 }, now),
    ).toBe(true);
    // Undefined processAlive falls back to 5-minute mtime window
    expect(isExternalSessionActive({ updatedAt: now - 60_000 }, now)).toBe(true);
    expect(isExternalSessionActive({ updatedAt: now - 10 * 60_000 }, now)).toBe(false);
  });

  it('resolves toolId for dynamic instances and deduplicates mirrored external sessions by sessionId', () => {
    const instA: AgentState = {
      id: 'agy:inst_111',
      toolId: 'agy',
      name: 'AGY CLI',
      adapterType: 'pty',
      cwd: '/Users/alice/app',
      status: 'running',
      sessionId: 'sess-alpha',
      lastSeq: 5,
      updatedAt: 1000,
    };
    const instStopped: AgentState = {
      ...instA,
      id: 'agy:inst_222',
      status: 'stopped',
      sessionId: 'sess-beta',
    };
    expect(getAgentToolId(instA)).toBe('agy');
    expect(getAgentToolId({ id: 'codex' })).toBe('codex');
    expect(isExternalMirroredByManaged({ provider: 'agy', sessionId: 'sess-alpha' }, [instA, instStopped])).toBe(true);
    expect(isExternalMirroredByManaged({ provider: 'agy', sessionId: 'sess-beta' }, [instA, instStopped])).toBe(false);
    expect(isExternalMirroredByManaged({ provider: 'agy', sessionId: 'sess-other' }, [instA, instStopped])).toBe(false);
  });
});
