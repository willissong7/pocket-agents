import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ensureAgentsConfigFile,
  loadAgentsConfig,
  resolveAgentCwd,
} from '../config/agents-config.js';
import { loadServerConfig, normalizePublicEndpoint } from '../config/env.js';
import { DeviceStore, summarizeUserAgent } from '../auth/device-store.js';
import { buildLaunchdPlist, buildSystemdUnit } from './autostart.js';
import { parseWindowsNetstatListeningPid } from './daemon.js';
import { clearLogFile, readLogTailLines, rotateLogIfNeeded } from './log-rotator.js';
import { resolveWebDistDir } from '../static-web.js';

describe('CLI config, path resolution, SQLite DeviceStore, log rotation, and autostart', () => {
  it('resolves ~, relative paths, and falls back gracefully when cwd does not exist', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pa-cwd-test-'));
    try {
      expect(resolveAgentCwd('~', tmpDir, tmpDir)).toBe(os.homedir());
      expect(resolveAgentCwd('.', tmpDir, os.homedir())).toBe(tmpDir);
      expect(resolveAgentCwd('/non-existent-dir-pocket-agent-xyz', tmpDir, tmpDir)).toBe(tmpDir);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('ignores generic DATA_DIR and uses PAGT_HOME as the sole directory env var', () => {
    const ignored = loadServerConfig({
      NODE_ENV: 'test',
      DATA_DIR: '/tmp/unrelated-project-data',
    });
    expect(ignored.homeDir).toBe(path.join(os.homedir(), '.pocket-agent'));
    expect(ignored.dataDir).toBe(path.join(os.homedir(), '.pocket-agent', 'data'));

    const custom = loadServerConfig({
      NODE_ENV: 'test',
      PAGT_HOME: '/tmp/custom-pagt-home',
    });
    expect(custom.homeDir).toBe(path.resolve('/tmp/custom-pagt-home'));
    expect(custom.dataDir).toBe(path.resolve('/tmp/custom-pagt-home', 'data'));
    expect(custom.agentsConfigPath).toBe(
      path.resolve('/tmp/custom-pagt-home', 'agents.config.json'),
    );
  });

  it('normalizes publicEndpoint by auto-prepending https:// for bare domains and preserving explicit schemes', () => {
    expect(normalizePublicEndpoint('')).toBeUndefined();
    expect(normalizePublicEndpoint('   ')).toBeUndefined();
    expect(normalizePublicEndpoint('pa.example.com')).toBe('https://pa.example.com');
    expect(normalizePublicEndpoint('pa.example.com:28443/')).toBe('https://pa.example.com:28443');
    expect(normalizePublicEndpoint('https://pa.example.com///')).toBe('https://pa.example.com');
    expect(normalizePublicEndpoint('http://1.2.3.4:3100/')).toBe('http://1.2.3.4:3100');
    expect(() => normalizePublicEndpoint('not a valid url :::')).toThrow();
  });

  it('auto-initializes default agents.config.json when missing and loads resolved items', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pa-init-cfg-'));
    const cfgPath = path.join(tmpDir, 'agents.config.json');
    try {
      const first = await ensureAgentsConfigFile(cfgPath);
      expect(first.created).toBe(true);
      const second = await ensureAgentsConfigFile(cfgPath);
      expect(second.created).toBe(false);

      const agents = await loadAgentsConfig(cfgPath);
      expect(agents.map((a) => a.id)).toEqual(['codex', 'claude', 'agy', 'opencode', 'pi']);
      expect(agents[0]?.cwd).toBe(os.homedir());
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates valid launchd plist and systemd unit with PAGT_HOME and locked node path', () => {
    const opts = {
      nodePath: '/usr/local/bin/node',
      entryScript: '/opt/pocket-agent/dist/bin.js',
      homeDir: '/Users/alice/.pocket-agent',
      dataDir: '/Users/alice/.pocket-agent/data',
      port: 3100,
      host: '0.0.0.0',
      publicEndpoint: 'https://pa.example.com',
      envPath: '/usr/local/bin:/usr/bin:/bin',
    };

    const plist = buildLaunchdPlist(opts);
    expect(plist).toContain('<string>com.pocket-agent.server</string>');
    expect(plist).toContain('<key>PAGT_HOME</key>');
    expect(plist).toContain('<string>/Users/alice/.pocket-agent</string>');
    expect(plist).toContain('<string>--autostart-child</string>');
    expect(plist).toContain('<key>KeepAlive</key>');
    expect(plist).toContain('<key>Crashed</key>');
    expect(plist).not.toContain('<key>KeepAlive</key>\n    <true/>');

    const unit = buildSystemdUnit(opts);
    expect(unit).toContain(
      'ExecStart="/usr/local/bin/node" "/opt/pocket-agent/dist/bin.js" serve --autostart-child -p 3100 --host 0.0.0.0 --public "https://pa.example.com"',
    );
    expect(unit).toContain('Environment="PAGT_HOME=/Users/alice/.pocket-agent"');
    expect(unit).toContain('WantedBy=default.target');
  });

  it('rotates server.log with copytruncate, caps archive count, reads tail, and clears cleanly', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pa-log-rot-'));
    const logPath = path.join(tmpDir, 'server.log');
    try {
      await fsp.writeFile(logPath, 'A'.repeat(200), 'utf8');
      expect(await rotateLogIfNeeded(logPath, { maxBytes: 100, maxFiles: 2 })).toBe(true);
      expect((await fsp.stat(logPath)).size).toBe(0);
      expect(fs.existsSync(`${logPath}.1`)).toBe(true);

      await fsp.writeFile(logPath, 'B'.repeat(200), 'utf8');
      expect(await rotateLogIfNeeded(logPath, { maxBytes: 100, maxFiles: 2 })).toBe(true);
      expect(fs.existsSync(`${logPath}.2`)).toBe(true);

      await fsp.writeFile(logPath, 'C'.repeat(200), 'utf8');
      expect(await rotateLogIfNeeded(logPath, { maxBytes: 100, maxFiles: 2 })).toBe(true);
      expect(fs.existsSync(`${logPath}.3`)).toBe(false);

      await fsp.writeFile(logPath, 'line1\nline2\nline3\nline4\n', 'utf8');
      const tail = await readLogTailLines(logPath, 2);
      expect(tail.text.trim()).toBe('line4');

      expect(await clearLogFile(logPath)).toBe(true);
      expect((await fsp.stat(logPath)).size).toBe(0);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists devices in SQLite with IP tracking, migrates legacy devices.json, and prunes inactive', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pa-sqlite-dev-'));
    try {
      const oldTs = Date.now() - 40 * 24 * 60 * 60 * 1000;
      await fsp.writeFile(
        path.join(tmpDir, 'devices.json'),
        JSON.stringify({
          version: 1,
          devices: [
            {
              deviceId: 'dev-legacy01',
              deviceName: 'Old-Phone',
              publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAElegacy',
              sigFormat: 'ieee-p1363',
              fingerprint: '1111 2222 3333 4444',
              createdAt: oldTs,
              lastSeenAt: oldTs,
            },
          ],
        }),
        'utf8',
      );

      const store = new DeviceStore(tmpDir);
      await store.load();
      expect(fs.existsSync(path.join(tmpDir, 'pocket-agent.db'))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, 'devices.json.migrated.bak'))).toBe(true);
      expect(store.getDevice('dev-legacy01')?.deviceName).toBe('Old-Phone');

      const added = await store.addDevice({
        deviceName: 'My-iPhone-15',
        publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEfresh',
        sigFormat: 'ieee-p1363',
        fingerprint: 'aaaa bbbb cccc dddd',
        pairedIp: '192.168.1.50',
        userAgent: summarizeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1'),
      });
      expect(added.pairedIp).toBe('192.168.1.50');
      expect(added.lastIp).toBe('192.168.1.50');
      expect(added.userAgent).toBe('iOS / Safari');

      await store.touch(added.deviceId, '10.37.38.254');
      expect(store.getDevice(added.deviceId)?.lastIp).toBe('10.37.38.254');

      const pruned = await store.pruneInactive(30);
      expect(pruned).toEqual(['dev-legacy01']);
      expect(store.listDevices().map((d) => d.deviceId)).toEqual([added.deviceId]);

      const audits = store.listAuditLogs(10);
      expect(audits.some((a) => a.action === 'pair' && a.clientIp === '192.168.1.50')).toBe(true);
      expect(audits.some((a) => a.action === 'connect' && a.clientIp === '10.37.38.254')).toBe(true);
      store.close();
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('resolves web dist directory when index.html exists in bundle dir', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pa-web-dir-'));
    const bundledWeb = path.join(tmpDir, 'web');
    try {
      await fsp.mkdir(bundledWeb, { recursive: true });
      await fsp.writeFile(path.join(bundledWeb, 'index.html'), '<html></html>', 'utf8');
      expect(resolveWebDistDir(tmpDir)).toBe(bundledWeb);
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses Windows netstat -ano listening PID across IPv4, IPv6, and localized states', () => {
    const sampleEn = [
      'Active Connections',
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       904',
      '  TCP    192.168.1.138:3100     192.168.1.99:54122     ESTABLISHED     8888',
      '  TCP    0.0.0.0:3100           0.0.0.0:0              LISTENING       24680',
    ].join('\r\n');
    expect(parseWindowsNetstatListeningPid(sampleEn, 3100, 9999)).toBe(24680);
    expect(parseWindowsNetstatListeningPid(sampleEn, 3100, 24680)).toBeNull();
    expect(parseWindowsNetstatListeningPid(sampleEn, 3200, 9999)).toBeNull();

    const sampleZhIpv6 = [
      '  TCP    [::]:3100              [::]:0                 侦听            31337',
    ].join('\r\n');
    expect(parseWindowsNetstatListeningPid(sampleZhIpv6, 3100, 9999)).toBe(31337);
  });
});
