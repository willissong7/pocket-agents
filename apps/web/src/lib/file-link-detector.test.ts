import { describe, expect, it } from 'vitest';
import {
  classifyHrefTarget,
  extractCandidateFileRefs,
  extractInlineCodeFileRef,
  splitHighlightedHtmlLines,
} from './file-link-detector.js';

describe('file-link-detector', () => {
  it('filters common non-file false positives while preserving real paths with anchors', () => {
    expect(extractInlineCodeFileRef('v1.2.3')).toBeNull();
    expect(extractInlineCodeFileRef('application/json')).toBeNull();
    expect(extractInlineCodeFileRef('12/34')).toBeNull();
    expect(extractInlineCodeFileRef('https://example.com/app.ts')).toBeNull();
    expect(extractInlineCodeFileRef('rm -rf dist')).toBeNull();
    expect(extractInlineCodeFileRef('/api/v1/users')).toBeNull();

    const tsRef = extractInlineCodeFileRef('apps/server/src/app.ts:42-50');
    expect(tsRef).toEqual({
      rawRef: 'apps/server/src/app.ts:42-50',
      lineStart: 42,
      lineEnd: 50,
    });

    const mkRef = extractInlineCodeFileRef('Makefile');
    expect(mkRef).toEqual({
      rawRef: 'Makefile',
      lineStart: undefined,
      lineEnd: undefined,
    });
  });

  it('extracts markdown links and inline code paths while ignoring fenced code blocks', () => {
    const md = [
      'Check [design](file:///tmp/design.md#L10) and `apps/web/src/App.tsx:12`.',
      '',
      '```ts',
      'const fake = "src/inside/fence.ts";',
      '```',
      '',
      'Also ignore `v2.0.1` and `text/plain`.',
    ].join('\n');

    const candidates = extractCandidateFileRefs(md);
    expect(candidates).toEqual([
      { rawRef: 'file:///tmp/design.md#L10', source: 'explicit_uri' },
      { rawRef: 'apps/web/src/App.tsx:12', source: 'inline_code' },
    ]);
  });

  it('classifies href targets cleanly', () => {
    expect(classifyHrefTarget('#section')).toBe('hash_anchor');
    expect(classifyHrefTarget('file:///Users/a/b.md')).toBe('explicit_uri');
    expect(classifyHrefTarget('https://github.com')).toBe('remote_url');
    expect(classifyHrefTarget('./requirements.md')).toBe('markdown_link');
  });

  it('splits multi-line highlight.js span tags safely across line breaks', () => {
    const html = '<span class="hljs-comment">/* line 1\nline 2 */</span>\nconst x = 1;';
    const lines = splitHighlightedHtmlLines(html);
    expect(lines).toEqual([
      '<span class="hljs-comment">/* line 1</span>',
      '<span class="hljs-comment">line 2 */</span>',
      'const x = 1;',
    ]);
  });
});
