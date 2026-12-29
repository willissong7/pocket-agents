import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FileSessionContext } from '@pocket-agent/shared';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useFileProbe } from '../hooks/use-file-probe.js';
import { classifyHrefTarget, extractInlineCodeFileRef } from '../lib/file-link-detector.js';
import { useOptionalFileViewer } from '../stores/file-viewer-store.js';
import { highlightCodeAsync, highlightCodeSyncIfReady } from './code-highlight.js';
import { FileCapsule } from './file-viewer/FileCapsule.js';
import {
  closeUnbalancedCodeFence,
  getTrailingUnclosedMermaidCode,
  hasMathSyntax,
  hasWhitelistedHtmlTag,
} from './markdown-utils.js';
import { MermaidBlock } from './MermaidBlock.js';
import {
  getCachedHtmlPlugins,
  getCachedMathPlugins,
  loadHtmlPlugins,
  loadMathPlugins,
} from './rich-markdown-plugins.js';
import { useTypewriterText } from './TypewriterText.js';

function CodeBlock({ language, code }: { language?: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(() =>
    highlightCodeSyncIfReady(code, language),
  );
  const codeRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const syncHit = highlightCodeSyncIfReady(code, language);
    if (syncHit !== null) {
      setHighlightedHtml(syncHit);
      return;
    }
    if (!language) {
      setHighlightedHtml(null);
      return;
    }
    let cancelled = false;
    void highlightCodeAsync(code, language).then((html) => {
      if (!cancelled) setHighlightedHtml(html);
    });
    return () => {
      cancelled = true;
    };
  }, [code, language]);

  useEffect(() => {
    if (!codeRef.current) return;
    if (highlightedHtml !== null) {
      codeRef.current.innerHTML = highlightedHtml;
    } else {
      codeRef.current.textContent = code;
    }
  }, [code, highlightedHtml]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="my-1.5 rounded-[10px] border border-[#1f293d] bg-[#070a10] overflow-hidden">
      <div className="flex items-center justify-between px-2.5 py-1 bg-[#0d1320] border-b border-[#1f293d] font-mono-code text-[10px] text-[#64748b]">
        <span>{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="rounded border border-[#1f293d] px-1.5 py-0.5 text-[10px] text-[#94a3b8] hover:border-[#38bdf8] hover:text-[#f1f5f9] cursor-pointer transition"
        >
          {copied ? '已复制 ✓' : '复制'}
        </button>
      </div>
      <pre className="m-0 p-2.5 overflow-x-auto font-mono-code text-[11.5px] leading-[1.55] text-[#e2e8f0]">
        <code ref={codeRef} className={highlightedHtml ? 'hljs' : undefined}>
          {code}
        </code>
      </pre>
    </div>
  );
}

