export interface MermaidMeta {
  type: string;
  tag: string;
  title: string;
}

const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;

interface FenceScanState {
  openChar: '`' | '~' | null;
  openLen: number;
  openLang: string;
  openLineStart: number;
  lines: string[];
}

function scanFences(raw: string): FenceScanState {
  const lines = raw.split(/\r?\n/);
  let openChar: '`' | '~' | null = null;
  let openLen = 0;
  let openLang = '';
  let openLineStart = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (openChar === null) {
      const m = FENCE_OPEN_RE.exec(line);
      if (m) {
        const marker = m[1] ?? '';
        const rest = (m[2] ?? '').trim();
        // CommonMark: backtick fence info string cannot contain backticks
        if (marker[0] === '`' && rest.includes('`')) continue;
        openChar = marker[0] as '`' | '~';
        openLen = marker.length;
        openLang = (rest.split(/\s+/)[0] ?? '').toLowerCase();
        openLineStart = i;
      }
    } else {
      const trimmed = line.trim();
      if (
        trimmed.length >= openLen &&
        trimmed[0] === openChar &&
        new RegExp(`^\\${openChar}{${openLen},}$`).test(trimmed)
      ) {
        openChar = null;
        openLen = 0;
        openLang = '';
        openLineStart = -1;
      }
    }
  }

  return { openChar, openLen, openLang, openLineStart, lines };
}

/**
 * 流式打字中途若代码块尚未闭合，自动补全闭合围栏以免破坏后续 Markdown 布局。
 */
export function closeUnbalancedCodeFence(raw: string): string {
  const state = scanFences(raw);
  if (!state.openChar) return raw;
  const closer = state.openChar.repeat(Math.max(3, state.openLen));
  return `${raw}\n${closer}`;
}

/**
 * 若当前流式输出的末尾正处于未闭合的 ```mermaid 块中，返回该未闭合代码正文，
 * 供 MermaidBlock 在流式阶段延迟编译，避免半截语法反复触发 render 报错。
 */
export function getTrailingUnclosedMermaidCode(raw: string): string | null {
  const state = scanFences(raw);
  if (!state.openChar || state.openLang !== 'mermaid' || state.openLineStart < 0) {
    return null;
  }
  return state.lines.slice(state.openLineStart + 1).join('\n').replace(/\n$/, '');
}

/**
 * 判断文本是否包含 LaTeX 数学公式分隔符（$$...$$、$...$、\[...\]、\(...\)），
 * 避免对普通货币符号（如 "$100"）误触发 KaTeX 加载。
 */
export function hasMathSyntax(raw: string): boolean {
  if (!raw.includes('$') && !raw.includes('\\(') && !raw.includes('\\[')) {
    return false;
  }
  if (/(?:^|[^\\])\$\$[\s\S]+?\$\$/.test(raw)) return true;
  if (/(?:^|[^\\])\$[^\s$][^$\n]*?[^\s\\$]\$/.test(raw)) return true;
  if (/(?:^|[^\\])\$[^\s$\\]\$/.test(raw)) return true;
  if (/\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/.test(raw)) return true;
  return false;
}

/**
 * 仅在明确出现安全展示型 HTML 标签时按需启用 rehype-raw + rehype-sanitize，
 * 防止无反引号的泛型文本（如 Promise<void>）被当成未知 HTML 标签吞掉。
 */
export function hasWhitelistedHtmlTag(raw: string): boolean {
  return /<\s*\/?\s*(details|summary|kbd|mark|sub|sup|ins|del|br)\b/i.test(raw);
}

/**
 * 从 Mermaid DSL 首行及标题指令提取图表类型与可读名称。
 */
export function parseMermaidMeta(code: string): MermaidMeta {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let title = '';
  for (const line of lines) {
    const m = /^(?:title|accTitle)\s*:\s*(.+)$/i.exec(line);
    if (m?.[1]) {
      title = m[1].trim();
      break;
    }
  }

  const firstBody =
    lines.find((l) => !l.startsWith('%%') && !l.toLowerCase().startsWith('title:') && !l.toLowerCase().startsWith('acctitle:')) ??
    '';
  const head = (firstBody.split(/[\s:([{]/)[0] ?? '').toLowerCase();

  let type = 'diagram';
  let tag = '矢量图';
  let defaultTitle = 'Mermaid 图表';

  if (head === 'graph' || head === 'flowchart' || head === 'flowchart-elk') {
    const hasSubgraph = lines.some((l) => /^\s*subgraph\b/i.test(l));
    type = hasSubgraph ? 'subgraph' : 'flowchart';
    tag = hasSubgraph ? '架构子图' : '流程图';
    defaultTitle = hasSubgraph ? '系统架构与模块子图' : '业务流程与分支判定';
  } else if (head === 'sequencediagram') {
    type = 'sequence';
    tag = '时序链路';
    defaultTitle = '交互时序与调用链路';
  } else if (head === 'statediagram' || head === 'statediagram-v2') {
    type = 'state';
    tag = '状态机';
    defaultTitle = '生命周期与状态流转';
  } else if (head === 'classdiagram') {
    type = 'class';
    tag = '类模型';
    defaultTitle = '类结构与关联关系';
  } else if (head === 'erdiagram') {
    type = 'er';
    tag = '实体建模';
    defaultTitle = '实体关系数据模型';
  } else if (head === 'gantt') {
    type = 'gantt';
    tag = '甘特排期';
    defaultTitle = '项目进度与里程碑';
  } else if (head === 'pie') {
    type = 'pie';
    tag = '数据占比';
    defaultTitle = '分布占比统计';
  } else if (head === 'gitgraph') {
    type = 'git';
    tag = '分支拓扑';
    defaultTitle = 'Git 分支与提交演进';
  } else if (head === 'mindmap') {
    type = 'mindmap';
    tag = '思维导图';
    defaultTitle = '知识结构脑图';
  } else if (head === 'timeline') {
    type = 'timeline';
    tag = '时间线';
    defaultTitle = '演进里程碑时间线';
  }

  return {
    type,
    tag,
    title: title || defaultTitle,
  };
}
