import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(cliRoot, '../..');
const distDir = path.join(cliRoot, 'dist');
const webSrcDist = path.join(repoRoot, 'apps/web/dist');
const webOutDir = path.join(distDir, 'web');

await fsp.rm(distDir, { recursive: true, force: true });
await fsp.mkdir(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(cliRoot, 'src/bin.ts')],
  outfile: path.join(distDir, 'bin.js'),
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: false,
  banner: {
    js: '#!/usr/bin/env node',
  },
  external: [
    '@fastify/cors',
    'fastify',
    'node-pty',
    'qrcode-terminal',
    'socket.io',
    'zod',
  ],
});

await fsp.chmod(path.join(distDir, 'bin.js'), 0o755);

if (fs.existsSync(path.join(webSrcDist, 'index.html'))) {
  await fsp.cp(webSrcDist, webOutDir, { recursive: true });
} else {
  console.warn('[pocket-agent cli build] apps/web/dist not found; skipping web bundle copy.');
}

console.log('[pocket-agent cli build] Built minified dist/bin.js and bundled web assets.');
