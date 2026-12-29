import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAgentWatcherOverrides, getProviderStrategy } from './registry.js';

describe('AgentProviderStrategy Registry', () => {
  it('resolves session roots with config -> env -> tool_config -> default priority', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-provider-roots-'));
    try {
      const fakeHome = path.join(tmpRoot, 'home');
      const claudeDefault = path.join(fakeHome, '.claude');
      const customClaudeDir = path.join(tmpRoot, 'claude-from-settings');
      const codexDefault = path.join(fakeHome, '.codex');
      await fs.mkdir(claudeDefault, { recursive: true });
      await fs.mkdir(codexDefault, { recursive: true });

      await fs.writeFile(
        path.join(claudeDefault, 'settings.json'),
        JSON.stringify({ env: { CLAUDE_CONFIG_DIR: customClaudeDir } }),
      );
      await fs.writeFile(
        path.join(codexDefault, 'config.toml'),
        `codex_home = "${path.join(tmpRoot, 'codex-from-toml')}"\n`,
      );

      const codex = getProviderStrategy('codex');
      const claude = getProviderStrategy('claude');
      const agy = getProviderStrategy('agy');

      // tool_config level when neither config nor env is set
      expect(claude.resolveRoots({ homeDir: fakeHome, env: {} })).toEqual({
        sessionsDir: path.join(customClaudeDir, 'projects'),
        homeDir: customClaudeDir,
        source: 'tool_config',
      });
      expect(codex.resolveRoots({ homeDir: fakeHome, env: {} })).toEqual({
        sessionsDir: path.join(tmpRoot, 'codex-from-toml', 'sessions'),
        homeDir: path.join(tmpRoot, 'codex-from-toml'),
        source: 'tool_config',
      });

      // env beats tool_config
      const envCodexHome = path.join(tmpRoot, 'env-codex');
      expect(
        codex.resolveRoots({ homeDir: fakeHome, env: { CODEX_HOME: envCodexHome } }).sessionsDir,
      ).toBe(path.join(envCodexHome, 'sessions'));

      // config beats env
      const cfgSessionDir = path.join(tmpRoot, 'cfg-codex-sessions');
      expect(
        codex.resolveRoots({
          homeDir: fakeHome,
          sessionDir: cfgSessionDir,
          env: { CODEX_HOME: envCodexHome },
        }),
      ).toEqual({
        sessionsDir: cfgSessionDir,
        homeDir: tmpRoot,
        source: 'config',
      });

      // AGY supports ANTIGRAVITY_CLI_DATA_DIR, ANTIGRAVITY_APP_DATA_DIR & settings.json
      const envAgyHome = path.join(tmpRoot, 'env-agy');
      expect(
        agy.resolveRoots({ homeDir: fakeHome, env: { ANTIGRAVITY_APP_DATA_DIR: envAgyHome } }),
      ).toEqual({
        sessionsDir: path.join(envAgyHome, 'brain'),
        homeDir: envAgyHome,
        source: 'env',
      });
      const envAgyCliHome = path.join(tmpRoot, 'env-agy-cli');
      expect(
        agy.resolveRoots({ homeDir: fakeHome, env: { ANTIGRAVITY_CLI_DATA_DIR: envAgyCliHome } }),
      ).toEqual({
        sessionsDir: path.join(envAgyCliHome, 'brain'),
        homeDir: envAgyCliHome,
        source: 'env',
      });
      const agyDefault = path.join(fakeHome, '.gemini', 'antigravity-cli');
      const settingsAgyHome = path.join(tmpRoot, 'agy-from-settings');
      await fs.mkdir(agyDefault, { recursive: true });
      await fs.writeFile(
        path.join(agyDefault, 'settings.json'),
        JSON.stringify({ dataDir: settingsAgyHome }),
      );
      expect(agy.resolveRoots({ homeDir: fakeHome, env: {} })).toEqual({
        sessionsDir: path.join(settingsAgyHome, 'brain'),
        homeDir: settingsAgyHome,
        source: 'tool_config',
      });

      // buildAgentWatcherOverrides extracts agent config overrides including opencodeHomeDir
      const ocAppData = path.join(tmpRoot, 'oc-custom');
      const watcherOverrides = buildAgentWatcherOverrides([
        {
          id: 'codex',
          name: 'Codex',
          command: 'codex',
          args: [],
          cwd: tmpRoot,
          adapterType: 'pty',
          sessionDir: cfgSessionDir,
        },
        {
          id: 'opencode',
          name: 'OpenCode',
          command: 'opencode',
          args: [],
          cwd: tmpRoot,
          adapterType: 'pty',
          appDataDir: ocAppData,
        },
      ]);
      expect(watcherOverrides.codexDir).toBe(cfgSessionDir);
      expect(watcherOverrides.opencodeHomeDir).toBe(ocAppData);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('builds provider-specific resume args and classifies slash commands consistently', () => {
    expect(getProviderStrategy('codex').buildResumeArgs('abc-123')).toEqual(['resume', 'abc-123']);
    expect(getProviderStrategy('claude').buildResumeArgs('abc-123')).toEqual(['--resume', 'abc-123']);
    expect(getProviderStrategy('agy').buildResumeArgs('abc-123')).toEqual([
      '--conversation',
      'abc-123',
    ]);
    expect(getProviderStrategy('opencode').buildResumeArgs('ses_abc123')).toEqual([
      '-s',
      'ses_abc123',
    ]);
    expect(getProviderStrategy('pi').buildResumeArgs('01a27e5e-a957-75ab')).toEqual([
      '--session',
      '01a27e5e-a957-75ab',
    ]);

    expect(getProviderStrategy('agy').buildInitialPromptArgs('你好')).toEqual([
      '--prompt-interactive',
      '你好',
    ]);
    expect(getProviderStrategy('codex').buildInitialPromptArgs('你好')).toEqual(['你好']);
    expect(getProviderStrategy('claude').buildInitialPromptArgs('你好')).toEqual(['你好']);
    expect(getProviderStrategy('opencode').buildInitialPromptArgs('你好')).toEqual([
      '--prompt',
      '你好',
    ]);
    expect(getProviderStrategy('pi').buildInitialPromptArgs('你好')).toEqual(['--', '你好']);

    const piParsed = getProviderStrategy('pi').parseJsonlLine(
      JSON.stringify({
        type: 'message',
        timestamp: '2026-12-16T10:21:16.575Z',
        message: { role: 'user', content: [{ type: 'text', text: 'hello pi' }] },
      }),
      1,
    );
    expect(piParsed?.userTitle).toBe('hello pi');
    expect(piParsed?.card?.card.kind).toBe('user');

    const ocParsed = getProviderStrategy('opencode').parseJsonlLine(
      JSON.stringify({
        id: 'ses_demo01',
        directory: '/Users/alice/projects/demo-app',
        title: 'Refactor API layer',
        time: { updated: 1770529801739 },
      }),
      0,
    );
    expect(ocParsed?.sessionId).toBe('ses_demo01');
    expect(ocParsed?.cwd).toBe('/Users/alice/projects/demo-app');
    expect(ocParsed?.userTitle).toBe('Refactor API layer');

    expect(getProviderStrategy('codex').classifySlashInput('/resume')).toEqual({
      kind: 'session_switch',
      command: '/resume',
    });
    expect(getProviderStrategy('claude').classifySlashInput('/clear')).toEqual({
      kind: 'session_switch',
      command: '/clear',
    });
    expect(getProviderStrategy('agy').classifySlashInput('/models')).toEqual({
      kind: 'interactive_tui',
      command: '/models',
    });
    expect(getProviderStrategy('codex').classifySlashInput('fix the tests')).toEqual({
      kind: 'normal',
      command: '',
    });
  });

  it('prefers AGY transcript_full.jsonl over compact transcript.jsonl and falls back cleanly', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-agy-full-transcript-'));
    try {
      const agy = getProviderStrategy('agy');
      const convFullDir = path.join(tmpRoot, 'conv-has-full', '.system_generated', 'logs');
      const convCompactDir = path.join(tmpRoot, 'conv-compact-only', '.system_generated', 'logs');
      await fs.mkdir(convFullDir, { recursive: true });
      await fs.mkdir(convCompactDir, { recursive: true });

      const compactWithSibling = path.join(convFullDir, 'transcript.jsonl');
      const fullSibling = path.join(convFullDir, 'transcript_full.jsonl');
      await fs.writeFile(compactWithSibling, '{"type":"PLANNER_RESPONSE","content":"<truncated 999 bytes>"}\n');
      await fs.writeFile(fullSibling, '{"type":"PLANNER_RESPONSE","content":"full complete response"}\n');

      const compactOnly = path.join(convCompactDir, 'transcript.jsonl');
      await fs.writeFile(compactOnly, '{"type":"PLANNER_RESPONSE","content":"legacy response"}\n');

      expect(agy.matchesSessionFile(fullSibling)).toBe(true);
      expect(agy.matchesSessionFile(compactWithSibling)).toBe(false);
      expect(agy.extractFallbackSessionId(fullSibling)).toBe('conv-has-full');

      expect(agy.matchesSessionFile(compactOnly)).toBe(true);
      expect(agy.extractFallbackSessionId(compactOnly)).toBe('conv-compact-only');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
