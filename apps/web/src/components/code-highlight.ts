import type { HLJSApi } from 'highlight.js';

let hljsPromise: Promise<HLJSApi> | null = null;
let cachedHljs: HLJSApi | null = null;

async function loadCoreHighlighter(): Promise<HLJSApi> {
  if (cachedHljs) return cachedHljs;
  if (!hljsPromise) {
    hljsPromise = (async () => {
      const [
        coreMod,
        tsMod,
        jsMod,
        pyMod,
        goMod,
        rustMod,
        javaMod,
        bashMod,
        shellMod,
        psMod,
        jsonMod,
        yamlMod,
        cssMod,
        xmlMod,
        sqlMod,
        mdMod,
        diffMod,
        dockerMod,
        iniMod,
      ] = await Promise.all([
        import('highlight.js/lib/core'),
        import('highlight.js/lib/languages/typescript'),
        import('highlight.js/lib/languages/javascript'),
        import('highlight.js/lib/languages/python'),
        import('highlight.js/lib/languages/go'),
        import('highlight.js/lib/languages/rust'),
        import('highlight.js/lib/languages/java'),
        import('highlight.js/lib/languages/bash'),
        import('highlight.js/lib/languages/shell'),
        import('highlight.js/lib/languages/powershell'),
        import('highlight.js/lib/languages/json'),
        import('highlight.js/lib/languages/yaml'),
        import('highlight.js/lib/languages/css'),
        import('highlight.js/lib/languages/xml'),
        import('highlight.js/lib/languages/sql'),
        import('highlight.js/lib/languages/markdown'),
        import('highlight.js/lib/languages/diff'),
        import('highlight.js/lib/languages/dockerfile'),
        import('highlight.js/lib/languages/ini'),
      ]);

      const hljs = coreMod.default;
      hljs.registerLanguage('typescript', tsMod.default);
      hljs.registerLanguage('javascript', jsMod.default);
      hljs.registerLanguage('python', pyMod.default);
      hljs.registerLanguage('go', goMod.default);
      hljs.registerLanguage('rust', rustMod.default);
      hljs.registerLanguage('java', javaMod.default);
      hljs.registerLanguage('bash', bashMod.default);
      hljs.registerLanguage('shell', shellMod.default);
      hljs.registerLanguage('powershell', psMod.default);
      hljs.registerLanguage('json', jsonMod.default);
      hljs.registerLanguage('yaml', yamlMod.default);
      hljs.registerLanguage('css', cssMod.default);
      hljs.registerLanguage('xml', xmlMod.default);
      hljs.registerLanguage('sql', sqlMod.default);
      hljs.registerLanguage('markdown', mdMod.default);
      hljs.registerLanguage('diff', diffMod.default);
      hljs.registerLanguage('dockerfile', dockerMod.default);
      hljs.registerLanguage('ini', iniMod.default);

      hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
      hljs.registerAliases(['js', 'jsx', 'mjs', 'cjs'], { languageName: 'javascript' });
      hljs.registerAliases(['py'], { languageName: 'python' });
      hljs.registerAliases(['rs'], { languageName: 'rust' });
      hljs.registerAliases(['sh', 'zsh'], { languageName: 'bash' });
      hljs.registerAliases(['ps1', 'pwsh'], { languageName: 'powershell' });
      hljs.registerAliases(['yml'], { languageName: 'yaml' });
      hljs.registerAliases(['html', 'htm', 'svg'], { languageName: 'xml' });
      hljs.registerAliases(['md'], { languageName: 'markdown' });
      hljs.registerAliases(['toml'], { languageName: 'ini' });

      cachedHljs = hljs;
      return hljs;
    })();
  }
  return hljsPromise;
}

export function highlightCodeSyncIfReady(code: string, language?: string): string | null {
  if (!cachedHljs || !language) return null;
  const normalized = language.toLowerCase();
  if (!cachedHljs.getLanguage(normalized)) return null;
  try {
    return cachedHljs.highlight(code, { language: normalized, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

export async function highlightCodeAsync(code: string, language?: string): Promise<string | null> {
  if (!language) return null;
  const normalized = language.toLowerCase();
  const hljs = await loadCoreHighlighter();
  if (!hljs.getLanguage(normalized)) return null;
  try {
    return hljs.highlight(code, { language: normalized, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}
