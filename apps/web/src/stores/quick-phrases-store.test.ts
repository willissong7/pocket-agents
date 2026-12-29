import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_QUICK_PHRASES,
  loadPhraseBarCollapsed,
  loadQuickPhrases,
  savePhraseBarCollapsed,
  saveQuickPhrases,
} from './quick-phrases-store.js';

describe('quick-phrases-store', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('loads default cross-scenario quick phrases when storage is empty', () => {
    const loaded = loadQuickPhrases();
    expect(loaded).toEqual(DEFAULT_QUICK_PHRASES);
    expect(loaded.some((p) => p.mode === 'send')).toBe(true);
    expect(loaded.some((p) => p.mode === 'fill')).toBe(true);
  });

  it('persists custom phrases, filters malformed entries, and persists collapsed state', () => {
    saveQuickPhrases([
      { id: 'c1', label: '重编安装', value: '本地重编打包并全局安装', mode: 'send' },
    ]);
    expect(loadQuickPhrases()).toEqual([
      { id: 'c1', label: '重编安装', value: '本地重编打包并全局安装', mode: 'send' },
    ]);

    window.localStorage.setItem(
      'pocket-agent:quick-phrases:v1',
      JSON.stringify([
        { id: 'ok', label: '提交代码', value: '提交并推送', mode: 'fill' },
        { id: '', label: 'broken', value: 'x', mode: 'send' },
        { id: 'bad-mode', label: 'x', value: 'y', mode: 'invalid' },
      ]),
    );
    expect(loadQuickPhrases()).toEqual([
      { id: 'ok', label: '提交代码', value: '提交并推送', mode: 'fill' },
    ]);

    expect(loadPhraseBarCollapsed()).toBe(false);
    savePhraseBarCollapsed(true);
    expect(loadPhraseBarCollapsed()).toBe(true);
  });
});
