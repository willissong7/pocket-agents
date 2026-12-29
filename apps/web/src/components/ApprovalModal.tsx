interface ApprovalModalProps {
  open: boolean;
  agentName: string;
  commandPreview: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ApprovalModal({
  open,
  agentName,
  commandPreview,
  onCancel,
  onConfirm,
}: ApprovalModalProps) {
  if (!open) return null;

  return (
    <div
      data-testid="approve-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="absolute inset-0 z-30 grid place-items-center p-5 bg-[#03050a]/80 backdrop-blur-xs"
    >
      <div className="w-full rounded-[18px] border border-[#2d3b55] bg-[#121722] p-4.5 flex flex-col gap-3 shadow-2xl">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-400">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            高危操作防误触确认
          </span>
        </div>

        <p className="text-sm leading-relaxed text-[#f1f5f9]">
          确认向 <strong>{agentName}</strong> 发送批准指令执行以下操作？
        </p>

        <div className="rounded-lg border border-[#1f293d] bg-[#080a0f] px-3 py-2 font-mono-code text-xs text-amber-300 break-all leading-relaxed">
          {commandPreview}
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            data-testid="modal-cancel-btn"
            onClick={onCancel}
            className="rounded-[10px] border border-[#2d3b55] bg-[#182030] py-2.5 px-3 text-[13px] font-semibold text-[#f1f5f9] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="modal-confirm-btn"
            onClick={onConfirm}
            className="rounded-[10px] bg-emerald-500 py-2.5 px-3 text-[13px] font-bold text-[#041d14] hover:bg-emerald-400 cursor-pointer"
          >
            确认发送 (y)
          </button>
        </div>
      </div>
    </div>
  );
}
