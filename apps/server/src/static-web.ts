import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ico': 'image/x-icon',
};

export interface StaticWebOptions {
  trustProxy?: boolean;
  explicitPublicEndpoint?: string;
}

export function sanitizeBasePath(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '/') return '';
  // 仅允许安全 URL 路径字符，防止注入 HTML 属性或路径穿越
  if (trimmed.includes('..') || !/^\/[a-zA-Z0-9/_-]+$/.test(trimmed)) {
    return '';
  }
  const normalized = trimmed.replace(/\/+$/, '');
  return normalized === '/' ? '' : normalized;
}

export function resolveRequestBasePath(
  headers: Record<string, string | string[] | undefined>,
  options?: StaticWebOptions,
): string {
  if (options?.trustProxy) {
    const rawPrefix = headers['x-forwarded-prefix'];
    const firstPrefix =
      typeof rawPrefix === 'string'
        ? rawPrefix.split(',')[0]
        : Array.isArray(rawPrefix)
          ? rawPrefix[0]
          : undefined;
    const sanitizedPrefix = sanitizeBasePath(firstPrefix);
    if (sanitizedPrefix) {
      return sanitizedPrefix;
    }
  }

  if (options?.explicitPublicEndpoint) {
    try {
      const publicUrl = new URL(options.explicitPublicEndpoint);
      const publicBasePath = sanitizeBasePath(publicUrl.pathname);
      if (publicBasePath) {
        const rawHost = typeof headers.host === 'string' ? headers.host.trim().toLowerCase() : '';
        const rawFwdHost =
          options.trustProxy && typeof headers['x-forwarded-host'] === 'string'
            ? headers['x-forwarded-host'].split(',')[0]?.trim().toLowerCase() ?? ''
            : '';
        const expectedHost = publicUrl.host.toLowerCase();
        const expectedHostname = publicUrl.hostname.toLowerCase();
        const matchesPublicHost = (candidate: string): boolean => {
          if (!candidate) return false;
          const candidateHostname = candidate.replace(/:\d+$/, '');
          return candidate === expectedHost || candidateHostname === expectedHostname;
        };
        if (matchesPublicHost(rawHost) || matchesPublicHost(rawFwdHost)) {
          return publicBasePath;
        }
      }
    } catch {
      // ignore invalid URL
    }
  }

  return '';
}

export function injectBasePathIntoHtml(html: string, basePath: string): string {
  const safeBase = sanitizeBasePath(basePath);
  const baseHref = safeBase ? `${safeBase}/` : '/';
  const injection = `<base href="${baseHref}" /><meta name="pagt-base" content="${safeBase}" />`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n    ${injection}`);
  }
  return `${injection}\n${html}`;
}

export function resolveWebDistDir(currentDir: string = import.meta.dirname): string | undefined {
  const candidates = [
    path.resolve(currentDir, 'web'),
    path.resolve(currentDir, '../web'),
    path.resolve(currentDir, '../../web/dist'),
    path.resolve(currentDir, '../../../apps/web/dist'),
  ];

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return undefined;
}

export function registerStaticWeb(
  app: FastifyInstance,
  webDistDir: string,
  options?: StaticWebOptions,
): void {
  const indexHtmlPath = path.join(webDistDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    return;
  }

  app.get('/*', async (req, reply) => {
    const rawUrl = req.url.split('?')[0] ?? '/';
    if (rawUrl.startsWith('/auth/') || rawUrl.startsWith('/socket.io/') || rawUrl === '/health') {
      return reply.code(404).send({ error: 'Not Found' });
    }

    const relPath = rawUrl === '/' ? 'index.html' : rawUrl.replace(/^\/+/, '');
    const candidate = path.resolve(webDistDir, relPath);
    if (!candidate.startsWith(path.resolve(webDistDir))) {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    let targetFile = candidate;
    try {
      const stat = await fsp.stat(candidate);
      if (!stat.isFile()) {
        targetFile = indexHtmlPath;
      }
    } catch {
      targetFile = indexHtmlPath;
    }

    const ext = path.extname(targetFile);
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    if (targetFile === indexHtmlPath) {
      const rawHtml = await fsp.readFile(indexHtmlPath, 'utf8');
      const basePath = resolveRequestBasePath(req.headers, options);
      const renderedHtml = injectBasePathIntoHtml(rawHtml, basePath);
      return reply.type(contentType).send(renderedHtml);
    }

    const data = await fsp.readFile(targetFile);
    return reply.type(contentType).send(data);
  });
}
