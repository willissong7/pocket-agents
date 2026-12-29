type MermaidModule = typeof import('mermaid').default;

const MAX_SVG_CACHE = 80;
const svgCache = new Map<string, string>();
let mermaidInstancePromise: Promise<MermaidModule> | null = null;
let renderSeq = 0;

function buildDarkThemeConfig() {
  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    theme: 'base' as const,
    themeVariables: {
      darkMode: true,
      background: 'transparent',
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
      fontSize: '13px',

      primaryColor: '#1e293b',
      primaryBorderColor: '#475569',
      primaryTextColor: '#f8fafc',
      mainBkg: '#1e293b',
      nodeBorder: '#475569',
      nodeTextColor: '#f8fafc',

      lineColor: '#94a3b8',
      defaultLinkColor: '#94a3b8',
      arrowheadColor: '#38bdf8',

      edgeLabelBackground: '#0b0f19',
      tertiaryTextColor: '#f8fafc',
      textColor: '#f1f5f9',

      clusterBkg: 'rgba(15, 23, 42, 0.78)',
      clusterBorder: '#334155',
      titleColor: '#38bdf8',

      actorBkg: '#1e293b',
      actorBorder: '#38bdf8',
      actorTextColor: '#f8fafc',
      actorLineColor: '#94a3b8',
      signalColor: '#cbd5e1',
      signalTextColor: '#f8fafc',
      labelBoxBkgColor: '#1e293b',
      labelBoxBorderColor: '#475569',
      labelTextColor: '#f8fafc',
      loopTextColor: '#f8fafc',
      noteBkgColor: '#1e293b',
      noteBorderColor: '#f59e0b',
      noteTextColor: '#fde68a',
      sequenceNumberColor: '#0b0f19',
      activationBorderColor: '#38bdf8',
      activationBkgColor: 'rgba(56, 189, 248, 0.16)',

      stateBkg: '#1e293b',
      stateBorder: '#475569',
      stateLabelColor: '#f8fafc',
      labelBackgroundColor: '#0b0f19',
      compositeBackground: 'rgba(15, 23, 42, 0.78)',
      compositeBorder: '#334155',
      compositeTitleBackground: '#1e293b',
      innerEndBackground: '#38bdf8',
      specialStateColor: '#38bdf8',
      transitionColor: '#94a3b8',
      transitionLabelColor: '#f8fafc',

      taskBkgColor: '#1e293b',
      taskBorderColor: '#475569',
      taskTextColor: '#f8fafc',
      taskTextDarkColor: '#f8fafc',
      taskTextLightColor: '#f8fafc',
      taskTextOutsideColor: '#94a3b8',
      activeTaskBkgColor: '#38bdf8',
      activeTaskBorderColor: '#0284c7',
      doneTaskBkgColor: 'rgba(30, 41, 59, 0.85)',
      doneTaskBorderColor: '#10b981',
      critBkgColor: '#e11d48',
      critBorderColor: '#fda4af',
      sectionBkgColor: 'rgba(15, 23, 42, 0.45)',
      sectionBkgColor2: 'rgba(30, 41, 59, 0.35)',
      altSectionBkgColor: 'rgba(30, 41, 59, 0.35)',
      gridColor: '#334155',
      todayLineColor: '#38bdf8',

      classText: '#f8fafc',
      classBorder: '#475569',
      classBkg: '#1e293b',
      relationColor: '#94a3b8',

      attributeBkgColor: '#1e293b',
      attributeBkgColorOdd: '#0f172a',
      entityBorder: '#475569',
      entityBkg: '#1e293b',
      entityLabelColor: '#f8fafc',

      git0: '#38bdf8',
      git1: '#10b981',
      git2: '#a78bfa',
      git3: '#f59e0b',
      gitBranchLabel0: '#0b0f19',
      gitBranchLabel1: '#0b0f19',
      gitBranchLabel2: '#0b0f19',
      gitBranchLabel3: '#0b0f19',

      pie1: '#38bdf8',
      pie2: '#10b981',
      pie3: '#a78bfa',
      pie4: '#f59e0b',
      pie5: '#fb7185',
      pieTitleTextColor: '#f8fafc',
      pieSectionTextColor: '#0b0f19',
      pieLegendTextColor: '#f8fafc',
    },
  };
}

async function getMermaid(): Promise<MermaidModule> {
  if (!mermaidInstancePromise) {
    mermaidInstancePromise = import('mermaid').then((mod) => {
      const m = mod.default;
      m.initialize(buildDarkThemeConfig());
      return m;
    });
  }
  return mermaidInstancePromise;
}

export function getCachedMermaidSvg(code: string): string | undefined {
  const hit = svgCache.get(code);
  if (hit !== undefined) {
    // Refresh LRU order
    svgCache.delete(code);
    svgCache.set(code, hit);
  }
  return hit;
}

function setCachedMermaidSvg(code: string, svg: string): void {
  if (svgCache.has(code)) {
    svgCache.delete(code);
  } else if (svgCache.size >= MAX_SVG_CACHE) {
    const oldestKey = svgCache.keys().next().value;
    if (oldestKey !== undefined) svgCache.delete(oldestKey);
  }
  svgCache.set(code, svg);
}

/**
 * 异步按需渲染 Mermaid SVG（命中 LRU 缓存时零重复编译）。
 */
export async function renderMermaidSvg(
  code: string,
): Promise<{ ok: true; svg: string } | { ok: false; error: string }> {
  const cached = getCachedMermaidSvg(code);
  if (cached) {
    return { ok: true, svg: cached };
  }

  try {
    const mermaid = await getMermaid();
    renderSeq += 1;
    const id = `pa-mermaid-${renderSeq}`;
    const result = await mermaid.render(id, code);
    const cleanedSvg = result.svg.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '');
    setCachedMermaidSvg(code, cleanedSvg);
    return { ok: true, svg: cleanedSvg };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}
