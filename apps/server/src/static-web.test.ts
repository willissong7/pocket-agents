import { describe, expect, it } from 'vitest';
import {
  injectBasePathIntoHtml,
  resolveRequestBasePath,
  sanitizeBasePath,
} from './static-web.js';

describe('static-web basePath resolution & HTML injection', () => {
  it('sanitizes valid paths and rejects unsafe or traversal values', () => {
    expect(sanitizeBasePath('/pocket-agent/')).toBe('/pocket-agent');
    expect(sanitizeBasePath('/tools/pagt')).toBe('/tools/pagt');
    expect(sanitizeBasePath('/')).toBe('');
    expect(sanitizeBasePath('')).toBe('');
    expect(sanitizeBasePath('/../etc')).toBe('');
    expect(sanitizeBasePath('/foo" onclick="alert(1)')).toBe('');
  });

  it('derives basePath from explicitPublicEndpoint only when request host matches', () => {
    const options = {
      trustProxy: true,
      explicitPublicEndpoint: 'https://pa.example.com:28443/pocket-agent',
    };

    expect(resolveRequestBasePath({ host: 'pa.example.com:28443' }, options)).toBe('/pocket-agent');
    expect(resolveRequestBasePath({ host: 'pa.example.com' }, options)).toBe('/pocket-agent');
    expect(
      resolveRequestBasePath(
        { host: '127.0.0.1:3100', 'x-forwarded-host': 'pa.example.com:28443' },
        options,
      ),
    ).toBe('/pocket-agent');

    // LAN direct access should remain at root ''
    expect(resolveRequestBasePath({ host: '10.37.38.97:3100' }, options)).toBe('');
    expect(resolveRequestBasePath({ host: '127.0.0.1:3100' }, options)).toBe('');
  });

  it('allows X-Forwarded-Prefix override only when trustProxy is true', () => {
    expect(
      resolveRequestBasePath(
        { host: '127.0.0.1:3100', 'x-forwarded-prefix': '/custom/pa/' },
        { trustProxy: true, explicitPublicEndpoint: 'https://pa.example.com/pocket-agent' },
      ),
    ).toBe('/custom/pa');

    expect(
      resolveRequestBasePath(
        { host: '127.0.0.1:3100', 'x-forwarded-prefix': '/custom/pa/' },
        { trustProxy: false },
      ),
    ).toBe('');
  });

  it('injects <base> and <meta name="pagt-base"> into index.html <head>', () => {
    const html = '<!doctype html><html><head><title>PA</title></head><body></body></html>';

    const withSubpath = injectBasePathIntoHtml(html, '/pocket-agent');
    expect(withSubpath).toContain(
      '<base href="/pocket-agent/" /><meta name="pagt-base" content="/pocket-agent" />',
    );

    const withRoot = injectBasePathIntoHtml(html, '');
    expect(withRoot).toContain('<base href="/" /><meta name="pagt-base" content="" />');
  });
});
