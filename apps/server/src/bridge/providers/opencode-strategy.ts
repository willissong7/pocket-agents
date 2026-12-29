import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ParsedSessionLine } from '../session-parsers.js';
import {
  extractLegacyOpenCodeSessionId,
  matchesLegacyOpenCodeSessionFile,
  parseLegacyOpenCodeJsonLine,
} from './opencode-legacy-json.js';
import {
  classifySlashCommandFromSets,
  resolveHomeRelativePath,
  type AgentProviderStrategy,
  type ProviderResolvedRoots,
  type ProviderRootConfigOverride,
  type SlashCommandClassification,
} from './types.js';

const OPENCODE_SWITCH_COMMANDS = new Set(['/sessions', '/resume', '/new', '/clear']);
const OPENCODE_TUI_COMMANDS = new Set(['/models', '/themes', '/help']);

export class OpenCodeProviderStrategy implements AgentProviderStrategy {
  readonly provider = 'opencode' as const;
  readonly scanDepth = 3;

  resolveRoots(override?: ProviderRootConfigOverride): ProviderResolvedRoots {
    const osHome = override?.homeDir ?? os.homedir();
    const env = override?.env ?? process.env;

    if (override?.sessionDir?.trim()) {
      const sessionsDir = resolveHomeRelativePath(override.sessionDir, osHome);
      return { sessionsDir, homeDir: path.dirname(sessionsDir), source: 'config' };
    }
    if (override?.appDataDir?.trim()) {
      const homeDir = resolveHomeRelativePath(override.appDataDir, osHome);
      return {
        sessionsDir: path.join(homeDir, 'storage', 'session'),
        homeDir,
        source: 'config',
      };
    }
    if (env.XDG_DATA_HOME?.trim()) {
      const homeDir = path.join(resolveHomeRelativePath(env.XDG_DATA_HOME, osHome), 'opencode');
      return {
        sessionsDir: path.join(homeDir, 'storage', 'session'),
        homeDir,
        source: 'env',
      };
    }

    const defaultHome = path.join(osHome, '.local', 'share', 'opencode');
    if (!fsSync.existsSync(defaultHome)) {
      const winCandidates = [
        env.LOCALAPPDATA?.trim() ? path.join(env.LOCALAPPDATA.trim(), 'opencode') : undefined,
        env.APPDATA?.trim() ? path.join(env.APPDATA.trim(), 'opencode') : undefined,
      ].filter((p): p is string => Boolean(p));
      for (const candidate of winCandidates) {
        if (fsSync.existsSync(candidate)) {
          return {
            sessionsDir: path.join(candidate, 'storage', 'session'),
            homeDir: candidate,
            source: 'default',
          };
        }
      }
    }
    return {
      sessionsDir: path.join(defaultHome, 'storage', 'session'),
      homeDir: defaultHome,
      source: 'default',
    };
  }

  buildResumeArgs(sessionId: string): string[] {
    return ['-s', sessionId];
  }

  buildInitialPromptArgs(prompt: string): string[] {
    return ['--prompt', prompt];
  }

  classifySlashInput(input: string): SlashCommandClassification {
    return classifySlashCommandFromSets(input, OPENCODE_SWITCH_COMMANDS, OPENCODE_TUI_COMMANDS);
  }

  extractFallbackSessionId(filePath: string): string {
    return extractLegacyOpenCodeSessionId(filePath);
  }

  matchesSessionFile(filePath: string): boolean {
    return matchesLegacyOpenCodeSessionFile(filePath);
  }

  isPathSubagent(_filePath: string): boolean {
    return false;
  }

  parseJsonlLine(rawLine: string, lineIndex: number): ParsedSessionLine | null {
    return parseLegacyOpenCodeJsonLine(rawLine, lineIndex);
  }
}
