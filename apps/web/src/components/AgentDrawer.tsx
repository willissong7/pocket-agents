import type {
  AgentControlPayload,
  AgentState,
  ExternalSessionInfo,
  ExternalSessionProvider,
} from '@pocket-agent/shared';
import { AgentStatusBadge } from './StatusBadge.js';

interface AgentDrawerProps {
  open: boolean;
  agents: AgentState[];
  selectedAgentId: string;
  externalSessions: ExternalSessionInfo[];
  onClose: () => void;
  onSelectAgent: (agentId: string) => void;
  onControlAgent: (agentId: string, action: AgentControlPayload['action']) => void;
  onObserveSession: (provider: ExternalSessionProvider, sessionId: string) => void;
  onResumeSession: (provider: ExternalSessionProvider, sessionId: string) => void;
}

export function AgentDrawer({
  open,
  agents,
  selectedAgentId,
  externalSessions,
  onClose,
  onSelectAgent,
  onControlAgent,
  onObserveSession,
  onResumeSession,
}: AgentDrawerProps) {
  if (!open) return null;

  return (
    <div
      data-testid="agent-drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="absolute inset-0 z-20 flex bg-[#03050a]/75 backdrop-blur-xs"
    >
      <div className="w-[84%] max-w-[340px] h-full bg-[#121722] border-r border-[#1f293d] px-4 pt-6 pb-6 flex flex-col gap-3.5 overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-bold text-[#f1f5f9]">本地 Agent 白名单</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="w-9 h-9 rounded-[10px] border border-[#1f293d] bg-[#0b0e14] text-[#f1f5f9] grid place-items-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        <p className="text-xs text-[#94a3b8]">
          仅允许启停宿主机 agents.config.json 已配置项
        </p>

        <div className="flex flex-col gap-2.5">
          {agents.map((agent) => {
            const selected = agent.id === selectedAgentId;
            const running =
              agent.status !== 'stopped' && agent.status !== 'error';

            return (
              <div
                key={agent.id}
                data-testid={`drawer-agent-${agent.id}`}
                onClick={() => {
                  onSelectAgent(agent.id);
                  onClose();
                }}
                className={`rounded-xl border p-3 flex flex-col gap-2 cursor-pointer transition ${
                  selected
                    ? 'border-sky-400/55 bg-sky-400/8'
                    : 'border-[#1f293d] bg-[#0b0e14] hover:border-[#2d3b55]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <strong className="text-sm text-[#f1f5f9] truncate">
                      {agent.name}
                    </strong>
                    <span className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-[#182030] border border-[#1f293d] text-[#94a3b8] shrink-0">
                      {agent.adapterType === 'hook' ? 'Hook/JSON' : 'PTY 终端'}
                    </span>
                  </div>
                  <AgentStatusBadge status={agent.status} />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-[11px] text-[#64748b] truncate">
                    {agent.cwd}
                  </span>
                  {running ? (
                    <button
                      type="button"
                      data-testid={`drawer-stop-${agent.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onControlAgent(agent.id, 'stop');
                      }}
                      className="text-xs font-semibold text-rose-400 hover:text-rose-300 shrink-0 cursor-pointer"
                    >
                      ■ 停止
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid={`drawer-start-${agent.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onControlAgent(agent.id, 'start');
                        onSelectAgent(agent.id);
                        onClose();
                      }}
                      className="text-xs font-semibold text-sky-400 hover:text-sky-300 shrink-0 cursor-pointer"
                    >
                      ▶ 启动会话
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-[#1f293d] flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#94a3b8]">
              电脑近期会话 (只读 / 接管)
            </h3>
            <span className="font-mono-code text-[11px] text-[#64748b]">
              {externalSessions.length}
            </span>
          </div>
          {externalSessions.length === 0 ? (
            <p className="text-[11px] text-[#64748b]">未发现本地 Codex / Claude / AGY 会话</p>
          ) : (
            <div className="flex flex-col gap-2">
              {externalSessions.slice(0, 8).map((sess) => (
                <div
                  key={`${sess.provider}:${sess.sessionId}`}
                  data-testid={`ext-session-${sess.provider}-${sess.sessionId}`}
                  onClick={() => {
                    onObserveSession(sess.provider, sess.sessionId);
                    onClose();
                  }}
                  className="rounded-xl border border-[#1f293d] bg-[#0b0e14] p-2.5 flex flex-col gap-1.5 cursor-pointer hover:border-[#2d3b55]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-[#182030] border border-[#1f293d] text-[#38bdf8] uppercase">
                      {sess.provider}
                    </span>
                    <button
                      type="button"
                      data-testid={`ext-resume-${sess.sessionId}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onResumeSession(sess.provider, sess.sessionId);
                        onClose();
                      }}
                      className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      ⚡ 接管续聊
                    </button>
                  </div>
                  <div className="text-xs text-[#f1f5f9] truncate">{sess.title}</div>
                  <div className="font-mono-code text-[10px] text-[#64748b] truncate">
                    {sess.cwd}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
