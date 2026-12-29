import type { FileReadAck } from '@pocket-agent/shared';

interface FileAccessErrorViewProps {
  rawRef: string;
  resolvedPath?: string;
  status: FileReadAck['status'];
  reason: string;
  suggestedAllowDir?: string;
  onRecheck: () => void;
  onCopyText: (text: string, label: string) => void;
  onClose: () => void;
}

export function FileAccessErrorView({
  rawRef,
  resolvedPath,
  status,
  reason,
  suggestedAllowDir,
  onRecheck,
  onCopyText,
  onClose,
}: FileAccessErrorViewProps) {
  const displayPath = resolvedPath ?? rawRef;

  if (status === 'outside_whitelist') {
    const cliCommand = suggestedAllowDir
      ? `pagt config files add "${suggestedAllowDir}"`
      : 'pagt config files add "<目录路径>"';

    return (
      <div
        data-testid="file-error-outside"
        className="my-auto rounded-2xl border border-amber-500/45 bg-gradient-to-b from-amber-500/10 to-[#121722] p-4 flex flex-col gap-3.5"
      >
        <div className="w-10 h-10 rounded-xl border border-amber-400/35 bg-amber-500/15 text-amber-300 flex items-center justify-center text-lg">
          🔒
        </div>
        <div className="text-[15.5px] font-bold text-[#f8fafc] leading-snug">
          目录超出授权范围，已拦截读取
        </div>
        <div className="text-[12.5px] text-[#94a3b8] leading-relaxed">
          {reason}。若需要在手机端查阅该目录文件，请在电脑终端执行以下命令将其加入文件阅读白名单（即时热生效）：
        </div>
        <div className="rounded-xl border border-[#1f293d] bg-[#070a10] px-3 py-2.5 font-mono-code text-[11px] text-amber-200 overflow-x-auto whitespace-nowrap">
          {cliCommand}
        </div>
        <div className="text-[11px] font-mono-code text-[#64748b] break-all">
          目标路径：{displayPath}
        </div>
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={() => onCopyText(cliCommand, '已复制白名单授权命令')}
            className="h-11 rounded-xl bg-amber-500 text-[#1c1002] text-[13px] font-bold hover:bg-amber-400 cursor-pointer"
          >
            复制授权命令
          </button>
          <button
            type="button"
            onClick={onRecheck}
            className="h-[42px] rounded-xl border border-[#2d3b55] bg-[#182030] text-[#f1f5f9] text-[12.5px] font-semibold hover:border-sky-400/60 cursor-pointer"
          >
            已在电脑授权 · 重新检测并打开
          </button>
          <button
            type="button"
            onClick={() => onCopyText(displayPath, '已复制文件路径')}
            className="h-[42px] rounded-xl border border-[#2d3b55] bg-[#121722] text-[#cbd5e1] text-[12.5px] font-semibold hover:border-[#3d4f73] cursor-pointer"
          >
            仅复制文件路径
          </button>
        </div>
      </div>
    );
  }

  if (status === 'sensitive_blocked') {
    return (
      <div
        data-testid="file-error-sensitive"
        className="my-auto rounded-2xl border border-rose-500/45 bg-gradient-to-b from-rose-500/10 to-[#121722] p-4 flex flex-col gap-3.5"
      >
        <div className="w-10 h-10 rounded-xl border border-rose-400/35 bg-rose-500/15 text-rose-300 flex items-center justify-center text-lg">
          🛡
        </div>
        <div className="text-[15.5px] font-bold text-[#f8fafc] leading-snug">
          命中敏感凭据文件保护策略
        </div>
        <div className="text-[12.5px] text-[#94a3b8] leading-relaxed">
          {reason}（包含 <code className="font-mono-code text-rose-200">.env*</code>、私钥、证书与凭证目录）。为避免密钥泄露，远程阅读器禁止读取该文件。
        </div>
        <div className="rounded-xl border border-[#1f293d] bg-[#070a10] px-3 py-2 font-mono-code text-[11px] text-[#94a3b8] break-all">
          {displayPath}
        </div>
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={() => onCopyText(displayPath, '已复制文件路径')}
            className="h-[42px] rounded-xl border border-[#2d3b55] bg-[#182030] text-[#f1f5f9] text-[12.5px] font-semibold cursor-pointer"
          >
            复制路径（在电脑本地查看）
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-[42px] rounded-xl border border-[#1f293d] bg-[#121722] text-[#94a3b8] text-[12.5px] font-semibold cursor-pointer"
          >
            返回对话
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="file-error-generic"
      className="my-auto rounded-2xl border border-[#2d3b55] bg-[#121722] p-4 flex flex-col gap-3.5"
    >
      <div className="w-10 h-10 rounded-full border border-amber-400/30 bg-amber-500/12 text-amber-300 flex items-center justify-center text-lg font-bold">
        !
      </div>
      <div className="text-[15.5px] font-bold text-[#f8fafc] leading-snug">
        {status === 'too_large'
          ? '文件体积超出移动端预览上限'
          : status === 'not_found'
            ? '目标文件不存在或已被移动'
            : '无法打开该文件'}
      </div>
      <div className="text-[12.5px] text-[#94a3b8] leading-relaxed">{reason}</div>
      <div className="rounded-xl border border-[#1f293d] bg-[#070a10] px-3 py-2 font-mono-code text-[11px] text-[#94a3b8] break-all">
        {displayPath}
      </div>
      <div className="flex flex-col gap-2 pt-1">
        <button
          type="button"
          onClick={onRecheck}
          className="h-11 rounded-xl bg-[#38bdf8] text-[#06131f] text-[13px] font-bold hover:bg-sky-300 cursor-pointer"
        >
          重新检测文件状态
        </button>
        <button
          type="button"
          onClick={() => onCopyText(displayPath, '已复制路径')}
          className="h-[42px] rounded-xl border border-[#2d3b55] bg-[#182030] text-[#f1f5f9] text-[12.5px] font-semibold cursor-pointer"
        >
          复制路径
        </button>
        <button
          type="button"
          onClick={onClose}
          className="h-[42px] rounded-xl border border-[#1f293d] bg-[#121722] text-[#94a3b8] text-[12.5px] font-semibold cursor-pointer"
        >
          关闭弹窗
        </button>
      </div>
    </div>
  );
}
