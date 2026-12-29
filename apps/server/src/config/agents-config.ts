import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentsConfigFileSchema, type AgentConfigItem } from '@pocket-agent/shared';

export function createDefaultAgentsConfig(): { agents: AgentConfigItem[] } {
  return {
    agents: [
      {
        id: 'codex',
        name: 'Codex CLI',
        command: 'codex',
        args: [],
        cwd: '~',
        adapterType: 'pty',
      },
      {
        id: 'claude',
        name: 'Claude Code',
        command: 'claude',
        args: [],
        cwd: '~',
        adapterType: 'pty',
      },
      {
        id: 'agy',
        name: 'AGY CLI',
        command: 'agy',
        args: [],
        cwd: '~',
        adapterType: 'pty',
      },
      {
        id: 'opencode',
        name: 'OpenCode',
        command: 'opencode',
        args: [],
        cwd: '~',
        adapterType: 'pty',
      },
      {
        id: 'pi',
        name: 'Pi Agent',
        command: 'pi',
        args: [],
        cwd: '~',
        adapterType: 'pty',
      },
    ],
  };
}

export function resolveAgentCwd(
  rawCwd: string,
  baseDir: string,
  fallbackDir: string = process.cwd(),
): string {
  const trimmed = rawCwd.trim();
  const home = os.homedir();
  let resolved: string;

  if (!trimmed || trimmed === '~') {
    resolved = home;
  } else if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    resolved = path.join(home, trimmed.slice(2));
  } else if (path.isAbsolute(trimmed)) {
    resolved = trimmed;
  } else {
    resolved = path.resolve(baseDir, trimmed);
  }

  if (fs.existsSync(resolved)) {
    return resolved;
  }

  if (fs.existsSync(fallbackDir)) {
    console.warn(
      `[PocketAgent] Configured cwd does not exist (${resolved}); falling back to ${fallbackDir}`,
    );
    return fallbackDir;
  }

  return home;
}

export async function ensureAgentsConfigFile(
  configPath: string,
  forceOverwrite = false,
): Promise<{ created: boolean; path: string }> {
  if (!forceOverwrite && fs.existsSync(configPath)) {
    return { created: false, path: configPath };
  }
  await fsp.mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 });
  const content = `${JSON.stringify(createDefaultAgentsConfig(), null, 2)}\n`;
  await fsp.writeFile(configPath, content, { encoding: 'utf8', mode: 0o600 });
  return { created: true, path: configPath };
}

export async function loadAgentsConfig(configPath: string): Promise<AgentConfigItem[]> {
  if (!fs.existsSync(configPath)) {
    await ensureAgentsConfigFile(configPath);
  }
  const raw = await fsp.readFile(configPath, 'utf8');
  const json: unknown = JSON.parse(raw);
  const parsed = agentsConfigFileSchema.parse(json);
  const baseDir = path.dirname(path.resolve(configPath));

  const seen = new Set<string>();
  const resolvedAgents: AgentConfigItem[] = [];
  for (const agent of parsed.agents) {
    if (seen.has(agent.id)) {
      throw new Error(`Duplicate agent id in config: ${agent.id}`);
    }
    seen.add(agent.id);
    resolvedAgents.push({
      ...agent,
      cwd: resolveAgentCwd(agent.cwd, baseDir),
    });
  }

  return resolvedAgents;
}
