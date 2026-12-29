import { describe, expect, it } from 'vitest';
import {
  closeUnbalancedCodeFence,
  getTrailingUnclosedMermaidCode,
  hasMathSyntax,
  hasWhitelistedHtmlTag,
  parseMermaidMeta,
} from './markdown-utils.js';

describe('markdown-utils', () => {
  it('closes unbalanced fenced code blocks without breaking balanced inline backticks', () => {
    const inlineOnly = 'Use `foo` and ```inline``` cleanly.';
    expect(closeUnbalancedCodeFence(inlineOnly)).toBe(inlineOnly);

    const openTs = 'Intro\n```typescript\nconst a = 1;';
    expect(closeUnbalancedCodeFence(openTs)).toBe('Intro\n```typescript\nconst a = 1;\n```');
  });

  it('detects only trailing unclosed mermaid fences during streaming', () => {
    const closedPlusOpen = [
      '```mermaid',
      'flowchart LR',
      '  A --> B',
      '```',
      '',
      '```mermaid',
      'sequenceDiagram',
      '  Phone->>Host: ping',
    ].join('\n');
    expect(getTrailingUnclosedMermaidCode(closedPlusOpen)).toBe(
      'sequenceDiagram\n  Phone->>Host: ping',
    );

    const closedAll = '```mermaid\nflowchart TD\n  A --> B\n```';
    expect(getTrailingUnclosedMermaidCode(closedAll)).toBeNull();
  });

  it('detects LaTeX math while ignoring standalone currency amounts', () => {
    expect(hasMathSyntax('Total cost is $100 or $25.50 USD.')).toBe(false);
    expect(hasMathSyntax('Inline $x^2 + y^2 = z^2$ formula.')).toBe(true);
    expect(hasMathSyntax('Block:\n$$\nE = mc^2\n$$')).toBe(true);
    expect(hasMathSyntax('Single var $x$')).toBe(true);
  });

  it('activates safe raw HTML only for whitelisted display tags, preserving generic types like Promise<void>', () => {
    expect(hasWhitelistedHtmlTag('Returns Promise<void> and Map<string, number>.')).toBe(false);
    expect(hasWhitelistedHtmlTag('Press <kbd>Esc</kbd> to stop.')).toBe(true);
    expect(hasWhitelistedHtmlTag('<details><summary>Log</summary>ok</details>')).toBe(true);
  });

  it('extracts Mermaid diagram type and explicit title metadata', () => {
    expect(parseMermaidMeta('sequenceDiagram\n  title: Auth Flow\n  A->>B: hi')).toEqual({
      type: 'sequence',
      tag: '时序链路',
      title: 'Auth Flow',
    });
    expect(parseMermaidMeta('flowchart TD\n  subgraph Core\n    A --> B\n  end')).toEqual({
      type: 'subgraph',
      tag: '架构子图',
      title: '系统架构与模块子图',
    });
  });
});