function safeFileAwareUrlTransform(value: string): string {
  const trimmed = value.trim();
  if (/^file:\/\//i.test(trimmed)) return trimmed;
  if (/^(?:https?|mailto|tel):/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('#') || !/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  return '';
}

interface MarkdownContentProps {
  content: string;
  isTyping?: boolean;
  fileContext?: FileSessionContext;
  baseFilePath?: string;
}

export function MarkdownContent({
  content,
  isTyping = false,
  fileContext,
  baseFilePath,
}: MarkdownContentProps) {
  const viewer = useOptionalFileViewer();
  const getProbeResult = useFileProbe(content, fileContext, baseFilePath, isTyping);
  const trailingUnclosedMermaid = useMemo(
    () => (isTyping ? getTrailingUnclosedMermaidCode(content) : null),
    [content, isTyping],
  );
  const normalized = useMemo(
    () => (isTyping ? closeUnbalancedCodeFence(content) : content),
    [content, isTyping],
  );

  const needMath = useMemo(() => hasMathSyntax(normalized), [normalized]);
  const needHtml = useMemo(() => hasWhitelistedHtmlTag(normalized), [normalized]);

  const [mathBundle, setMathBundle] = useState(() => (needMath ? getCachedMathPlugins() : null));
  const [htmlBundle, setHtmlBundle] = useState(() => (needHtml ? getCachedHtmlPlugins() : null));

  useEffect(() => {
    if (!needMath || mathBundle) return;
    let cancelled = false;
    void loadMathPlugins().then((bundle) => {
      if (!cancelled) setMathBundle(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [needMath, mathBundle]);

  useEffect(() => {
    if (!needHtml || htmlBundle) return;
    let cancelled = false;
    void loadHtmlPlugins().then((bundle) => {
      if (!cancelled) setHtmlBundle(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [needHtml, htmlBundle]);

  const remarkPlugins = useMemo(() => {
    const list: NonNullable<React.ComponentProps<typeof Markdown>['remarkPlugins']> = [remarkGfm];
    if (needMath && mathBundle) {
      list.push(mathBundle.remarkMath);
    }
    return list;
  }, [needMath, mathBundle]);

  const rehypePlugins = useMemo(() => {
    const list: NonNullable<React.ComponentProps<typeof Markdown>['rehypePlugins']> = [];
    if (needHtml && htmlBundle) {
      list.push(htmlBundle.rehypeRaw, htmlBundle.rehypeSanitize);
    }
    if (needMath && mathBundle) {
      list.push(mathBundle.rehypeKatex);
    }
    return list;
  }, [needHtml, htmlBundle, needMath, mathBundle]);

  return (
    <div
      data-testid="markdown-content"
      className="md-prose text-[13.5px] leading-[1.55] text-[#f1f5f9] break-words"
    >
      <Markdown
        urlTransform={safeFileAwareUrlTransform}
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={{
          h1: ({ children }) => (
            <h1 className="text-[15px] font-bold text-[#f8fafc] mt-1.5 mb-1">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-[14.5px] font-bold text-[#f8fafc] mt-1.5 mb-1">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-[13.5px] font-bold text-[#f8fafc] mt-1 mb-0.5">{children}</h3>
          ),
          p: ({ children }) => <p className="my-1 last:mb-0 first:mt-0">{children}</p>,
          ul: ({ className, children }) => {
            const isTaskList = className?.includes('contains-task-list');
            return (
              <ul
                className={`my-1 space-y-1 text-[#e2e8f0] ${
                  isTaskList ? 'pl-1 list-none' : 'pl-4 list-disc'
                }`}
              >
                {children}
              </ul>
            );
          },
          ol: ({ children }) => (
            <ol className="my-1 pl-4 list-decimal space-y-1 text-[#e2e8f0]">{children}</ol>
          ),
          li: ({ className, children }) => (
            <li
              className={`leading-[1.5] ${
                className?.includes('task-list-item') ? 'flex items-start gap-1.5' : ''
              }`}
            >
              {children}
            </li>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-1.5 border-l-2 border-[#38bdf8]/60 bg-[#0d1320]/70 pl-2.5 py-1 text-[#cbd5e1] rounded-r">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => {
            const hrefKind = classifyHrefTarget(href);
            if (
              href &&
              fileContext &&
              viewer &&
              (hrefKind === 'explicit_uri' || hrefKind === 'markdown_link')
            ) {
              return (
                <FileCapsule
                  rawRef={href}
                  source={hrefKind}
                  fileContext={fileContext}
                  baseFilePath={baseFilePath}
                  probe={getProbeResult(href)}
                  label={children}
                />
              );
            }
            if (hrefKind === 'explicit_uri') {
              return (
                <span className="font-mono-code text-[11.5px] text-[#94a3b8] break-all">
                  {children}
                </span>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className="text-[#38bdf8] hover:text-sky-300 underline decoration-current decoration-[1px] underline-offset-[3px] [text-decoration-skip-ink:auto] break-all"
              >
                {children}
              </a>
            );
          },
          hr: () => <hr className="my-2 border-[#1f293d]" />,
          del: ({ children }) => <del className="text-[#64748b] line-through">{children}</del>,
          kbd: ({ children }) => <kbd className="md-kbd">{children}</kbd>,
          mark: ({ children }) => (
            <mark className="rounded bg-amber-400/20 px-1 py-0.5 text-amber-200">{children}</mark>
          ),
          details: ({ children, open }) => (
            <details open={open} className="md-details my-1.5">
              {children}
            </details>
          ),
          summary: ({ children }) => <summary>{children}</summary>,
          input: ({ type, checked }) => {
            if (type === 'checkbox') {
              return (
                <input
                  type="checkbox"
                  checked={Boolean(checked)}
                  readOnly
                  aria-label={checked ? '已完成' : '待办'}
                  className="md-task-checkbox"
                />
              );
            }
            return <input type={type} readOnly />;
          },
          img: ({ src, alt }) => (
            <img
              src={src}
              alt={alt ?? ''}
              loading="lazy"
              className="my-1.5 max-w-full rounded-lg border border-[#1f293d] bg-[#070a10]"
            />
          ),
          table: ({ children }) => (
            <div className="my-1.5 overflow-x-auto rounded-lg border border-[#1f293d]">
              <table className="w-full border-collapse text-[11.5px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-[#0f1624] text-[#94a3b8]">{children}</thead>,
          th: ({ children }) => (
            <th className="px-2 py-1.5 text-left font-semibold border-b border-[#1f293d] whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-2 py-1.5 text-left border-b border-[#1f293d]/60 whitespace-nowrap text-[#e2e8f0]">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }: { className?: string; children?: ReactNode }) => {
            const raw = String(children ?? '');
            const langMatch = /language-([\w-]+)/.exec(className ?? '');
            const lang = langMatch?.[1]?.toLowerCase();
            const isBlock = Boolean(langMatch) || raw.includes('\n');
            if (isBlock) {
              const trimmedCode = raw.replace(/\n$/, '');
              if (lang === 'mermaid') {
                const isStreamingUnclosed =
                  trailingUnclosedMermaid !== null && trimmedCode === trailingUnclosedMermaid;
                return (
                  <MermaidBlock code={trimmedCode} isStreamingUnclosed={isStreamingUnclosed} />
                );
              }
              return <CodeBlock language={langMatch?.[1]} code={trimmedCode} />;
            }
            const inlineCandidate =
              fileContext && viewer ? extractInlineCodeFileRef(raw) : null;
            if (inlineCandidate && fileContext) {
              const probe = getProbeResult(inlineCandidate.rawRef);
              if (probe?.status === 'ok') {
                return (
                  <FileCapsule
                    rawRef={inlineCandidate.rawRef}
                    source={/^file:\/\//i.test(inlineCandidate.rawRef) ? 'explicit_uri' : 'inline_code'}
                    fileContext={fileContext}
                    baseFilePath={baseFilePath}
                    probe={probe}
                  />
                );
              }
            }
            return (
              <code className="font-mono-code text-[11.5px] bg-sky-400/12 text-[#7dd3fc] px-1.5 py-0.5 rounded-[5px]">
                {children}
              </code>
            );
          },
        }}
      >
        {normalized}
      </Markdown>
      {isTyping && (
        <span
          aria-hidden="true"
          className="inline-block w-[6px] h-[14px] bg-[#38bdf8] align-[-2px] ml-0.5 animate-pulse"
        />
      )}
    </div>
  );
}

export function MarkdownTypewriter({
  text,
  animate,
  fileContext,
  baseFilePath,
}: {
  text: string;
  animate: boolean;
  fileContext?: FileSessionContext;
  baseFilePath?: string;
}) {
  const { displayed, isTyping } = useTypewriterText(text, animate);
  return (
    <MarkdownContent
      content={displayed}
      isTyping={isTyping}
      fileContext={fileContext}
      baseFilePath={baseFilePath}
    />
  );
}
