import type { SlashCommandItem } from '@pocket-agent/shared';

export interface QuickPhrase {
  id: string;
  label: string;
  value: string;
  mode: 'send' | 'fill';
}

const PHRASES_STORAGE_KEY = 'pocket-agent:quick-phrases:v1';
const COLLAPSED_STORAGE_KEY = 'pocket-agent:quick-phrases-collapsed:v1';

export const DEFAULT_QUICK_PHRASES: QuickPhrase[] = [
  { id: 'default-confirm', label: '确认，开始执行', value: '确认，开始执行', mode: 'send' },
  { id: 'default-continue', label: '继续', value: '继续', mode: 'send' },
  {
    id: 'default-analyze',
    label: '先分析原因，先别改代码',
    value: '先分析原因并给出方案，先不要改代码',
    mode: 'fill',
  },
  {
    id: 'default-summary',
    label: '总结当前进度',
    value: '请用 3 句话总结当前进度与待处理项',
    mode: 'send',
  },
];

export const FALLBACK_SLASH_COMMANDS: Record<string, SlashCommandItem[]> = {
  agy: [
    { command: '/compact', description: '压缩当前对话上下文，释放窗口', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清空当前上下文，开启全新话题', localOnly: true, source: 'builtin' },
    { command: '/rename', description: '重命名当前会话标题（/rename 新名称）', localOnly: true, source: 'builtin' },
    { command: '/plan', description: '先产出分步计划再执行改动', source: 'builtin' },
    { command: '/model', description: '切换推理模型（交互选择或 /model 名称）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/usage', description: '查看当前账号额度与消耗统计', interactive: true, localOnly: true, source: 'builtin' },
  ],
  codex: [
    { command: '/compact', description: '压缩上下文，保持长任务不超限', localOnly: true, source: 'builtin' },
    { command: '/new', description: '清空当前上下文，开启新任务', localOnly: true, source: 'builtin' },
    { command: '/rename', description: '重命名当前会话标题（/rename 新名称）', localOnly: true, source: 'builtin' },
    { command: '/diff', description: '查看当前工作区代码改动摘要', localOnly: true, source: 'builtin' },
    { command: '/status', description: '查看当前会话与沙箱权限状态', localOnly: true, source: 'builtin' },
    { command: '/model', description: '切换模型与推理档位（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
  ],
  claude: [
    { command: '/compact', description: '压缩历史上下文以节省 Token', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清空会话历史，重新开始', localOnly: true, source: 'builtin' },
    { command: '/rename', description: '重命名当前会话标题（/rename 新名称）', localOnly: true, source: 'builtin' },
    { command: '/cost', description: '查看本轮会话 Token 与费用统计', localOnly: true, source: 'builtin' },
    { command: '/status', description: '检查认证与 MCP 连接状态', localOnly: true, source: 'builtin' },
    { command: '/model', description: '切换 Claude 模型（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
  ],
  opencode: [
    { command: '/compact', description: '压缩当前对话上下文', localOnly: true, source: 'builtin' },
    { command: '/new', description: '开启新会话', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清空当前对话', localOnly: true, source: 'builtin' },
    { command: '/models', description: '切换模型（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
  ],
  pi: [
    { command: '/compact', description: '手动压缩当前会话上下文', localOnly: true, source: 'builtin' },
    { command: '/new', description: '开启新会话', localOnly: true, source: 'builtin' },
    { command: '/name', description: '重命名当前会话（/name 新名称）', localOnly: true, source: 'builtin' },
    { command: '/model', description: '切换模型（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
  ],
};

function isValidQuickPhrase(item: unknown): item is QuickPhrase {
  if (!item || typeof item !== 'object') return false;
  const obj = item as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.trim().length > 0 &&
    typeof obj.label === 'string' &&
    obj.label.trim().length > 0 &&
    typeof obj.value === 'string' &&
    obj.value.trim().length > 0 &&
    (obj.mode === 'send' || obj.mode === 'fill')
  );
}

export function loadQuickPhrases(): QuickPhrase[] {
  try {
    const raw = window.localStorage.getItem(PHRASES_STORAGE_KEY);
    if (!raw) return DEFAULT_QUICK_PHRASES.map((p) => ({ ...p }));
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_QUICK_PHRASES.map((p) => ({ ...p }));
    return parsed.filter(isValidQuickPhrase);
  } catch {
    return DEFAULT_QUICK_PHRASES.map((p) => ({ ...p }));
  }
}

export function saveQuickPhrases(phrases: QuickPhrase[]): void {
  try {
    window.localStorage.setItem(PHRASES_STORAGE_KEY, JSON.stringify(phrases));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPhraseBarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function savePhraseBarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Ignore storage quota errors
  }
}
