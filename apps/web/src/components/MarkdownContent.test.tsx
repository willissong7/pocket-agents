import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownContent } from './MarkdownContent.js';
import * as mermaidRenderer from './mermaid-renderer.js';

afterEach(() => {
  cleanup();
});

describe('MarkdownContent rich rendering', () => {
  it('renders Mermaid SVG when fence is closed and falls back cleanly on syntax errors', async () => {
    const spy = vi
      .spyOn(mermaidRenderer, 'renderMermaidSvg')
      .mockResolvedValueOnce({ ok: true, svg: '<svg viewBox="0 0 120 40"><rect width="10" height="10"/></svg>' })
      .mockResolvedValueOnce({ ok: false, error: 'Parse error' });

    const { rerender } = render(
      <MarkdownContent content={'```mermaid\nflowchart TD\n  A --> B\n```'} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mermaid-zoom-btn')).toBeTruthy();
    });

    rerender(
      <MarkdownContent content={'```mermaid\nflowchart TD\n  broken((\n```'} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mermaid-fallback-banner')).toBeTruthy();
    });

    spy.mockRestore();
  });

  it('defers Mermaid compilation while streaming fence is unclosed', () => {
    const spy = vi.spyOn(mermaidRenderer, 'renderMermaidSvg');
    render(
      <MarkdownContent
        isTyping
        content={'```mermaid\nsequenceDiagram\n  Phone->>Host: pair'}
      />,
    );
    expect(screen.getByText(/流式接收中，代码块闭合后自动渲染图表/)).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('preserves generic type text like Promise<void> while safely rendering KaTeX and <kbd>', async () => {
    render(
      <MarkdownContent
        content={
          'Generic: Promise<void>. Press <kbd>Esc</kbd>. Math: $E=mc^2$.\n\n- [x] Done'
        }
      />,
    );
    expect(screen.getByText(/Promise<void>/)).toBeTruthy();
    await waitFor(() => {
      const container = screen.getByTestId('markdown-content');
      expect(container.querySelector('kbd')?.textContent).toBe('Esc');
      expect(container.querySelector('.katex')).toBeTruthy();
    });
  });
});
