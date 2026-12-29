import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  discoverProviderSlashCommands,
  getBuiltinSlashCommands,
  isLocalOnlySlashCommand,
} from './slash-commands.js';

describe('Provider Slash Commands Discovery', () => {
  it('returns comprehensive builtin slash commands per provider with interactive & localOnly flags', () => {
    const agy = getBuiltinSlashCommands('agy');
    expect(agy.length).toBeGreaterThanOrEqual(40);
    expect(agy.some((c) => c.command === '/compact' && !c.interactive && c.localOnly)).toBe(true);
    expect(agy.some((c) => c.command === '/rename' && !c.interactive && c.localOnly)).toBe(true);
    expect(agy.some((c) => c.command === '/plan' && !c.localOnly)).toBe(true);
    expect(agy.some((c) => c.command === '/model' && c.interactive && c.localOnly)).toBe(true);

    const claude = getBuiltinSlashCommands('claude');
    expect(claude.length).toBeGreaterThanOrEqual(20);
    expect(claude.some((c) => c.command === '/rename' && c.localOnly)).toBe(true);

    const codex = getBuiltinSlashCommands('codex');
    expect(codex.length).toBeGreaterThanOrEqual(15);
    expect(codex.some((c) => c.command === '/diff')).toBe(true);
    expect(codex.some((c) => c.command === '/rename' && c.localOnly)).toBe(true);

    const opencode = getBuiltinSlashCommands('opencode');
    expect(opencode.length).toBeGreaterThanOrEqual(10);

    const pi = getBuiltinSlashCommands('pi');
    expect(pi.length).toBeGreaterThanOrEqual(18);
    expect(pi.some((c) => c.command === '/name' && c.localOnly)).toBe(true);
  });

  it('classifies local-only slash commands accurately while allowing prompt-bearing commands', () => {
    expect(isLocalOnlySlashCommand('agy', '/rename 测试会话')?.command).toBe('/rename');
    expect(isLocalOnlySlashCommand('agy', '/compact')?.command).toBe('/compact');
    expect(isLocalOnlySlashCommand('agy', '/model')?.command).toBe('/model');
    expect(isLocalOnlySlashCommand('agy', '/model gemini-2.5-pro')?.command).toBe('/model');
    // /model <model> <prompt> triggers an LLM turn
    expect(isLocalOnlySlashCommand('agy', '/model gemini-2.5-pro 帮我分析这段日志')).toBeUndefined();
    // /plan invokes an LLM turn
    expect(isLocalOnlySlashCommand('agy', '/plan 重构认证模块')).toBeUndefined();
    expect(isLocalOnlySlashCommand('pi', '/name 我的新任务')?.command).toBe('/name');
    expect(isLocalOnlySlashCommand('agy', '普通对话消息')).toBeUndefined();
  });

  it('merges custom commands and SKILL.md skills from local disk and deduplicates against builtins', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-slash-discovery-'));
    try {
      const claudeCmdDir = path.join(tmpHome, '.claude', 'commands');
      const claudeSkillDir = path.join(tmpHome, '.claude', 'skills', 'code-review');
      await fs.mkdir(claudeCmdDir, { recursive: true });
      await fs.mkdir(claudeSkillDir, { recursive: true });

      await fs.writeFile(
        path.join(claudeCmdDir, 'deploy-check.md'),
        '---\nname: deploy-check\ndescription: 运行发布前检查\n---\nCheck everything.\n',
      );
      // Duplicate of builtin /compact must be ignored
      await fs.writeFile(
        path.join(claudeCmdDir, 'compact.md'),
        '---\nname: compact\ndescription: duplicate\n---\n',
      );
      await fs.writeFile(
        path.join(claudeSkillDir, 'SKILL.md'),
        '---\nname: code-review\ndescription: 审查当前分支代码改动\n---\n',
      );

      const items = discoverProviderSlashCommands('claude', {
        homeDir: tmpHome,
        bypassCache: true,
      });

      expect(items.filter((c) => c.command === '/compact')).toHaveLength(1);
      expect(items.find((c) => c.command === '/deploy-check')).toEqual({
        command: '/deploy-check',
        description: '运行发布前检查',
        source: 'custom',
      });
      expect(items.find((c) => c.command === '/code-review')).toEqual({
        command: '/code-review',
        description: '审查当前分支代码改动',
        source: 'custom',
      });
    } finally {
      await fs.rm(tmpHome, { recursive: true, force: true });
    }
  });
});
