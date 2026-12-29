import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileAccessStore } from '../config/file-access.js';
import { FileViewerService } from './file-service.js';

describe('FileAccessStore and FileViewerService', () => {
  let tmpRoot = '';
  let workspaceDir = '';
  let notesDir = '';
  let outsideDir = '';
  let store: FileAccessStore;
  let service: FileViewerService;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pagt-filesvc-'));
    workspaceDir = path.join(tmpRoot, 'ws');
    notesDir = path.join(tmpRoot, 'notes');
    outsideDir = path.join(tmpRoot, 'outside');
    await fs.mkdir(workspaceDir, { recursive: true });
    await fs.mkdir(notesDir, { recursive: true });
    await fs.mkdir(outsideDir, { recursive: true });

    store = new FileAccessStore(path.join(tmpRoot, 'file-access.json'));
    service = new FileViewerService(store);
  });

  afterEach(async () => {
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('adds, lists, removes directories and blocks filesystem root', async () => {
    await expect(store.addDir(path.parse(tmpRoot).root)).rejects.toThrow(/根目录/);
    const added = await store.addDir(notesDir);
    expect(added.added).toBe(true);
    const listed = await store.listDirs();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.exists).toBe(true);

    const removed = await store.removeDir('1');
    expect(removed.removedDir).toBe(await fs.realpath(notesDir));
  });

  it('masks resolvedPath on inline_code outside_whitelist while returning guidance on explicit_uri', async () => {
    const outsideFile = path.join(outsideDir, 'hidden.md');
    await fs.writeFile(outsideFile, '# Hidden\n');

    const results = await service.probeFiles(workspaceDir, [
      { rawRef: outsideFile, source: 'inline_code' },
      { rawRef: `file://${outsideFile}`, source: 'explicit_uri' },
    ]);

    expect(results[0]?.status).toBe('outside_whitelist');
    expect(results[0]?.resolvedPath).toBeUndefined();
    expect(results[0]?.suggestedAllowDir).toBeUndefined();

    expect(results[1]?.status).toBe('outside_whitelist');
    expect(results[1]?.suggestedAllowDir).toBe(await fs.realpath(outsideDir));
  });

  it('detects extensionless text vs binary via NUL sniff and windows large text around targetLine', async () => {
    await fs.writeFile(path.join(workspaceDir, 'Makefile'), 'all:\n\techo ok\n');
    await fs.writeFile(
      path.join(workspaceDir, 'raw.bin'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
    );

    const lines = Array.from({ length: 12_000 }, (_, i) => `line-${i + 1}: payload-${'x'.repeat(28)}`);
    await fs.writeFile(path.join(workspaceDir, 'big.ts'), `${lines.join('\n')}\n`);

    const makeRes = await service.readFile(workspaceDir, {
      sessionContext: { kind: 'agent', agentId: 'codex' },
      rawRef: 'Makefile',
      mode: 'auto',
      byteOffset: 0,
      maxBytes: 262_144,
    });
    expect(makeRes.ok).toBe(true);
    expect(makeRes.file?.viewerKind).toBe('text');
    expect(makeRes.file?.textContent).toContain('echo ok');

    const binRes = await service.readFile(workspaceDir, {
      sessionContext: { kind: 'agent', agentId: 'codex' },
      rawRef: 'raw.bin',
      mode: 'auto',
      byteOffset: 0,
      maxBytes: 262_144,
    });
    expect(binRes.ok).toBe(true);
    expect(binRes.file?.viewerKind).toBe('binary');
    expect(binRes.file?.base64Content).toBeTruthy();

    const bigRes = await service.readFile(workspaceDir, {
      sessionContext: { kind: 'agent', agentId: 'codex' },
      rawRef: 'big.ts:9500',
      mode: 'auto',
      byteOffset: 0,
      maxBytes: 65_536,
    });
    expect(bigRes.ok).toBe(true);
    expect(bigRes.file?.truncated).toBe(true);
    expect(bigRes.file?.startLineNumber).toBeGreaterThan(9000);
    expect(bigRes.file?.textContent).toContain('line-9500:');

    await fs.writeFile(path.join(workspaceDir, 'demo.html'), '<h1>Hello</h1>\n');
    const htmlRes = await service.readFile(workspaceDir, {
      sessionContext: { kind: 'agent', agentId: 'codex' },
      rawRef: 'demo.html',
      mode: 'auto',
      byteOffset: 0,
      maxBytes: 262_144,
    });
    expect(htmlRes.ok).toBe(true);
    expect(htmlRes.file?.viewerKind).toBe('html');
    expect(htmlRes.file?.mimeType).toBe('text/html');
    expect(htmlRes.file?.textContent).toContain('<h1>Hello</h1>');
  });
});
