import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getServerLogPath } from '../server-runner.js';

const execFileAsync = promisify(execFile);

const MAC_LABEL = 'com.pocket-agent.server';
const LINUX_SERVICE = 'pocket-agent.service';
const WIN_TASK_NAME = 'PocketAgentServer';

export interface AutostartConfigOptions {
  nodePath: string;
  entryScript: string;
  homeDir: string;
  dataDir: string;
  port: number;
  host: string;
  publicEndpoint?: string;
  envPath?: string;
}

export interface AutostartStatus {
  platform: NodeJS.Platform;
  supported: boolean;
  enabled: boolean;
  configPath: string;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function getAutostartFilePath(platform: NodeJS.Platform = process.platform): string {
  const home = os.homedir();
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`);
  }
  if (platform === 'linux') {
    return path.join(home, '.config', 'systemd', 'user', LINUX_SERVICE);
  }
  return path.join(home, '.pocket-agent', 'autostart.cmd');
}

export function buildLaunchdPlist(opts: AutostartConfigOptions): string {
  const logPath = getServerLogPath(opts.dataDir);
  const args = [
    opts.nodePath,
    opts.entryScript,
    'serve',
    '--autostart-child',
    '-p',
    String(opts.port),
    '--host',
    opts.host,
    ...(opts.publicEndpoint ? ['--public', opts.publicEndpoint] : []),
  ];

  const envEntries: Record<string, string> = {
    NODE_ENV: 'production',
    LAN_LISTEN: 'true',
    TRUST_PROXY: 'true',
    POCKET_AGENT_CLI_MODE: '1',
    HOST: opts.host,
    PORT: String(opts.port),
    PAGT_HOME: opts.homeDir,
    PATH: opts.envPath ?? process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin',
    ...(opts.publicEndpoint ? { PUBLIC_ENDPOINT: opts.publicEndpoint } : {}),
  };

  const argsXml = args.map((arg) => `      <string>${escapeXml(arg)}</string>`).join('\n');
  const envXml = Object.entries(envEntries)
    .map(
      ([k, v]) => `      <key>${escapeXml(k)}</key>\n      <string>${escapeXml(v)}</string>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key>
    <string>${MAC_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
${argsXml}
    </array>
    <key>EnvironmentVariables</key>
    <dict>
${envXml}
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <dict>
      <key>Crashed</key>
      <true/>
    </dict>
    <key>StandardOutPath</key>
    <string>${escapeXml(logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${escapeXml(logPath)}</string>
  </dict>
</plist>
`;
}

export function buildSystemdUnit(opts: AutostartConfigOptions): string {
  const quote = (s: string) => `"${s.replaceAll('"', '\\"')}"`;
  const cmdParts = [
    quote(opts.nodePath),
    quote(opts.entryScript),
    'serve',
    '--autostart-child',
    '-p',
    String(opts.port),
    '--host',
    opts.host,
    ...(opts.publicEndpoint ? ['--public', quote(opts.publicEndpoint)] : []),
  ];

  const envLines = [
    'NODE_ENV=production',
    'LAN_LISTEN=true',
    'TRUST_PROXY=true',
    'POCKET_AGENT_CLI_MODE=1',
    `HOST=${opts.host}`,
    `PORT=${opts.port}`,
    `PAGT_HOME=${opts.homeDir}`,
    `PATH=${opts.envPath ?? process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}`,
    ...(opts.publicEndpoint ? [`PUBLIC_ENDPOINT=${opts.publicEndpoint}`] : []),
  ];

  return `[Unit]
Description=Pocket Agent Local CLI Bridge Server
After=network-online.target

[Service]
Type=simple
ExecStart=${cmdParts.join(' ')}
Restart=on-failure
RestartSec=3
${envLines.map((line) => `Environment=${quote(line)}`).join('\n')}

[Install]
WantedBy=default.target
`;
}

export function getAutostartStatus(platform: NodeJS.Platform = process.platform): AutostartStatus {
  const supported = platform === 'darwin' || platform === 'linux' || platform === 'win32';
  const configPath = getAutostartFilePath(platform);
  const enabled = supported && fs.existsSync(configPath);
  return { platform, supported, enabled, configPath };
}

export async function enableAutostart(opts: AutostartConfigOptions): Promise<AutostartStatus> {
  const platform = process.platform;
  const configPath = getAutostartFilePath(platform);
  await fsp.mkdir(path.dirname(configPath), { recursive: true, mode: 0o700 });
  await fsp.mkdir(opts.dataDir, { recursive: true, mode: 0o700 });

  if (platform === 'darwin') {
    const plist = buildLaunchdPlist(opts);
    await fsp.writeFile(configPath, plist, { encoding: 'utf8', mode: 0o644 });
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    const domain = `gui/${uid}`;
    await execFileAsync('launchctl', ['bootout', `${domain}/${MAC_LABEL}`]).catch(() => undefined);
    try {
      await execFileAsync('launchctl', ['bootstrap', domain, configPath]);
    } catch {
      await execFileAsync('launchctl', ['load', '-w', configPath]);
    }
    return { platform, supported: true, enabled: true, configPath };
  }

  if (platform === 'linux') {
    const unit = buildSystemdUnit(opts);
    await fsp.writeFile(configPath, unit, { encoding: 'utf8', mode: 0o644 });
    await execFileAsync('systemctl', ['--user', 'daemon-reload']);
    await execFileAsync('systemctl', ['--user', 'enable', '--now', LINUX_SERVICE]);
    return { platform, supported: true, enabled: true, configPath };
  }

  if (platform === 'win32') {
    const cmdLine = `"${opts.nodePath}" "${opts.entryScript}" serve --autostart-child -p ${opts.port} --host ${opts.host}${
      opts.publicEndpoint ? ` --public "${opts.publicEndpoint}"` : ''
    }`;
    await fsp.writeFile(
      configPath,
      `@echo off\r\nset POCKET_AGENT_CLI_MODE=1\r\nset PAGT_HOME=${opts.homeDir}\r\n${cmdLine}\r\n`,
      'utf8',
    );
    await execFileAsync(
      'schtasks',
      [
        '/Create',
        '/F',
        '/SC',
        'ONLOGON',
        '/TN',
        WIN_TASK_NAME,
        '/TR',
        `"${configPath}"`,
      ],
      { timeout: 8000 },
    );
    return { platform, supported: true, enabled: true, configPath };
  }

  throw new Error(`当前操作系统 (${platform}) 暂不支持自动注册开机自启`);
}

export async function stopAutostartRuntime(): Promise<void> {
  const platform = process.platform;
  const configPath = getAutostartFilePath(platform);

  if (platform === 'darwin') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    const domain = `gui/${uid}`;
    await execFileAsync('launchctl', ['bootout', `${domain}/${MAC_LABEL}`]).catch(async () => {
      if (fs.existsSync(configPath)) {
        await execFileAsync('launchctl', ['unload', configPath]).catch(() => undefined);
      }
    });
    return;
  }

  if (platform === 'linux') {
    await execFileAsync('systemctl', ['--user', 'stop', LINUX_SERVICE]).catch(() => undefined);
    return;
  }

  if (platform === 'win32') {
    await execFileAsync('schtasks', ['/End', '/TN', WIN_TASK_NAME], {
      windowsHide: true,
      timeout: 4000,
    }).catch(() => undefined);
  }
}

export async function disableAutostart(): Promise<AutostartStatus> {
  const platform = process.platform;
  const configPath = getAutostartFilePath(platform);

  if (platform === 'darwin') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    const domain = `gui/${uid}`;
    await execFileAsync('launchctl', ['bootout', `${domain}/${MAC_LABEL}`]).catch(async () => {
      if (fs.existsSync(configPath)) {
        await execFileAsync('launchctl', ['unload', '-w', configPath]).catch(() => undefined);
      }
    });
    await fsp.rm(configPath, { force: true });
    return { platform, supported: true, enabled: false, configPath };
  }

  if (platform === 'linux') {
    await execFileAsync('systemctl', ['--user', 'disable', '--now', LINUX_SERVICE]).catch(() => undefined);
    await fsp.rm(configPath, { force: true });
    await execFileAsync('systemctl', ['--user', 'daemon-reload']).catch(() => undefined);
    return { platform, supported: true, enabled: false, configPath };
  }

  if (platform === 'win32') {
    await execFileAsync('schtasks', ['/Delete', '/F', '/TN', WIN_TASK_NAME], {
      timeout: 8000,
    }).catch(() => undefined);
    await fsp.rm(configPath, { force: true });
    return { platform, supported: true, enabled: false, configPath };
  }

  return { platform, supported: false, enabled: false, configPath };
}
