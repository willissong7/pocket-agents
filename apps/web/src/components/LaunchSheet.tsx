import { useEffect, useMemo, useState } from 'react';
import type {
  AgentState,
  AgentToolState,
  ExternalSessionInfo,
  ExternalSessionProvider,
} from '@pocket-agent/shared';
import { AgentBrandIcon, WorkspaceFolderIcon } from './icons/index.js';
import {
  folderBaseName,
  getAgentToolId,
  isAgentRunning,
  isExternalMirroredByManaged,
  isExternalSessionActive,
} from './session-utils.js';

const INSTALL_HINTS: Record<string, string> = {
  codex: 'npm install -g @openai/codex',
  claude: 'npm install -g @anthropic-ai/claude-code',
  opencode: 'npm install -g opencode-ai',
  pi: 'npm install -g @mariozechner/pi-coding-agent',
  agy: '请通过 Antigravity 官方安装包安装 agy CLI',
};

interface LaunchSheetProps {
  open: boolean;
  initialToolId?: string;
  tools: AgentToolState[];
  agents: AgentState[];
  externalSessions: ExternalSessionInfo[];
  onClose: () => void;
  onStartDraft: (toolId: string, cwd: string, initialPrompt?: string) => void;
  onJumpToClient?: (toolId: string) => void;
  onOpenAgent?: (agentId: string) => void;
  onObserveSession?: (provider: ExternalSessionProvider, sessionId: string) => void;
  onRecheckInstalled?: () => Promise<AgentToolState[]>;
}

