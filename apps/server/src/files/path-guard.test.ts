import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluateFilePath, isSensitivePath, parseFileReference } from './path-guard.js';

describe('parseFileReference', () => {
  it('parses file:// URI with #L line range and percent encoding', () => {
    const res = parseFileReference('file:///Users/demo/my%20notes/spec.md#L10-L25');
    expect(res.isUri).toBe(true);
    expect(res.rawPath).toBe('/Users/demo/my notes/spec.md');
    expect(res.lineStart).toBe(10);
    expect(res.lineEnd).toBe(25);
  });

  it('parses colon line and column anchors', () => {
    const res = parseFileReference('apps/server/src/app.ts:42:8');
    expect(res.isUri).toBe(false);
    expect(res.rawPath).toBe('apps/server/src/app.ts');
    expect(res.lineStart).toBe(42);
    expect(res.col).toBe(8);
  });

  it('rejects null bytes and remote urls', () => {
    expect(parseFileReference('https://example.com/a.ts').invalidReason).toBeTruthy();
    expect(parseFileReference('src/a.ts\0.png').invalidReason).toBeTruthy();
  });
});

describe('isSensitivePath', () => {
  it('blocks credentials while allowing .env.example', () => {
    expect(isSensitivePath('/work/.env')).toBe(true);
    expect(isSensitivePath('/work/.env.production')).toBe(true);
    expect(isSensitivePath('/work/.env.example')).toBe(false);
    expect(isSensitivePath('/work/certs/server.pem')).toBe(true);
    expect(isSensitivePath('/home/u/.ssh/id_ed25519')).toBe(true);
    expect(isSensitivePath('/work/.git/config')).toBe(true);
    expect(isSensitivePath('/work/data.sqlite', ['*.sqlite'])).toBe(true);
  });
});

describe('evaluateFilePath sandbox', () => {
  let tmpRoot = '';
  let workspaceDir = '';
  let whitelistDir = '';
  let outsideDir = '';

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pagt-guard-'));
    workspaceDir = path.join(tmpRoot, 'workspace');
    whitelistDir = path.join(tmpRoot, 'notes');
    outsideDir = path.join(tmpRoot, 'outside');
    await fs.mkdir(path.join(workspaceDir, 'src'), { recursive: true });
    await fs.mkdir(whitelistDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });

    await fs.writeFile(path.join(workspaceDir, 'src/app.ts'), 'console.log(1);\n');
    await fs.writeFile(path.join(workspaceDir, '.env.local'), 'SECRET=123\n');
    await fs.writeFile(path.join(whitelistDir, 'plan.md'), '# Plan\n');
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'top secret\n');
    await fs.symlink(
      path.join(outsideDir, 'secret.txt'),
      path.join(workspaceDir, 'src/escape-link.txt'),
    );
  });

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('allows files inside session cwd and CLI whitelist', async () => {
    const insideCwd = await evaluateFilePath({
      rawRef: 'src/app.ts:1',
      sessionCwd: workspaceDir,
      allowedDirs: [],
    });
    expect(insideCwd.status).toBe('ok');
    expect(insideCwd.lineStart).toBe(1);

    const insideWhitelist = await evaluateFilePath({
      rawRef: `file://${path.join(whitelistDir, 'plan.md')}`,
      sessionCwd: workspaceDir,
      allowedDirs: [whitelistDir],
    });
    expect(insideWhitelist.status).toBe('ok');
  });

  it('blocks directory traversal and symlink escapes outside allowed roots', async () => {
    const traversal = await evaluateFilePath({
      rawRef: '../outside/secret.txt',
      sessionCwd: workspaceDir,
      allowedDirs: [whitelistDir],
    });
    expect(traversal.status).toBe('outside_whitelist');
    expect(traversal.suggestedAllowDir).toBe(await fs.realpath(outsideDir));

    const symlinkEscape = await evaluateFilePath({
      rawRef: 'src/escape-link.txt',
      sessionCwd: workspaceDir,
      allowedDirs: [whitelistDir],
    });
    expect(symlinkEscape.status).toBe('outside_whitelist');
  });

  it('blocks sensitive files even inside workspace cwd', async () => {
    const envRes = await evaluateFilePath({
      rawRef: '.env.local',
      sessionCwd: workspaceDir,
      allowedDirs: [],
    });
    expect(envRes.status).toBe('sensitive_blocked');
  });
});
