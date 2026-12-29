import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseClaudeJsonlLine } from '../session-parsers.js';
import {
  classifySlashCommandFromSets,
  extractUuidOrBasename,
  resolveHomeRelativePath,
  type AgentProviderStrategy,
  type ProviderResolvedRoots,
  type ProviderRootConfigOverride,
} from './types.js';

const CLAUDE_SWITCH_COMMANDS = new Set(['/resume', '/clear']);
const CLAUDE_TUI_COMMANDS = new Set([
  '/model',
  '/status',
  '/compact',
  '/config',
  '/help',
  '/memory',
  '/cost',
  '/doctor',
  '/permissions',
  '/mcp',
]);

function extractCliSettingsArg(cliArgs?: string[]): string | undefined {
  if (!cliArgs || cliArgs.length === 0) return undefined;
  for (let i = 0; i < cliArgs.length; i++) {
    const arg = cliArgs[i];
    if (arg === '--settings' && typeof cliArgs[i + 1] === 'string') {
      return cliArgs[i + 1];
    }
    if (arg?.startsWith('--settings=')) {
      return arg.slice('--settings='.length);
    }
  }
  return undefined;
}

function readClaudeConfigDirFromSettings(settingsPath: string): string | undefined {
  try {
    const raw = fsSync.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as { env?: Record<string, unknown> };
    const val = parsed?.env?.CLAUDE_CONFIG_DIR;
    return typeof val === 'string' && val.trim() ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

export class ClaudeProviderStrategy implements AgentProviderStrategy {
  readonly provider = 'claude' as const;
  readonly scanDepth = 4;

  resolveRoots(override?: ProviderRootConfigOverride): ProviderResolvedRoots {
    const env = override?.env ?? process.env;
    const osHome = override?.homeDir ?? os.homedir();
    const defaultHome = path.join(osHome, '.claude');

    if (override?.sessionDir?.trim()) {
      const sessionsDir = resolveHomeRelativePath(override.sessionDir, osHome);
      return {
        sessionsDir,
        homeDir: override.appDataDir
          ? resolveHomeRelativePath(override.appDataDir, osHome)
          : path.dirname(sessionsDir),
        source: 'config',
      };
    }

    if (override?.appDataDir?.trim()) {
      const homeDir = resolveHomeRelativePath(override.appDataDir, osHome);
      return {
        sessionsDir: path.join(homeDir, 'projects'),
        homeDir,
        source: 'config',
      };
    }

    if (env.POCKET_CLAUDE_PROJECTS_DIR?.trim()) {
      const sessionsDir = resolveHomeRelativePath(env.POCKET_CLAUDE_PROJECTS_DIR, osHome);
      return {
        sessionsDir,
        homeDir: path.dirname(sessionsDir),
        source: 'env',
      };
    }

    if (env.CLAUDE_CONFIG_DIR?.trim()) {
      const homeDir = resolveHomeRelativePath(env.CLAUDE_CONFIG_DIR, osHome);
      return {
        sessionsDir: path.join(homeDir, 'projects'),
        homeDir,
        source: 'env',
      };
    }

    const cliSettingsArg = extractCliSettingsArg(override?.cliArgs);
    if (cliSettingsArg && !cliSettingsArg.trim().startsWith('{')) {
      const fromCliSettings = readClaudeConfigDirFromSettings(
        resolveHomeRelativePath(cliSettingsArg, osHome),
      );
      if (fromCliSettings) {
        const homeDir = resolveHomeRelativePath(fromCliSettings, osHome);
        return {
          sessionsDir: path.join(homeDir, 'projects'),
          homeDir,
          source: 'tool_config',
        };
      }
    }

    const fromDefaultSettings = readClaudeConfigDirFromSettings(path.join(defaultHome, 'settings.json'));
    if (fromDefaultSettings) {
      const homeDir = resolveHomeRelativePath(fromDefaultSettings, osHome);
      return {
        sessionsDir: path.join(homeDir, 'projects'),
        homeDir,
        source: 'tool_config',
      };
    }

    return {
      sessionsDir: path.join(defaultHome, 'projects'),
      homeDir: defaultHome,
      source: 'default',
    };
  }

  buildResumeArgs(sessionId: string): string[] {
    return ['--resume', sessionId];
  }

  buildInitialPromptArgs(prompt: string): string[] {
    return [prompt];
  }

  classifySlashInput(input: string) {
    return classifySlashCommandFromSets(input, CLAUDE_SWITCH_COMMANDS, CLAUDE_TUI_COMMANDS);
  }

  extractFallbackSessionId(filePath: string): string {
    return extractUuidOrBasename(filePath);
  }

  matchesSessionFile(filePath: string): boolean {
    return filePath.endsWith('.jsonl');
  }

  isPathSubagent(filePath: string): boolean {
    return (
      /(?:^|\/|\\)agent-[^/\\]+\.jsonl$/i.test(filePath) ||
      filePath.includes(`${path.sep}subagents${path.sep}`) ||
      filePath.includes('/subagents/')
    );
  }

  parseJsonlLine(rawLine: string, lineIndex: number) {
    return parseClaudeJsonlLine(rawLine, lineIndex);
  }
}
