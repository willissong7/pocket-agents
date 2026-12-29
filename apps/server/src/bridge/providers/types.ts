import os from 'node:os';
import path from 'node:path';
import type { ExternalSessionProvider } from '@pocket-agent/shared';
import type { ParsedSessionLine } from '../session-parsers.js';

export interface SlashCommandClassification {
  kind: 'session_switch' | 'interactive_tui' | 'normal';
  command: string;
}

export interface ProviderRootConfigOverride {
  sessionDir?: string;
  appDataDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  cliArgs?: string[];
}

export interface ProviderResolvedRoots {
  sessionsDir: string;
  homeDir: string;
  source: 'config' | 'env' | 'tool_config' | 'default';
}

export interface AgentProviderStrategy {
  readonly provider: ExternalSessionProvider;
  readonly scanDepth: number;
  resolveRoots(override?: ProviderRootConfigOverride): ProviderResolvedRoots;
  buildResumeArgs(sessionId: string): string[];
  /** 构建新会话启动即带交互首条指令的原生 CLI 参数，避免冷启动向 PTY 盲写丢消息 */
  buildInitialPromptArgs(prompt: string): string[];
  classifySlashInput(input: string): SlashCommandClassification;
  extractFallbackSessionId(filePath: string): string;
  matchesSessionFile(filePath: string): boolean;
  isPathSubagent(filePath: string): boolean;
  parseJsonlLine(rawLine: string, lineIndex: number): ParsedSessionLine | null;
}

export function resolveHomeRelativePath(rawPath: string, homeDir = os.homedir()): string {
  const trimmed = rawPath.trim();
  if (trimmed === '~') return homeDir;
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(homeDir, trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function extractUuidOrBasename(filePath: string): string {
  const base = path.basename(filePath, '.jsonl');
  const uuidMatch = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(base);
  return uuidMatch?.[1] ?? base;
}

export function classifySlashCommandFromSets(
  input: string,
  switchCommands: ReadonlySet<string>,
  interactiveTuiCommands: ReadonlySet<string>,
): SlashCommandClassification {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) {
    return { kind: 'normal', command: '' };
  }
  const cmdToken = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (switchCommands.has(cmdToken)) {
    return { kind: 'session_switch', command: cmdToken };
  }
  if (interactiveTuiCommands.has(cmdToken)) {
    return { kind: 'interactive_tui', command: cmdToken };
  }
  return { kind: 'normal', command: cmdToken };
}
