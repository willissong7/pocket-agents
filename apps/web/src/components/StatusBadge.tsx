import type { AgentStatus } from '@pocket-agent/shared';
import type { ConnectionStatus } from '../socket/socket-client.js';

const AGENT_STATUS_META: Record<
  AgentStatus,
  { label: string; bg: string; text: string; dot: string; glow?: boolean }
> = {
  idle: {
    label: '空闲',
    bg: 'bg-slate-500/15',
    text: 'text-slate-300',
    dot: 'bg-slate-400',
  },
  running: {
    label: '运行中',
    bg: 'bg-sky-400/15',
    text: 'text-sky-400',
    dot: 'bg-sky-400',
    glow: true,
  },
  waiting_input: {
    label: '等待输入',
    bg: 'bg-violet-400/15',
    text: 'text-violet-300',
    dot: 'bg-violet-400',
  },
  waiting_approval: {
    label: '等待审批',
    bg: 'bg-amber-500/15',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
  },
  error: {
    label: '已报错',
    bg: 'bg-rose-500/15',
    text: 'text-rose-400',
    dot: 'bg-rose-500',
  },
  stopped: {
    label: '已停止',
    bg: 'bg-slate-500/15',
    text: 'text-slate-400',
    dot: 'bg-slate-500',
  },
};

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const meta = AGENT_STATUS_META[status];
  return (
    <span
      data-testid="agent-status-badge"
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${meta.bg} ${meta.text}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${meta.dot} ${
          meta.glow ? 'shadow-[0_0_8px_#38bdf8]' : ''
        }`}
      />
      {meta.label}
    </span>
  );
}

const CONN_META: Record<
  ConnectionStatus,
  { label: string; bg: string; text: string; dot: string }
> = {
  connected: {
    label: '已连接',
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-400',
    dot: 'bg-emerald-400',
  },
  connecting: {
    label: '握手中',
    bg: 'bg-sky-400/15',
    text: 'text-sky-400',
    dot: 'bg-sky-400',
  },
  reconnecting: {
    label: '重连中',
    bg: 'bg-amber-500/15',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
  },
  auth_error: {
    label: '鉴权失败',
    bg: 'bg-rose-500/15',
    text: 'text-rose-400',
    dot: 'bg-rose-500',
  },
  disconnected: {
    label: '未连接',
    bg: 'bg-slate-500/15',
    text: 'text-slate-400',
    dot: 'bg-slate-500',
  },
};

export function ConnectionBadge({ status }: { status: ConnectionStatus }) {
  const meta = CONN_META[status];
  return (
    <span
      data-testid="connection-badge"
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${meta.bg} ${meta.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${meta.dot}`} />
      {meta.label}
    </span>
  );
}
