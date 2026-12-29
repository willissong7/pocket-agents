import os from 'node:os';
import path from 'node:path';
import type { ParsedSessionLine } from '../session-parsers.js';
import {
  classifySlashCommandFromSets,
  extractUuidOrBasename,
  resolveHomeRelativePath,
  type AgentProviderStrategy,
  type ProviderResolvedRoots,
  type ProviderRootConfigOverride,
  type SlashCommandClassification,
} from './types.js';

const PI_SWITCH_COMMANDS = new Set(['/resume', '/session', '/sessions', '/new', '/clear']);
const PI_TUI_COMMANDS = new Set(['/model', '/settings', '/help']);

function extractPiText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.text === 'string' && obj.text.trim()) {
      parts.push(obj.text.trim());
    }
  }
  return parts.join('\n').trim();
}

export class PiProviderStrategy implements AgentProviderStrategy {
  readonly provider = 'pi' as const;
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
      return { sessionsDir: path.join(homeDir, 'sessions'), homeDir, source: 'config' };
    }
    if (env.PI_CODING_AGENT_DIR?.trim()) {
      const homeDir = resolveHomeRelativePath(env.PI_CODING_AGENT_DIR, osHome);
      return { sessionsDir: path.join(homeDir, 'sessions'), homeDir, source: 'env' };
    }

    const defaultHome = path.join(osHome, '.pi', 'agent');
    return {
      sessionsDir: path.join(defaultHome, 'sessions'),
      homeDir: defaultHome,
      source: 'default',
    };
  }

  buildResumeArgs(sessionId: string): string[] {
    return ['--session', sessionId];
  }

  buildInitialPromptArgs(prompt: string): string[] {
    return ['--', prompt];
  }

  classifySlashInput(input: string): SlashCommandClassification {
    return classifySlashCommandFromSets(input, PI_SWITCH_COMMANDS, PI_TUI_COMMANDS);
  }

  extractFallbackSessionId(filePath: string): string {
    return extractUuidOrBasename(filePath);
  }

  matchesSessionFile(filePath: string): boolean {
    return filePath.endsWith('.jsonl');
  }

  isPathSubagent(_filePath: string): boolean {
    return false;
  }

  parseJsonlLine(rawLine: string, lineIndex: number): ParsedSessionLine | null {
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(rawLine) as Record<string, unknown>;
    } catch {
      return null;
    }

    const type = typeof obj.type === 'string' ? obj.type : '';
    const ts =
      typeof obj.timestamp === 'string'
        ? Date.parse(obj.timestamp) || Date.now()
        : typeof obj.timestamp === 'number'
          ? obj.timestamp
          : Date.now();

    if (type === 'session') {
      const sessionId = typeof obj.id === 'string' ? obj.id : undefined;
      const cwd = typeof obj.cwd === 'string' ? obj.cwd : undefined;
      return { sessionId, cwd };
    }

    if (type === 'message' && obj.message && typeof obj.message === 'object') {
      const msg = obj.message as Record<string, unknown>;
      const role = typeof msg.role === 'string' ? msg.role : '';
      const text = extractPiText(msg.content);
      const errMsg = typeof msg.errorMessage === 'string' ? msg.errorMessage.trim() : '';

      if (role === 'user' && text) {
        return {
          userTitle: text.slice(0, 80),
          hasUserInput: true,
          card: {
            id: `pi-u-${lineIndex + 1}`,
            timestamp: ts,
            card: {
              kind: 'user',
              title: '你的指令',
              body: text,
            },
          },
        };
      }

      if (role === 'assistant' && (text || errMsg)) {
        return {
          card: {
            id: `pi-a-${lineIndex + 1}`,
            timestamp: ts,
            card: {
              kind: errMsg && !text ? 'error' : 'summary',
              title: errMsg && !text ? 'Pi Agent 报错' : 'Pi Agent 回复',
              body: text || errMsg,
            },
          },
        };
      }
    }

    return null;
  }
}
