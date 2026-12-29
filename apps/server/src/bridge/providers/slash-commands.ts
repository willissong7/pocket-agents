import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExternalSessionProvider, SlashCommandItem } from '@pocket-agent/shared';

const BUILTIN_SLASH_COMMANDS: Record<ExternalSessionProvider, SlashCommandItem[]> = {
  agy: [
    // 会话与上下文
    { command: '/compact', description: '压缩当前对话上下文，释放窗口（可附保留重点）', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清空当前上下文，开启全新对话', localOnly: true, source: 'builtin' },
    { command: '/rename', description: '重命名当前会话标题（用法：/rename 新标题）', localOnly: true, source: 'builtin' },
    { command: '/resume', description: '切换至历史对话（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/fork', description: '从当前上下文分支出并行新对话', localOnly: true, source: 'builtin' },
    { command: '/rewind', description: '回滚对话历史到之前的某条消息', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/context', description: '查看当前上下文窗口占用可视化面板', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/copy', description: '复制最近一条（或第 n 条）回复到剪贴板', localOnly: true, source: 'builtin' },
    { command: '/artifact', description: '打开产物评审面板', interactive: true, localOnly: true, source: 'builtin' },
    // 规划与推理
    { command: '/plan', description: '先探索代码库并输出可评审实施计划', source: 'builtin' },
    { command: '/grill-me', description: '动手前逐题访谈对齐关键设计决策', source: 'builtin' },
    { command: '/goal', description: '自主长程循环推进直至目标验证完成', source: 'builtin' },
    { command: '/boost', description: '多视角深度推理与严格验证模式', source: 'builtin' },
    { command: '/swarm', description: '启动多智能体协作编队并行攻坚', source: 'builtin' },
    { command: '/teamwork', description: '启动多智能体协同团队处理大型项目', source: 'builtin' },
    { command: '/btw', description: '后台提一个旁路问题，不打断主对话', source: 'builtin' },
    { command: '/model', description: '切换推理模型（终端选择，或 /model 名称 提问）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/effort', description: '查看或设置推理强度（low / medium / high / max）', localOnly: true, source: 'builtin' },
    { command: '/thinking', description: '开关思考过程流式展示（on / off）', localOnly: true, source: 'builtin' },
    // 工具、技能与任务
    { command: '/browser', description: '委派浏览器子智能体执行网页验证与调试', source: 'builtin' },
    { command: '/schedule', description: '设置一次性定时或周期 Cron 任务', source: 'builtin' },
    { command: '/learn', description: '将本次纠偏沉淀为持久化规则或技能', source: 'builtin' },
    { command: '/diff', description: '打开交互式代码变更 diff 视图', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/agents', description: '打开智能体与后台子智能体管理面板', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/tasks', description: '查看后台异步命令与任务日志面板', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/skills', description: '查看或重载已加载技能（支持 /skills reload）', localOnly: true, source: 'builtin' },
    { command: '/mcp', description: '打开 MCP 服务管理面板', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/plugin', description: '管理插件（支持 list / install / enable / disable）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/hooks', description: '查看生效中的脚本钩子（Hooks）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/add-dir', description: '向当前工作区追加目录（用法：/add-dir 路径）', localOnly: true, source: 'builtin' },
    { command: '/projects', description: '管理本地或云端项目分组', interactive: true, localOnly: true, source: 'builtin' },
    // 配额与系统配置
    { command: '/usage', description: '查看当前账号模型配额与用量', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/credits', description: '查看剩余 AI Credits 与额度说明', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/config', description: '打开交互式设置面板（别名 /settings）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/permissions', description: '管理命令行与工具自动授权权限', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/theme', description: '切换终端配色主题', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/statusline', description: '自定义终端底部状态栏显示项', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/keybindings', description: '查看或编辑快捷键绑定', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/remote-control', description: '开关当前终端的 Remote Control（on / off）', localOnly: true, source: 'builtin' },
    { command: '/changelog', description: '查看 AGY CLI 版本更新日志', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/help', description: '打开内置帮助与快捷键说明', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/exit', description: '退出当前 CLI 会话', localOnly: true, source: 'builtin' },
  ],
  claude: [
    { command: '/compact', description: '压缩历史上下文以节省 Token（可附重点说明）', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清空当前对话历史，开启全新上下文', localOnly: true, source: 'builtin' },
    { command: '/rename', description: '重命名当前会话标题（用法：/rename 新标题）', localOnly: true, source: 'builtin' },
    { command: '/resume', description: '恢复历史会话（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/rewind', description: '回滚对话与代码改动至之前检查点', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/plan', description: '进入规划模式，先输出架构与实施计划', source: 'builtin' },
    { command: '/review', description: '审查当前代码改动与潜在问题', source: 'builtin' },
    { command: '/init', description: '初始化项目 CLAUDE.md 上下文文档', source: 'builtin' },
    { command: '/memory', description: '查看或编辑项目持久化记忆（CLAUDE.md）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/context', description: '可视化查看上下文窗口 Token 构成', localOnly: true, source: 'builtin' },
    { command: '/cost', description: '查看本轮会话 Token 消耗与费用估算', localOnly: true, source: 'builtin' },
    { command: '/usage', description: '查看套餐额度与限速余量', localOnly: true, source: 'builtin' },
    { command: '/status', description: '检查认证、模型与 MCP 连接状态', localOnly: true, source: 'builtin' },
    { command: '/model', description: '切换 Claude 模型与推理设置（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/permissions', description: '查看或管理允许自动执行的工具权限', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/mcp', description: '管理 MCP 服务器连接与工具', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/agents', description: '管理自定义子智能体', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/tasks', description: '查看运行中的后台任务与子智能体', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/add-dir', description: '向当前会话添加额外工作目录', localOnly: true, source: 'builtin' },
    { command: '/export', description: '导出当前会话历史', localOnly: true, source: 'builtin' },
    { command: '/config', description: '打开配置设置面板', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/theme', description: '切换界面主题配色', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/doctor', description: '诊断 Claude Code 运行环境与配置问题', localOnly: true, source: 'builtin' },
    { command: '/help', description: '查看内置帮助与命令说明', localOnly: true, source: 'builtin' },
    { command: '/exit', description: '退出当前会话', localOnly: true, source: 'builtin' },
  ],
  codex: [
    { command: '/compact', description: '压缩对话历史，释放上下文窗口', localOnly: true, source: 'builtin' },
    { command: '/new', description: '清空当前上下文，开启新任务', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清屏并重置对话视图', localOnly: true, source: 'builtin' },
    { command: '/rename', description: '重命名当前会话（用法：/rename 新标题）', localOnly: true, source: 'builtin' },
    { command: '/resume', description: '恢复历史会话（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/fork', description: '从当前会话分叉出独立新线程', localOnly: true, source: 'builtin' },
    { command: '/diff', description: '查看当前工作区 Git 改动（含未追踪文件）', localOnly: true, source: 'builtin' },
    { command: '/review', description: '审查本地改动、指定提交或分支代码质量', source: 'builtin' },
    { command: '/plan', description: '进入规划模式，先制定多步改动方案', source: 'builtin' },
    { command: '/init', description: '生成仓库基础 AGENTS.md 规范文档', source: 'builtin' },
    { command: '/mention', description: '显式引用指定文件或符号进入上下文', localOnly: true, source: 'builtin' },
    { command: '/status', description: '查看当前模型、权限策略、额度与目录状态', localOnly: true, source: 'builtin' },
    { command: '/model', description: '切换模型与推理档位（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/approvals', description: '切换工具自动审批策略（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/permissions', description: '调整沙箱读写与执行权限（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/mcp', description: '查看已连接的 MCP 服务与工具', localOnly: true, source: 'builtin' },
    { command: '/help', description: '查看内置命令帮助', localOnly: true, source: 'builtin' },
    { command: '/exit', description: '退出当前 Codex 会话', localOnly: true, source: 'builtin' },
  ],
  opencode: [
    { command: '/compact', description: '压缩并总结当前会话上下文', localOnly: true, source: 'builtin' },
    { command: '/new', description: '开启全新对话会话', localOnly: true, source: 'builtin' },
    { command: '/clear', description: '清空当前对话上下文', localOnly: true, source: 'builtin' },
    { command: '/sessions', description: '列出并切换历史会话（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/models', description: '搜索并切换可用模型（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/undo', description: '撤销上一轮消息及关联的文件修改', localOnly: true, source: 'builtin' },
    { command: '/redo', description: '重做已撤销的消息与文件修改', localOnly: true, source: 'builtin' },
    { command: '/share', description: '生成当前会话的可分享链接', localOnly: true, source: 'builtin' },
    { command: '/init', description: '分析项目并生成/更新 AGENTS.md', source: 'builtin' },
    { command: '/help', description: '查看 OpenCode 快捷键与命令帮助', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/exit', description: '退出 OpenCode 会话', localOnly: true, source: 'builtin' },
  ],
  pi: [
    { command: '/compact', description: '压缩当前上下文（可附自定义保留说明）', localOnly: true, source: 'builtin' },
    { command: '/new', description: '开启全新会话', localOnly: true, source: 'builtin' },
    { command: '/resume', description: '恢复历史会话（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/name', description: '查看或设置当前会话名称（用法：/name 新标题）', localOnly: true, source: 'builtin' },
    { command: '/session', description: '查看当前会话信息与统计数据', localOnly: true, source: 'builtin' },
    { command: '/tree', description: '在会话分支树中跳转导航（终端选择）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/fork', description: '从历史某条消息分叉出新会话', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/clone', description: '在当前位置复制一份独立会话', localOnly: true, source: 'builtin' },
    { command: '/model', description: '切换模型（终端选择，或 /model provider/id）', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/thinking', description: '设置思考推理档位（/thinking level）', localOnly: true, source: 'builtin' },
    { command: '/scoped-models', description: '配置快捷键轮切的模型列表', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/copy', description: '复制最近一条助手回复', localOnly: true, source: 'builtin' },
    { command: '/export', description: '将当前会话导出为 HTML 或 JSONL', localOnly: true, source: 'builtin' },
    { command: '/share', description: '上传会话并生成只读浏览链接', localOnly: true, source: 'builtin' },
    { command: '/mcp', description: '管理 MCP 服务器连接与启用状态', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/settings', description: '打开 Pi 交互式设置面板', interactive: true, localOnly: true, source: 'builtin' },
    { command: '/reload', description: '重载快捷键、扩展、技能与主题配置', localOnly: true, source: 'builtin' },
    { command: '/hotkeys', description: '查看当前生效的快捷键列表', localOnly: true, source: 'builtin' },
    { command: '/trust', description: '保存当前项目的信任授权决定', localOnly: true, source: 'builtin' },
    { command: '/changelog', description: '查看 Pi 更新日志', localOnly: true, source: 'builtin' },
    { command: '/quit', description: '退出 Pi 会话', localOnly: true, source: 'builtin' },
  ],
};

const MAX_CUSTOM_COMMANDS = 24;
const CACHE_TTL_MS = 30_000;

interface CacheEntry {
  expiresAt: number;
  items: SlashCommandItem[];
}

const discoveryCache = new Map<string, CacheEntry>();

function parseFrontmatterMeta(markdown: string): { name?: string; description?: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match?.[1]) return {};
  const body = match[1];
  const nameMatch = /^name\s*:\s*["']?([^"'\r\n]+)["']?/m.exec(body);
  const descMatch = /^description\s*:\s*["']?([^"'\r\n]+)["']?/m.exec(body);
  return {
    name: nameMatch?.[1]?.trim(),
    description: descMatch?.[1]?.trim(),
  };
}

function readShortHead(filePath: string): string {
  try {
    const fd = fsSync.openSync(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(2048);
      const bytesRead = fsSync.readSync(fd, buf, 0, buf.length, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      fsSync.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function scanMarkdownCommandsDir(dirPath: string): SlashCommandItem[] {
  const results: SlashCommandItem[] = [];
  let entries: fsSync.Dirent[];
  try {
    entries = fsSync.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    if (!entry.name.toLowerCase().endsWith('.md')) continue;
    const baseName = entry.name.slice(0, -3).trim();
    if (!baseName || baseName.toLowerCase() === 'readme') continue;
    const meta = parseFrontmatterMeta(readShortHead(path.join(dirPath, entry.name)));
    const cmdName = (meta.name || baseName).replace(/^\/+/, '');
    if (!cmdName) continue;
    results.push({
      command: `/${cmdName}`,
      description: (meta.description || '自定义斜杠命令').slice(0, 64),
      source: 'custom',
    });
  }
  return results;
}

function scanSkillsDir(dirPath: string): SlashCommandItem[] {
  const results: SlashCommandItem[] = [];
  let entries: fsSync.Dirent[];
  try {
    entries = fsSync.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (entry.name.startsWith('.')) continue;
    const skillMd = path.join(dirPath, entry.name, 'SKILL.md');
    if (!fsSync.existsSync(skillMd)) continue;
    const meta = parseFrontmatterMeta(readShortHead(skillMd));
    const cmdName = (meta.name || entry.name).replace(/^\/+/, '');
    if (!cmdName) continue;
    results.push({
      command: `/${cmdName}`,
      description: (meta.description || `自定义技能 · ${entry.name}`).slice(0, 64),
      source: 'custom',
    });
  }
  return results;
}

function getProviderCustomDirs(
  provider: ExternalSessionProvider,
  homeDir: string,
): { commandsDirs: string[]; skillsDirs: string[] } {
  switch (provider) {
    case 'claude':
      return {
        commandsDirs: [path.join(homeDir, '.claude', 'commands')],
        skillsDirs: [path.join(homeDir, '.claude', 'skills')],
      };
    case 'agy':
      return {
        commandsDirs: [],
        skillsDirs: [
          path.join(homeDir, '.gemini', 'config', 'skills'),
          path.join(homeDir, '.gemini', 'antigravity-cli', 'skills'),
        ],
      };
    case 'codex':
      return {
        commandsDirs: [path.join(homeDir, '.codex', 'prompts')],
        skillsDirs: [path.join(homeDir, '.codex', 'skills')],
      };
    case 'opencode':
      return {
        commandsDirs: [path.join(homeDir, '.config', 'opencode', 'commands')],
        skillsDirs: [path.join(homeDir, '.config', 'opencode', 'skills')],
      };
    case 'pi':
      return {
        commandsDirs: [],
        skillsDirs: [path.join(homeDir, '.pi', 'agent', 'skills')],
      };
  }
}

export function getBuiltinSlashCommands(provider: ExternalSessionProvider): SlashCommandItem[] {
  return BUILTIN_SLASH_COMMANDS[provider].map((item) => ({ ...item }));
}

export function isLocalOnlySlashCommand(
  provider: ExternalSessionProvider,
  input: string,
): SlashCommandItem | undefined {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return undefined;
  const cmdToken = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!cmdToken) return undefined;
  const matched = BUILTIN_SLASH_COMMANDS[provider].find(
    (item) => item.command.toLowerCase() === cmdToken,
  );
  // /model <model> <prompt> 带双参数是单次提问，不按纯本地命令拦截；仅无参或单参时视为本地命令
  if (matched?.command === '/model' && trimmed.split(/\s+/).length >= 3) {
    return undefined;
  }
  return matched?.localOnly ? matched : undefined;
}

export function discoverProviderSlashCommands(
  provider: ExternalSessionProvider,
  options?: { homeDir?: string; bypassCache?: boolean },
): SlashCommandItem[] {
  const homeDir = options?.homeDir ?? os.homedir();
  const cacheKey = `${provider}:${homeDir}`;
  const now = Date.now();
  if (!options?.bypassCache) {
    const cached = discoveryCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.items.map((item) => ({ ...item }));
    }
  }

  const builtins = getBuiltinSlashCommands(provider);
  const seen = new Set(builtins.map((item) => item.command.toLowerCase()));
  const custom: SlashCommandItem[] = [];

  const { commandsDirs, skillsDirs } = getProviderCustomDirs(provider, homeDir);
  const discovered = [
    ...commandsDirs.flatMap((dir) => scanMarkdownCommandsDir(dir)),
    ...skillsDirs.flatMap((dir) => scanSkillsDir(dir)),
  ];

  for (const item of discovered) {
    const key = item.command.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    custom.push(item);
    if (custom.length >= MAX_CUSTOM_COMMANDS) break;
  }

  const merged = [...builtins, ...custom];
  if (!options?.bypassCache) {
    discoveryCache.set(cacheKey, {
      expiresAt: now + CACHE_TTL_MS,
      items: merged,
    });
  }
  return merged.map((item) => ({ ...item }));
}
