import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAgyJsonlLine } from '../session-parsers.js';
import {
  classifySlashCommandFromSets,
  resolveHomeRelativePath,
  type AgentProviderStrategy,
  type ProviderResolvedRoots,
  type ProviderRootConfigOverride,
} from './types.js';

const AGY_SWITCH_COMMANDS = new Set(['/resume', '/new', '/clear']);
const AGY_TUI_COMMANDS = new Set([
  '/model',
  '/models',
  '/status',
  '/compact',
  '/help',
  '/mcp',
  '/usage',
  '/agents',
]);

function readAgyDirFromSettings(settingsPath: string): { appDataDir?: string; brainDir?: string } {
  try {
    const raw = fsSync.readFileSync(settingsPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const envObj =
      parsed.env && typeof parsed.env === 'object'
        ? (parsed.env as Record<string, unknown>)
        : undefined;
    const pickStr = (...vals: unknown[]): string | undefined => {
      for (const v of vals) {
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return undefined;
    };
    return {
      brainDir: pickStr(parsed.brainDir, parsed.sessionsDir, envObj?.POCKET_AGY_DIR),
      appDataDir: pickStr(
        parsed.appDataDir,
        parsed.dataDir,
        envObj?.ANTIGRAVITY_CLI_DATA_DIR,
        envObj?.ANTIGRAVITY_APP_DATA_DIR,
      ),
    };
  } catch {
    return {};
  }
}

export class AgyProviderStrategy implements AgentProviderStrategy {
  readonly provider = 'agy' as const;
  readonly scanDepth = 3;

  resolveRoots(override?: ProviderRootConfigOverride): ProviderResolvedRoots {
    const env = override?.env ?? process.env;
    const osHome = override?.homeDir ?? os.homedir();
    const defaultHome = path.join(osHome, '.gemini', 'antigravity-cli');

    if (override?.sessionDir?.trim()) {
      const sessionsDir = resolveHomeRelativePath(override.sessionDir, osHome);
      const homeDir = override.appDataDir?.trim()
        ? resolveHomeRelativePath(override.appDataDir, osHome)
        : path.dirname(sessionsDir);
      return {
        sessionsDir,
        homeDir,
        source: 'config',
      };
    }

    if (override?.appDataDir?.trim()) {
      const homeDir = resolveHomeRelativePath(override.appDataDir, osHome);
      return {
        sessionsDir: path.join(homeDir, 'brain'),
        homeDir,
        source: 'config',
      };
    }

    if (env.POCKET_AGY_DIR?.trim()) {
      const sessionsDir = resolveHomeRelativePath(env.POCKET_AGY_DIR, osHome);
      return {
        sessionsDir,
        homeDir: path.dirname(sessionsDir),
        source: 'env',
      };
    }

    const envHomeRaw =
      env.ANTIGRAVITY_CLI_DATA_DIR?.trim() || env.ANTIGRAVITY_APP_DATA_DIR?.trim();
    if (envHomeRaw) {
      const homeDir = resolveHomeRelativePath(envHomeRaw, osHome);
      return {
        sessionsDir: path.join(homeDir, 'brain'),
        homeDir,
        source: 'env',
      };
    }

    const fromSettings = readAgyDirFromSettings(path.join(defaultHome, 'settings.json'));
    if (fromSettings.brainDir) {
      const sessionsDir = resolveHomeRelativePath(fromSettings.brainDir, osHome);
      return {
        sessionsDir,
        homeDir: fromSettings.appDataDir
          ? resolveHomeRelativePath(fromSettings.appDataDir, osHome)
          : path.dirname(sessionsDir),
        source: 'tool_config',
      };
    }
    if (fromSettings.appDataDir) {
      const homeDir = resolveHomeRelativePath(fromSettings.appDataDir, osHome);
      return {
        sessionsDir: path.join(homeDir, 'brain'),
        homeDir,
        source: 'tool_config',
      };
    }

    return {
      sessionsDir: path.join(defaultHome, 'brain'),
      homeDir: defaultHome,
      source: 'default',
    };
  }

  buildResumeArgs(sessionId: string): string[] {
    return ['--conversation', sessionId];
  }

  buildInitialPromptArgs(prompt: string): string[] {
    return ['--prompt-interactive', prompt];
  }

  classifySlashInput(input: string) {
    return classifySlashCommandFromSets(input, AGY_SWITCH_COMMANDS, AGY_TUI_COMMANDS);
  }

  extractFallbackSessionId(filePath: string): string {
    // .../<conversationId>/.system_generated/logs/transcript_full.jsonl (or transcript.jsonl)
    return path.basename(path.resolve(filePath, '../../..'));
  }

  matchesSessionFile(filePath: string): boolean {
    const base = path.basename(filePath);
    if (base === 'transcript_full.jsonl') {
      return true;
    }
    if (base === 'transcript.jsonl') {
      // 优先读取同目录完整无截断的 transcript_full.jsonl，避免 AGY 紧凑日志的 <truncated N bytes> 截断；
      // 仅在不存在或为空时回退 transcript.jsonl，兼容旧版本与测试夹具。
      const fullSibling = path.join(path.dirname(filePath), 'transcript_full.jsonl');
      try {
        if (fsSync.statSync(fullSibling).size > 0) {
          return false;
        }
      } catch {
        // Sibling full transcript does not exist; fall back to compact transcript.jsonl
      }
      return true;
    }
    return false;
  }

  isPathSubagent(): boolean {
    return false;
  }

  parseJsonlLine(rawLine: string, lineIndex: number) {
    return parseAgyJsonlLine(rawLine, lineIndex);
  }
}
