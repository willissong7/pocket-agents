import { z } from 'zod';

export const AGENT_STATUSES = [
  'idle',
  'running',
  'waiting_input',
  'waiting_approval',
  'error',
  'stopped',
] as const;

export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const AGENT_ADAPTER_TYPES = ['pty', 'hook'] as const;
export type AgentAdapterType = (typeof AGENT_ADAPTER_TYPES)[number];

export const agentConfigItemSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().min(1).max(80),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  cwd: z.string().min(1),
  adapterType: z.enum(AGENT_ADAPTER_TYPES).default('pty'),
  sessionDir: z.string().min(1).optional(),
  appDataDir: z.string().min(1).optional(),
});

export type AgentConfigItem = z.infer<typeof agentConfigItemSchema>;

export const agentsConfigFileSchema = z.object({
  agents: z.array(agentConfigItemSchema).min(1),
});

export type AgentsConfigFile = z.infer<typeof agentsConfigFileSchema>;

export interface ApprovalPrompt {
  promptText: string;
  commandPreview: string;
  seq: number;
  resolved?: 'approved' | 'rejected';
}

export interface SlashCommandItem {
  command: string;
  description: string;
  interactive?: boolean;
  /** 本地 CLI 元指令（不调用大模型，不会向 transcript 写入回复卡片，前端不进入等待回复态） */
  localOnly?: boolean;
  source?: 'builtin' | 'custom';
}

export type ManagedSessionPhase = 'pending' | 'active';

export interface AgentToolState {
  id: string;
  name: string;
  command: string;
  cwd: string;
  adapterType: AgentAdapterType;
  installed: boolean;
  managedCount: number;
  externalActiveCount: number;
  slashCommands?: SlashCommandItem[];
}

export interface AgentState {
  id: string;
  /** 所属白名单工具 ID（多实例模式下如 id='agy:inst_1'，toolId='agy'；单槽位默认等同 id） */
  toolId?: string;
  /** 动态托管实例阶段：pending 为待确认临时进程（不入首页），active 为正式已转正会话 */
  phase?: ManagedSessionPhase;
  /** 前端草稿发起建连时的关联 ID，用于精准对号入座 */
  clientRequestId?: string;
  name: string;
  command?: string;
  installed?: boolean;
  adapterType: AgentAdapterType;
  cwd: string;
  status: AgentStatus;
  lastSeq: number;
  pid?: number;
  externalActiveCount?: number;
  exitCode?: number | null;
  updatedAt: number;
  lastSnippet?: string;
  sessionId?: string;
  sessionTitle?: string;
  pendingApproval?: ApprovalPrompt;
  slashCommands?: SlashCommandItem[];
}

export interface StreamCardPayload {
  kind: 'summary' | 'approval' | 'error' | 'user' | 'system';
  title: string;
  body: string;
  steps?: string[];
  commandPreview?: string;
  resolved?: 'approved' | 'rejected';
}

export type LogEntryType = 'output' | 'status' | 'card';

export interface OutputLogPayload {
  chunk: string;
}

export interface StatusLogPayload {
  status: AgentStatus;
  exitCode?: number | null;
}

export interface LogEntry {
  seq: number;
  agentId: string;
  timestamp: number;
  type: LogEntryType;
  payload: OutputLogPayload | StatusLogPayload | StreamCardPayload;
}

export const EXTERNAL_PROVIDERS = ['codex', 'claude', 'agy', 'opencode', 'pi'] as const;
export type ExternalSessionProvider = (typeof EXTERNAL_PROVIDERS)[number];

export interface ExternalSessionInfo {
  sessionId: string;
  provider: ExternalSessionProvider;
  title: string;
  cwd: string;
  updatedAt: number;
  lastSnippet?: string;
  processAlive?: boolean;
  isSubagent?: boolean;
  parentSessionId?: string;
  subagentName?: string;
}
