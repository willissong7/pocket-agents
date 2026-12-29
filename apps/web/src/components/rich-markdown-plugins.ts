import type { ComponentProps } from 'react';
import type Markdown from 'react-markdown';
import type { Options as SanitizeSchema } from 'rehype-sanitize';

type RemarkPlugins = NonNullable<ComponentProps<typeof Markdown>['remarkPlugins']>;
type RehypePlugins = NonNullable<ComponentProps<typeof Markdown>['rehypePlugins']>;

interface MathPluginBundle {
  remarkMath: RemarkPlugins[number];
  rehypeKatex: RehypePlugins[number];
}

interface HtmlPluginBundle {
  rehypeRaw: RehypePlugins[number];
  rehypeSanitize: RehypePlugins[number];
}

let cachedMath: MathPluginBundle | null = null;
let mathPromise: Promise<MathPluginBundle> | null = null;

let cachedHtml: HtmlPluginBundle | null = null;
let htmlPromise: Promise<HtmlPluginBundle> | null = null;

export function getCachedMathPlugins(): MathPluginBundle | null {
  return cachedMath;
}

export function getCachedHtmlPlugins(): HtmlPluginBundle | null {
  return cachedHtml;
}

export async function loadMathPlugins(): Promise<MathPluginBundle> {
  if (cachedMath) return cachedMath;
  if (!mathPromise) {
    mathPromise = Promise.all([
      import('remark-math'),
      import('rehype-katex'),
      import('katex/dist/katex.min.css'),
    ]).then(([remarkMod, rehypeMod]) => {
      cachedMath = {
        remarkMath: remarkMod.default as RemarkPlugins[number],
        rehypeKatex: [rehypeMod.default, { strict: false, throwOnError: false }] as RehypePlugins[number],
      };
      return cachedMath;
    });
  }
  return mathPromise;
}

export async function loadHtmlPlugins(): Promise<HtmlPluginBundle> {
  if (cachedHtml) return cachedHtml;
  if (!htmlPromise) {
    htmlPromise = Promise.all([import('rehype-raw'), import('rehype-sanitize')]).then(
      ([rawMod, sanitizeMod]) => {
        const base = sanitizeMod.defaultSchema;
        const sanitizeSchema: SanitizeSchema = {
          ...base,
          tagNames: Array.from(
            new Set([
              ...(base.tagNames ?? []),
              'details',
              'summary',
              'kbd',
              'mark',
              'sub',
              'sup',
              'ins',
              'del',
              'br',
            ]),
          ),
          attributes: {
            ...base.attributes,
            details: ['open'],
            input: ['type', 'checked', 'disabled'],
            code: [...(base.attributes?.code ?? []), ['className', /^language-./]],
            span: [...(base.attributes?.span ?? []), 'className'],
            ul: [...(base.attributes?.ul ?? []), 'className'],
            li: [...(base.attributes?.li ?? []), 'className'],
          },
          protocols: {
            ...base.protocols,
            href: Array.from(new Set([...(base.protocols?.href ?? []), 'file'])),
          },
        };
        cachedHtml = {
          rehypeRaw: rawMod.default as RehypePlugins[number],
          rehypeSanitize: [sanitizeMod.default, sanitizeSchema] as RehypePlugins[number],
        };
        return cachedHtml;
      },
    );
  }
  return htmlPromise;
}
