import type { AgentConfigItem, ExternalSessionProvider } from '@pocket-agent/shared';
import { AgyProviderStrategy } from './agy-strategy.js';
import { ClaudeProviderStrategy } from './claude-strategy.js';
import { CodexProviderStrategy } from './codex-strategy.js';
import { OpenCodeProviderStrategy } from './opencode-strategy.js';
import { PiProviderStrategy } from './pi-strategy.js';
import type { AgentProviderStrategy } from './types.js';

export type {
  AgentProviderStrategy,
  ProviderResolvedRoots,
  ProviderRootConfigOverride,
  SlashCommandClassification,
} from './types.js';

const STRATEGIES: Record<ExternalSessionProvider, AgentProviderStrategy> = {
  codex: new CodexProviderStrategy(),
  claude: new ClaudeProviderStrategy(),
  agy: new AgyProviderStrategy(),
  opencode: new OpenCodeProviderStrategy(),
  pi: new PiProviderStrategy(),
};

export function isExternalProviderId(id: string): id is ExternalSessionProvider {
  return id === 'codex' || id === 'claude' || id === 'agy' || id === 'opencode' || id === 'pi';
}

export function getProviderStrategy(provider: ExternalSessionProvider): AgentProviderStrategy {
  return STRATEGIES[provider];
}

export function listProviderStrategies(): AgentProviderStrategy[] {
  return Object.values(STRATEGIES);
}

export function buildAgentWatcherOverrides(configs: AgentConfigItem[]): {
  codexDir?: string;
  claudeDir?: string;
  agyDir?: string;
  agyHomeDir?: string;
  opencodeDir?: string;
  opencodeHomeDir?: string;
  piDir?: string;
} {
  const overrides: {
    codexDir?: string;
    claudeDir?: string;
    agyDir?: string;
    agyHomeDir?: string;
    opencodeDir?: string;
    opencodeHomeDir?: string;
    piDir?: string;
  } = {};

  for (const cfg of configs) {
    if (!isExternalProviderId(cfg.id)) continue;
    const strategy = getProviderStrategy(cfg.id);
    const resolved = strategy.resolveRoots({
      sessionDir: cfg.sessionDir,
      appDataDir: cfg.appDataDir,
      cliArgs: cfg.args,
    });
    if (cfg.id === 'codex') overrides.codexDir = resolved.sessionsDir;
    if (cfg.id === 'claude') overrides.claudeDir = resolved.sessionsDir;
    if (cfg.id === 'agy') {
      overrides.agyDir = resolved.sessionsDir;
      overrides.agyHomeDir = resolved.homeDir;
    }
    if (cfg.id === 'opencode') {
      overrides.opencodeDir = resolved.sessionsDir;
      overrides.opencodeHomeDir = resolved.homeDir;
    }
    if (cfg.id === 'pi') overrides.piDir = resolved.sessionsDir;
  }
  return overrides;
}