export function LaunchSheet({
  open,
  initialToolId,
  tools,
  agents,
  externalSessions,
  onClose,
  onStartDraft,
  onJumpToClient,
  onOpenAgent,
  onObserveSession,
  onRecheckInstalled,
}: LaunchSheetProps) {
  const [selectedId, setSelectedId] = useState(initialToolId || tools[0]?.id || '');
  const [cwd, setCwd] = useState('');
  const [prompt, setPrompt] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [recheckFeedback, setRecheckFeedback] = useState<string | null>(null);

  const suggestedDirs = useMemo(() => {
    const set = new Set<string>();
    for (const t of tools) {
      if (t.cwd) set.add(t.cwd);
    }
    for (const a of agents) {
      if (a.cwd) set.add(a.cwd);
    }
    for (const s of externalSessions) {
      if (s.cwd) set.add(s.cwd);
    }
    return Array.from(set).slice(0, 5);
  }, [tools, agents, externalSessions]);

  useEffect(() => {
    if (!open) return;
    const defaultReady = tools.find((t) => t.installed !== false)?.id ?? tools[0]?.id ?? '';
    const nextId =
      initialToolId && tools.some((t) => t.id === initialToolId) ? initialToolId : defaultReady;
    setSelectedId(nextId);
    const matched = tools.find((t) => t.id === nextId);
    setCwd(matched?.cwd ?? suggestedDirs[0] ?? '');
    setPrompt('');
    setCopiedCmd(false);
    setRecheckFeedback(null);
  }, [open, initialToolId, tools, suggestedDirs]);

  const selectedTool = tools.find((t) => t.id === selectedId);
  const isSelectedMissing = selectedTool?.installed === false;
  const runningForTool = useMemo(
    () =>
      isSelectedMissing
        ? []
        : agents.filter((a) => isAgentRunning(a) && getAgentToolId(a) === selectedId),
    [agents, isSelectedMissing, selectedId],
  );
  const selectedExternals = useMemo(
    () =>
      externalSessions.filter(
        (s) =>
          !s.isSubagent &&
          s.provider === selectedId &&
          !isExternalMirroredByManaged(s, runningForTool),
      ),
    [externalSessions, runningForTool, selectedId],
  );
  const activeExternals = useMemo(
    () => selectedExternals.filter((s) => isExternalSessionActive(s)),
    [selectedExternals],
  );

  if (!open) return null;

  const historyExternalCount = Math.max(0, selectedExternals.length - activeExternals.length);
  const totalExistingCount = runningForTool.length + selectedExternals.length;
  const latestActiveExternal = activeExternals[0];
  const missingCmd = selectedTool?.command || selectedTool?.id || '';
  const installHint = selectedTool ? INSTALL_HINTS[selectedTool.id] : undefined;

  const handleCopyInstallCmd = () => {
    if (!installHint) return;
    void navigator.clipboard?.writeText(installHint).catch(() => undefined);
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 1800);
  };

  const handleRecheck = async () => {
    if (!onRecheckInstalled || rechecking) return;
    setRechecking(true);
    setRecheckFeedback(null);
    try {
      const updated = await onRecheckInstalled();
      const target = updated.find((t) => t.id === selectedId);
      if (target && target.installed !== false) {
        setRecheckFeedback(`✓ 已检测到 ${target.name}，「未安装」标签已自动消除`);
      } else {
        setRecheckFeedback(`已重新检测：当前电脑仍未找到命令 ${missingCmd}`);
      }
    } finally {
      setRechecking(false);
    }
  };

  return (
    <div
      data-testid="launch-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="absolute inset-0 z-30 flex items-end bg-[#03050a]/75 backdrop-blur-xs"
    >
      <div className="w-full max-h-[84%] bg-gradient-to-b from-[#141a27] to-[#0f141f] border-t border-white/[0.12] rounded-t-[24px] px-4 pt-2.5 pb-6 flex flex-col gap-3.5 overflow-y-auto shadow-[0_-18px_48px_rgba(0,0,0,0.68)]">
        <div className="w-9 h-1 rounded-full bg-slate-400/30 mx-auto shrink-0" />

        {isSelectedMissing && selectedTool ? (
          <>
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-[13px] bg-[#0b0f18] border border-white/[0.10] grid place-items-center shrink-0">
                  <AgentBrandIcon agent={selectedTool.id} size={22} />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[15px] font-bold text-[#f8fafc] truncate">
                      {selectedTool.name}
                    </h2>
                    <span className="rounded-full border border-amber-500/28 bg-amber-500/14 px-2 py-0.5 text-[10px] font-semibold text-amber-400 shrink-0">
                      宿主机未安装
                    </span>
                  </div>
                  <p className="text-[11.5px] text-[#94a3b8] truncate mt-0.5">
                    当前电脑未检测到可执行命令 {missingCmd}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭提示面板"
                className="w-8 h-8 rounded-[10px] border border-white/[0.08] bg-white/[0.04] text-[#94a3b8] hover:text-[#f8fafc] grid place-items-center cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div
              data-testid="launch-missing-guide"
              className="rounded-[14px] border border-white/[0.08] bg-[#090d16]/75 p-3.5 flex flex-col gap-2.5"
            >
              <p className="text-[12.5px] leading-[1.55] text-[#cbd5e1]">
                当前连接的电脑尚未安装 <strong className="text-[#f8fafc]">{selectedTool.name}</strong>
                （未在系统 PATH 中找到{' '}
                <code className="font-mono-code text-[11.5px] text-[#38bdf8] bg-sky-400/10 px-1.5 py-0.5 rounded">
                  {missingCmd}
                </code>
                ），因此暂无法直接创建新会话。
              </p>

              {installHint && (
                <div className="flex items-center justify-between gap-2 rounded-[10px] border border-white/[0.08] bg-[#070a10] px-2.5 py-2">
                  <span className="font-mono-code text-[11.5px] text-[#e2e8f0] overflow-x-auto no-scrollbar whitespace-nowrap">
                    {installHint}
                  </span>
                  {installHint.startsWith('npm ') && (
                    <button
                      type="button"
                      onClick={handleCopyInstallCmd}
                      className="rounded-[7px] bg-sky-400/15 hover:bg-sky-400/25 px-2.5 py-1 text-[11px] font-semibold text-[#38bdf8] whitespace-nowrap shrink-0 cursor-pointer transition"
                    >
                      {copiedCmd ? '已复制 ✓' : '复制命令'}
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-start gap-1.5 text-[11px] text-[#94a3b8] leading-[1.45]">
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2"
                  className="shrink-0 mt-0.5"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 8v4l2.5 2.5" />
                </svg>
                <span>
                  在电脑终端安装完成后无需重启 pagt，顶部入口会自动消除「未安装」标签并恢复可用。
                </span>
              </div>

              {recheckFeedback && (
                <div
                  data-testid="launch-recheck-feedback"
                  className="rounded-lg border border-sky-400/25 bg-sky-400/10 px-2.5 py-1.5 text-[11px] text-[#bae6fd]"
                >
                  {recheckFeedback}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="launch-recheck-btn"
                disabled={rechecking || !onRecheckInstalled}
                onClick={() => void handleRecheck()}
                className="rounded-xl border border-sky-400/35 bg-sky-400/12 hover:bg-sky-400/20 disabled:opacity-50 py-2.5 px-3 text-[12.5px] font-semibold text-[#38bdf8] cursor-pointer transition"
              >
                {rechecking ? '检测中...' : '↻ 立即重新检测'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#1e293b] hover:bg-[#293548] py-2.5 px-3 text-[12.5px] font-semibold text-[#f1f5f9] cursor-pointer transition"
              >
                我知道了
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-bold text-[#f1f5f9]">新建对话</h2>
                <p className="text-[11px] text-[#94a3b8]">
                  支持同时开启多个独立对话，互不干扰
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭启动面板"
                className="w-8 h-8 rounded-[10px] border border-[#1f293d] bg-[#0b0e14] text-[#f1f5f9] grid place-items-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[#94a3b8]">1. 选择 Agent 客户端</span>
              <div className="flex flex-wrap gap-1.5">
                {tools.map((tool) => {
                  const active = tool.id === selectedId;
                  const missing = tool.installed === false;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      data-testid={`launch-pick-${tool.id}`}
                      onClick={() => {
                        setSelectedId(tool.id);
                        setRecheckFeedback(null);
                        if (!cwd) setCwd(tool.cwd);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-mono-code text-[11px] cursor-pointer transition ${
                        active
                          ? 'border-[#38bdf8] bg-sky-400/15 text-[#38bdf8] font-semibold'
                          : missing
                            ? 'border-slate-400/18 bg-[#0b0e14]/70 text-[#94a3b8] hover:border-amber-500/35'
                            : 'border-[#1f293d] bg-[#0b0e14] text-[#94a3b8] hover:border-[#2d3b55]'
                      }`}
                    >
                      <span className={missing ? 'opacity-65 saturate-50' : ''}>
                        <AgentBrandIcon agent={tool.id} size={13} />
                      </span>
                      <span>{tool.name}</span>
                      {missing && (
                        <span className="rounded-full bg-amber-500/14 border border-amber-500/25 px-1.5 py-[0.5px] text-[9.5px] font-sans font-semibold text-amber-400">
                          未安装
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedTool && totalExistingCount > 0 && (
              <div
                data-testid="launch-existing-summary"
                className="rounded-xl border border-sky-400/30 bg-[#0f172a]/75 p-2.5 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#f1f5f9] truncate">
                      {selectedTool.name} · 进行中与已有会话
                    </div>
                    <div className="text-[11px] text-[#94a3b8] mt-0.5 flex flex-wrap items-center gap-1.5">
                      {runningForTool.length > 0 && (
                        <span className="text-[#38bdf8] font-semibold">
                          {runningForTool.length} 托管中
                        </span>
                      )}
                      {activeExternals.length > 0 && (
                        <span className="text-emerald-400 font-semibold">
                          {runningForTool.length > 0 ? '· ' : ''}
                          {activeExternals.length} 本机活跃
                        </span>
                      )}
                      {historyExternalCount > 0 && (
                        <span>
                          {runningForTool.length > 0 || activeExternals.length > 0 ? '· ' : ''}
                          {historyExternalCount} 历史
                        </span>
                      )}
                    </div>
                  </div>
                  {onJumpToClient && (
                    <button
                      type="button"
                      data-testid="launch-jump-client-btn"
                      onClick={() => onJumpToClient(selectedTool.id)}
                      className="rounded-lg border border-sky-400/45 bg-sky-400/12 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-400/20 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      查看全部 →
                    </button>
                  )}
                </div>

                {runningForTool.length > 0 && onOpenAgent ? (
                  <div className="flex flex-col gap-1.5">
                    {runningForTool.slice(0, 3).map((inst) => (
                      <button
                        key={inst.id}
                        type="button"
                        data-testid={`launch-quick-managed-btn-${inst.id}`}
                        onClick={() => {
                          onClose();
                          onOpenAgent(inst.id);
                        }}
                        className="w-full rounded-lg border border-[#1f293d] bg-[#0b0e14]/90 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] hover:border-[#38bdf8] cursor-pointer text-left"
                      >
                        <span className="text-[#e2e8f0] truncate">
                          ● {inst.sessionTitle || inst.lastSnippet || `${inst.name} 对话中`}
                          <span className="text-[#64748b] font-mono-code ml-1.5">
                            · {folderBaseName(inst.cwd)}
                          </span>
                        </span>
                        <span className="text-[#38bdf8] font-semibold shrink-0">直达</span>
                      </button>
                    ))}
                  </div>
                ) : latestActiveExternal && onObserveSession ? (
                  <button
                    type="button"
                    data-testid="launch-quick-ext-btn"
                    onClick={() => {
                      onClose();
                      onObserveSession(latestActiveExternal.provider, latestActiveExternal.sessionId);
                    }}
                    className="w-full rounded-lg border border-[#1f293d] bg-[#0b0e14]/90 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] hover:border-emerald-400/60 cursor-pointer text-left"
                  >
                    <span className="text-[#e2e8f0] truncate">● {latestActiveExternal.title}</span>
                    <span className="text-emerald-400 font-semibold shrink-0">查看</span>
                  </button>
                ) : null}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[#94a3b8]">2. 工作目录（Project CWD）</span>
              {suggestedDirs.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {suggestedDirs.map((dir) => {
                    const active = cwd === dir;
                    return (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setCwd(dir)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-mono-code text-[11px] cursor-pointer transition ${
                          active
                            ? 'border-[#38bdf8] bg-sky-400/15 text-[#38bdf8]'
                            : 'border-[#1f293d] bg-[#0b0e14] text-[#94a3b8]'
                        }`}
                      >
                        <WorkspaceFolderIcon size={12} />
                        <span>{folderBaseName(dir)}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="/path/to/project"
                className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2 font-mono-code text-xs text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[#94a3b8]">
                3. 首条指令（可选，留空直接进控制台）
              </span>
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="例如：帮我检查当前分支改动并运行单测"
                className="w-full rounded-[10px] border border-[#1f293d] bg-[#0b0e14] px-3 py-2 text-[13px] text-[#f1f5f9] outline-none focus:border-[#38bdf8]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                data-testid="launch-confirm-btn"
                disabled={!selectedId}
                onClick={() => {
                  if (!selectedId) return;
                  onStartDraft(selectedId, cwd.trim(), prompt.trim() || undefined);
                  onClose();
                }}
                className="w-full rounded-[11px] bg-[#38bdf8] py-3 px-4 text-sm font-bold text-[#06131f] hover:bg-sky-300 disabled:opacity-50 transition cursor-pointer"
              >
                {prompt.trim() ? '发送并开始新对话' : '新建对话'}
              </button>
              {runningForTool.length > 0 && (
                <p className="text-[11px] text-[#94a3b8] text-center">
                  将开启独立新对话，不影响上方正在运行的会话
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
