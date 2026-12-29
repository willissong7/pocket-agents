import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCodexJsonlLine } from '../session-parsers.js';
import {
  classifySlashCommandFromSets,
  extractUuidOrBasename,
  resolveHomeRelativePath,
  type AgentProviderStrategy,
  type ProviderResolvedRoots,
  type ProviderRootConfigOverride,
} from './types.js';

const CODEX_SWITCH_COMMANDS = new Set(['/resume', '/new', '/fork']);
const CODEX_TUI_COMMANDS = new Set([
  '/model',
  '/status',
  '/compact',
  '/help',
  '/approvals',
  '/permissions',
  '/mcp',
  '/init',
  '/review',
  '/diff',
]);

function readCodexHomeFromToml(configPath: string): string | undefined {
  try {
    const raw = fsSync.readFileSync(configPath, 'utf8');
    const match = /^\s*(?:codex_home|CODEX_HOME)\s*=\s*["']([^"']+)["']/m.exec(raw);
    return match?.[1]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

export class CodexProviderStrategy implements AgentProviderStrategy {
  readonly provider = 'codex' as const;
  readonly scanDepth = 4;

  resolveRoots(override?: ProviderRootConfigOverride): ProviderResolvedRoots {
    const env = override?.env ?? process.env;
    const osHome = override?.homeDir ?? os.homedir();
    const defaultHome = path.join(osHome, '.codex');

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
        sessionsDir: path.join(homeDir, 'sessions'),
        homeDir,
        source: 'config',
      };
    }

    if (env.POCKET_CODEX_SESSIONS_DIR?.trim()) {
      const sessionsDir = resolveHomeRelativePath(env.POCKET_CODEX_SESSIONS_DIR, osHome);
      return {
        sessionsDir,
        homeDir: path.dirname(sessionsDir),
        source: 'env',
      };
    }

    if (env.CODEX_HOME?.trim()) {
      const homeDir = resolveHomeRelativePath(env.CODEX_HOME, osHome);
      return {
        sessionsDir: path.join(homeDir, 'sessions'),
        homeDir,
        source: 'env',
      };
    }

    const tomlHome = readCodexHomeFromToml(path.join(defaultHome, 'config.toml'));
    if (tomlHome) {
      const homeDir = resolveHomeRelativePath(tomlHome, osHome);
      return {
        sessionsDir: path.join(homeDir, 'sessions'),
        homeDir,
        source: 'tool_config',
      };
    }

    return {
      sessionsDir: path.join(defaultHome, 'sessions'),
      homeDir: defaultHome,
      source: 'default',
    };
  }

  buildResumeArgs(sessionId: string): string[] {
    return ['resume', sessionId];
  }

  buildInitialPromptArgs(prompt: string): string[] {
    return [prompt];
  }

  classifySlashInput(input: string) {
    return classifySlashCommandFromSets(input, CODEX_SWITCH_COMMANDS, CODEX_TUI_COMMANDS);
  }

  extractFallbackSessionId(filePath: string): string {
    return extractUuidOrBasename(filePath);
  }

  matchesSessionFile(filePath: string): boolean {
    return filePath.endsWith('.jsonl');
  }

  isPathSubagent(): boolean {
    return false;
  }

  parseJsonlLine(rawLine: string, lineIndex: number) {
    return parseCodexJsonlLine(rawLine, lineIndex);
  }
}
