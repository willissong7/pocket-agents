import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileProbeAck, FileReadAck } from '@pocket-agent/shared';
import { MarkdownContent } from '../MarkdownContent.js';
import { FileViewerProvider } from '../../stores/file-viewer-store.js';
import { FileViewerSheet } from './FileViewerSheet.js';

afterEach(() => {
  cleanup();
});

describe('FileCapsule & FileViewerSheet integration', () => {
  it('upgrades verified paths to capsules, keeps false positives/missing inline code plain, and renders code line highlights', async () => {
    const probeFiles = vi.fn(async (): Promise<FileProbeAck> => ({
      ok: true,
      results: [
        {
          rawRef: 'src/app.ts:2-3',
          status: 'ok',
          fileName: 'app.ts',
          resolvedPath: '/repo/src/app.ts',
          viewerKind: 'code',
          language: 'typescript',
          lineStart: 2,
          lineEnd: 3,
        },
        {
          rawRef: 'src/missing.ts',
          status: 'not_found',
        },
        {
          rawRef: 'file:///outside/secret.md',
          status: 'outside_whitelist',
          fileName: 'secret.md',
          resolvedPath: '/outside/secret.md',
          suggestedAllowDir: '/outside',
          reason: '该文件位于当前会话工作区与 CLI 文件白名单之外',
        },
      ],
    }));

    const readFile = vi.fn(async (req): Promise<FileReadAck> => {
      if (req.rawRef.includes('src/app.ts')) {
        return {
          ok: true,
          status: 'ok',
          file: {
            resolvedPath: '/repo/src/app.ts',
            fileName: 'app.ts',
            extension: '.ts',
            viewerKind: 'code',
            language: 'typescript',
            mimeType: 'text/plain',
            sizeBytes: 48,
            mtimeMs: 1,
            lineStart: 2,
            lineEnd: 3,
            startLineNumber: 1,
            textContent: 'const a = 1;\nconst b = 2;\nconst c = 3;\n',
            byteOffset: 0,
            chunkBytes: 48,
            hasMore: false,
          },
        };
      }
      return {
        ok: false,
        status: 'outside_whitelist',
        reason: '无权访问',
        suggestedAllowDir: '/outside',
      };
    });

    // jsdom lacks scrollIntoView by default
    Element.prototype.scrollIntoView = vi.fn();

    render(
      <FileViewerProvider probeFiles={probeFiles} readFile={readFile}>
        <MarkdownContent
          fileContext={{ kind: 'agent', agentId: 'codex' }}
          content={
            '查看 `src/app.ts:2-3`、不存在的 `src/missing.ts`、版本号 `v1.2.3`，以及 [secret](file:///outside/secret.md)。'
          }
        />
        <FileViewerSheet />
      </FileViewerProvider>,
    );

    await waitFor(() => {
      const capsules = screen.getAllByTestId('file-capsule');
      expect(capsules).toHaveLength(2);
    });

    // Inline not_found stays plain code
    expect(screen.getByText('src/missing.ts').tagName).toBe('CODE');
    expect(screen.getByText('v1.2.3').tagName).toBe('CODE');

    // Click verified code capsule -> opens CodeFileView with line highlights
    const capsules = screen.getAllByTestId('file-capsule');
    fireEvent.click(capsules[0]!);

    await waitFor(() => {
      expect(screen.getByTestId('code-file-view')).toBeTruthy();
    });
    const highlightedRows = screen
      .getByTestId('code-file-view')
      .querySelectorAll('[data-highlighted="true"]');
    expect(highlightedRows).toHaveLength(2);

    fireEvent.click(screen.getByTestId('file-viewer-close'));

    // Click outside_whitelist explicit link -> opens CLI command guidance
    const outsideCapsule = screen
      .getAllByTestId('file-capsule')
      .find((el) => el.getAttribute('data-file-status') === 'outside_whitelist');
    expect(outsideCapsule).toBeTruthy();
    fireEvent.click(outsideCapsule!);

    await waitFor(() => {
      expect(screen.getByTestId('file-error-outside')).toBeTruthy();
    });
    expect(screen.getByText(/pagt config files add "\/outside"/)).toBeTruthy();

    // Closing via header ✕ closes the viewer
    fireEvent.click(screen.getByTestId('file-viewer-close'));
    expect(screen.queryByTestId('file-viewer-sheet')).toBeNull();
  });

  it('renders HTML files in sandboxed preview iframe by default and toggles to highlighted source', async () => {
    const htmlSource = '<!doctype html><html><body><h1>Hi Demo</h1></body></html>';
    const probeFiles = vi.fn(async (): Promise<FileProbeAck> => ({
      ok: true,
      results: [
        {
          rawRef: 'docs/demo.html',
          status: 'ok',
          fileName: 'demo.html',
          resolvedPath: '/repo/docs/demo.html',
          viewerKind: 'html',
          language: 'xml',
        },
      ],
    }));

    const readFile = vi.fn(async (): Promise<FileReadAck> => ({
      ok: true,
      status: 'ok',
      file: {
        resolvedPath: '/repo/docs/demo.html',
        fileName: 'demo.html',
        extension: '.html',
        viewerKind: 'html',
        language: 'xml',
        mimeType: 'text/html',
        sizeBytes: htmlSource.length,
        mtimeMs: 1,
        textContent: htmlSource,
        byteOffset: 0,
        chunkBytes: htmlSource.length,
        hasMore: false,
      },
    }));

    render(
      <FileViewerProvider probeFiles={probeFiles} readFile={readFile}>
        <MarkdownContent
          fileContext={{ kind: 'agent', agentId: 'codex' }}
          content={'查看交互稿 [演示稿](docs/demo.html)'}
        />
        <FileViewerSheet />
      </FileViewerProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('file-capsule')).toBeTruthy();
    });
    const linkBtn = screen.getByTestId('file-capsule');
    expect(linkBtn.className).toContain('decoration-current');
    expect(linkBtn.className).toContain('decoration-[1px]');

    fireEvent.click(linkBtn);

    await waitFor(() => {
      expect(screen.getByTestId('html-file-preview')).toBeTruthy();
    });
    const iframe = screen.getByTestId('html-file-preview') as HTMLIFrameElement;
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(iframe.getAttribute('data-viewport-mode')).toBe('fit');
    expect(iframe.style.width).toBe('1280px');
    expect(iframe.getAttribute('srcdoc') ?? iframe.srcdoc).toContain('<h1>Hi Demo</h1>');

    fireEvent.click(screen.getByTestId('html-vp-pan'));
    expect(screen.getByTestId('html-file-preview').getAttribute('data-viewport-mode')).toBe('pan');

    fireEvent.click(screen.getByTestId('html-vp-responsive'));
    expect(
      screen.getByTestId('html-file-preview').getAttribute('data-viewport-mode'),
    ).toBe('responsive');

    fireEvent.click(screen.getByTestId('html-mode-source'));
    await waitFor(() => {
      expect(screen.getByTestId('code-file-view')).toBeTruthy();
    });
  });
});
