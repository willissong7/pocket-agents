import type { FileProbeCandidate, FileProbeSource } from '@pocket-agent/shared';

export type HrefTargetKind = 'remote_url' | 'hash_anchor' | 'explicit_uri' | 'markdown_link';

const COMMON_MIME_RE =
  /^(?:application|text|image|audio|video|font|multipart)\/[a-z0-9.+-]+$/i;
const SEMVER_RE = /^v?\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/i;
const NUMERIC_RATIO_RE = /^\d+\/\d+$/;
const SHELL_FORBIDDEN_CHARS_RE = /[\s\r\n&|><;$=*?{}[\]()"'`]/;
const ANCHOR_SUFFIX_RE = /(?:#L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?|:(\d+)(?::(\d+)|-(\d+))?)$/i;

const KNOWN_EXTENSIONLESS_FILES = new Set([
  'dockerfile',
  'makefile',
  'license',
  'readme',
  'gemfile',
  'rakefile',
  'procfile',
  '.gitignore',
  '.gitattributes',
  '.dockerignore',
  '.npmrc',
  '.env',
  '.env.example',
  '.env.sample',
  '.env.template',
]);

const KNOWN_FILE_EXT_RE =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|rb|php|sh|bash|zsh|ps1|md|markdown|mdx|txt|log|json|jsonc|yaml|yml|toml|ini|conf|xml|html|htm|css|scss|less|sql|graphql|proto|svg|png|jpg|jpeg|webp|gif|bmp|ico|pdf|diff|patch|lock|env)$/i;

export function classifyHrefTarget(href: string | undefined): HrefTargetKind {
  const trimmed = (href ?? '').trim();
  if (!trimmed || trimmed.startsWith('#')) return 'hash_anchor';
  if (/^file:\/\//i.test(trimmed)) return 'explicit_uri';
  if (/^(?:https?|ws|wss|mailto|tel|sms|data|blob):/i.test(trimmed)) return 'remote_url';
  return 'markdown_link';
}

export function stripAnchorSuffix(raw: string): {
  cleanPath: string;
  lineStart?: number;
  lineEnd?: number;
} {
  const trimmed = raw.trim();
  const m = ANCHOR_SUFFIX_RE.exec(trimmed);
  if (!m) return { cleanPath: trimmed };

  let lineStart: number | undefined;
  let lineEnd: number | undefined;

  if (m[1]) {
    lineStart = Number(m[1]);
    if (m[2]) {
      const end = Number(m[2]);
      lineEnd = end >= lineStart ? end : lineStart;
    }
  } else if (m[3]) {
    // Avoid stripping Windows drive root like C:\ alone
    if (m.index <= 1) return { cleanPath: trimmed };
    lineStart = Number(m[3]);
    if (m[5]) {
      const end = Number(m[5]);
      lineEnd = end >= lineStart ? end : lineStart;
    }
  }

  return {
    cleanPath: trimmed.slice(0, m.index),
    lineStart,
    lineEnd,
  };
}

export function extractInlineCodeFileRef(rawToken: string): {
  rawRef: string;
  lineStart?: number;
  lineEnd?: number;
} | null {
  const trimmed = rawToken.trim();
  if (trimmed.length < 3 || trimmed.length > 512) return null;
  if (/^(?:https?|ws|wss|mailto|tel):/i.test(trimmed)) return null;

  if (/^file:\/\//i.test(trimmed)) {
    const { lineStart, lineEnd } = stripAnchorSuffix(trimmed);
    return { rawRef: trimmed, lineStart, lineEnd };
  }

  if (SHELL_FORBIDDEN_CHARS_RE.test(trimmed)) return null;
  if (trimmed.startsWith('-')) return null;

  const { cleanPath, lineStart, lineEnd } = stripAnchorSuffix(trimmed);
  if (!cleanPath || cleanPath.length < 2) return null;
  if (SEMVER_RE.test(cleanPath) || NUMERIC_RATIO_RE.test(cleanPath) || COMMON_MIME_RE.test(cleanPath)) {
    return null;
  }

  const normalized = cleanPath.replace(/\\/g, '/');
  const baseName = normalized.split('/').pop()?.toLowerCase() ?? '';
  if (!baseName) return null;

  const hasSlash = normalized.includes('/');
  const hasKnownExt = KNOWN_FILE_EXT_RE.test(baseName);
  const isKnownExact = KNOWN_EXTENSIONLESS_FILES.has(baseName);

  // Exclude bare dotted tokens like foo.bar or a/b without file extension unless exact known filename or anchored
  if (hasSlash) {
    // Reject obvious non-file path fragments like "/api/v1/users" unless it has extension, anchor, or exact filename
    if (!hasKnownExt && !isKnownExact && lineStart === undefined) {
      return null;
    }
    return { rawRef: trimmed, lineStart, lineEnd };
  }

  if (hasKnownExt || isKnownExact) {
    return { rawRef: trimmed, lineStart, lineEnd };
  }

  return null;
}

export function extractCandidateFileRefs(
  markdownText: string,
  baseFilePath?: string,
): FileProbeCandidate[] {
  if (!markdownText) return [];

  const seen = new Map<string, FileProbeCandidate>();
  const addCandidate = (rawRef: string, source: FileProbeSource) => {
    if (seen.size >= 40) return;
    const key = `${source}::${rawRef}`;
    if (!seen.has(key)) {
      seen.set(key, {
        rawRef,
        source,
        ...(baseFilePath ? { baseFilePath } : {}),
      });
    }
  };

  // Strip fenced code blocks before scanning inline links & inline backticks
  const withoutFenced = markdownText.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ');

  // 1. Markdown links: [label](target)
  const mdLinkRe = /!?\[[^\]]*\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g;
  for (const match of withoutFenced.matchAll(mdLinkRe)) {
    const rawHref = match[1]?.split(/\s+/)[0]?.replace(/^<|>$/g, '') ?? '';
    const kind = classifyHrefTarget(rawHref);
    if (kind === 'explicit_uri' || kind === 'markdown_link') {
      addCandidate(rawHref, kind);
    }
  }

  // 2. Bare file:// URIs in prose
  const bareFileUriRe = /\bfile:\/\/[^\s<>)\]]+/gi;
  for (const match of withoutFenced.matchAll(bareFileUriRe)) {
    addCandidate(match[0], 'explicit_uri');
  }

  // 3. Inline code tokens: `...`
  const inlineCodeRe = /`([^`\n]{3,512})`/g;
  for (const match of withoutFenced.matchAll(inlineCodeRe)) {
    const parsed = extractInlineCodeFileRef(match[1] ?? '');
    if (parsed) {
      addCandidate(
        parsed.rawRef,
        /^file:\/\//i.test(parsed.rawRef) ? 'explicit_uri' : 'inline_code',
      );
    }
  }

  return Array.from(seen.values());
}

/**
 * Split highlight.js HTML across newlines while keeping multi-line <span ...> tags balanced
 * so per-line rendering preserves line numbers and line-range highlighting cleanly.
 */
export function splitHighlightedHtmlLines(html: string): string[] {
  const rawLines = html.split('\n');
  const out: string[] = [];
  const openTagStack: string[] = [];
  const tagRe = /<\/?span(?:\s+[^>]*)?>/gi;

  for (const line of rawLines) {
    const prefix = openTagStack.join('');
    let m: RegExpExecArray | null;
    tagRe.lastIndex = 0;

    while ((m = tagRe.exec(line)) !== null) {
      const token = m[0];
      if (token.startsWith('</')) {
        if (openTagStack.length > 0) openTagStack.pop();
      } else {
        openTagStack.push(token);
      }
    }

    const suffix = '</span>'.repeat(openTagStack.length);
    out.push(`${prefix}${line}${suffix}`);
  }

  return out;
}

export function extractDisplayName(rawRef: string): string {
  const { cleanPath } = stripAnchorSuffix(rawRef);
  const withoutScheme = cleanPath.replace(/^file:\/\//i, '');
  const decoded = (() => {
    try {
      return decodeURIComponent(withoutScheme);
    } catch {
      return withoutScheme;
    }
  })();
  const normalized = decoded.replace(/\\/g, '/').replace(/\/+$/, '');
  const last = normalized.split('/').pop();
  return last || cleanPath;
}
