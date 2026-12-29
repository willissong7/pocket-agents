import readline from 'node:readline';
import qrcode from 'qrcode-terminal';
import type { PairAccessMode, PairClientInfo } from '@pocket-agent/shared';
import type { PendingPairSummary } from '../auth/pair-approval-store.js';
import { sendAdminCommand } from './admin-ipc.js';
import {
  ansi,
  displayWidth,
  getBoxWidth,
  padRightWidth,
  renderBox,
  truncateToWidth,
} from './tui.js';

export interface BuiltPairUrls {
  primaryPairUrl: string;
  primaryMode: PairAccessMode;
  lanPairUrl?: string;
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return false;
}

export function inferEndpointAccessMode(endpoint: string): PairAccessMode {
  try {
    const parsed = new URL(endpoint);
    if (isPrivateHostname(parsed.hostname)) return 'lan';
    return 'public';
  } catch {
    return 'lan';
  }
}

export function buildPairUrls(params: {
  primaryEndpoint: string;
  lanEndpoint?: string;
  pairingCode: string;
}): BuiltPairUrls {
  const cleanPrimary = params.primaryEndpoint.replace(/\/+$/, '');
  const cleanLan = params.lanEndpoint?.replace(/\/+$/, '');
  const primaryMode = inferEndpointAccessMode(cleanPrimary);
  const primaryPairUrl = `${cleanPrimary}/#pair=${params.pairingCode}&mode=${primaryMode}`;
  const lanPairUrl =
    cleanLan && cleanLan !== cleanPrimary
      ? `${cleanLan}/#pair=${params.pairingCode}&mode=lan`
      : undefined;
  return { primaryPairUrl, primaryMode, lanPairUrl };
}

function generateQrLines(url: string): string[] {
  let out = '';
  qrcode.generate(url, { small: true }, (rendered: string) => {
    out = rendered;
  });
  return out.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
}

/**
 * 渲染单码或双码：终端宽度充足时将局域网码与公网码左右并排，压缩至单屏高度免滚屏；窄终端自动降级竖排。
 */
export function printPairQrCodes(params: {
  primaryPairUrl: string;
  lanPairUrl?: string;
  columns?: number;
}): void {
  if (!params.lanPairUrl) {
    qrcode.generate(params.primaryPairUrl, { small: true });
    return;
  }

  const leftTitle = '[二维码 1/2 · 局域网直连]';
  const rightTitle = '[二维码 2/2 · 网关公网]';
  const leftLines = generateQrLines(params.lanPairUrl);
  const rightLines = generateQrLines(params.primaryPairUrl);
  const leftW = Math.max(displayWidth(leftTitle), ...leftLines.map((l) => displayWidth(l)));
  const rightW = Math.max(displayWidth(rightTitle), ...rightLines.map((l) => displayWidth(l)));
  const gap = 4;
  const cols = params.columns ?? process.stdout.columns ?? 80;

  if (cols >= leftW + gap + rightW) {
    const header = `${padRightWidth(ansi.boldCyan(leftTitle), leftW)}${' '.repeat(gap)}${ansi.boldGreen(rightTitle)}`;
    console.log(header);
    const totalRows = Math.max(leftLines.length, rightLines.length);
    for (let i = 0; i < totalRows; i += 1) {
      const l = leftLines[i] ?? '';
      const r = rightLines[i] ?? '';
      console.log(`${padRightWidth(l, leftW)}${' '.repeat(gap)}${r}`);
    }
    return;
  }

  console.log(leftTitle);
  console.log(leftLines.join('\n'));
  console.log(`\n${rightTitle}`);
  console.log(rightLines.join('\n'));
}

function formatAccessModeLabel(mode: PairAccessMode): string {
  if (mode === 'lan') return '局域网直连 (lan)';
  return '公网反代网关 (public)';
}

function formatFormFactor(info?: PairClientInfo): string {
  const form =
    info?.formFactor === 'mobile'
      ? '手机'
      : info?.formFactor === 'tablet'
        ? '平板'
        : info?.formFactor === 'desktop'
          ? '桌面端'
          : '未知形态';
  const mode = info?.displayMode === 'pwa' ? 'PWA 独立窗口' : '浏览器';
  return `${form} (${mode})`;
}

const DECISION_OPTIONS = [
  {
    approve: true,
    label: '1. 同意接入并签发通行证',
    hint: '写入本机 devices 表，立即放行建连',
    dotColor: ansi.boldGreen,
  },
  {
    approve: false,
    label: '2. 拒绝本次配对请求',
    hint: '拦截连接，零写入数据库并销毁配对码',
    dotColor: ansi.boldRed,
  },
] as const;

function buildApprovalDetailLines(req: PendingPairSummary): string[] {
  const deadline = new Date(req.expiresAt).toLocaleTimeString();
  const info = req.clientInfo;
  const osBrowser = [info?.os, info?.browser].filter(Boolean).join(' · ') || req.userAgent || '未知客户端';
  const screenLocaleTz = [info?.screen, info?.language, info?.timezone].filter(Boolean).join(' · ');

  const lines: string[] = [
    ansi.boldYellow('── 安全核验锚点（服务端实测 · 不可伪造） ──'),
    `公钥指纹   : ${ansi.boldYellow(req.fingerprint)}  (请确认与手机屏幕完全一致)`,
    `来源真实IP : ${ansi.boldCyan(req.pairedIp)}`,
    `接入模式   : ${ansi.boldGreen(formatAccessModeLabel(req.accessMode))}  ·  时限: ${ansi.boldYellow(`60s（截止 ${deadline}）`)}`,
    '',
    ansi.boldCyan('── 客户端上报画像（辅助辨认设备） ──'),
    `设备名称   : ${ansi.bold(req.deviceName)}`,
    `系统浏览器 : ${osBrowser}  ·  形态: ${formatFormFactor(info)}`,
  ];

  if (screenLocaleTz) {
    lines.push(`屏幕与时区 : ${screenLocaleTz}`);
  }
  if (info?.origin) {
    lines.push(`来源页面   : ${info.origin}`);
  }

  return lines;
}

function renderDecisionMenu(selectedIdx: number, width: number): string {
  const innerWidth = width - 4;
  const menuLines = DECISION_OPTIONS.map((opt, idx) => {
    const selected = idx === selectedIdx;
    const hintText = `  ${opt.hint}`;
    const hintW = displayWidth(hintText);
    const prefixW = 6; // " ❯ ● " / "   ○ "
    const maxLabelW = Math.max(12, innerWidth - prefixW - hintW);
    const safeLabel = truncateToWidth(opt.label, maxLabelW);
    const gap = Math.max(1, innerWidth - prefixW - displayWidth(safeLabel) - hintW);

    if (selected) {
      const plainRow = ` ❯ ● ${safeLabel}${' '.repeat(gap)}${hintText} `;
      return ansi.inverse(padRightWidth(plainRow, innerWidth));
    }
    return `   ${opt.dotColor('●')} ${safeLabel}${' '.repeat(gap)}${ansi.cyan(hintText)}`;
  });

  return renderBox('请选择审核结果（↑/↓ 移动光标，Enter 确认）', menuLines, width, ansi.blue);
}

export type InteractivePairOutcome = 'approved' | 'rejected' | 'cancelled' | 'expired';

/**
 * 终端交互式配对审批守卫：
 * 1. 打印二维码后驻留等待手机发起 POST /auth/pair；
 * 2. 收到待审批请求时响铃 (\x07) 并展示分层核验框（不可伪造安全锚点 + 客户端上报画像）；
 * 3. 提供与 pagt 主菜单一致的 ↑/↓ + Enter 选项交互菜单，仅经由本机 admin.sock (0o600) 落库。
 */
export async function waitForInteractivePairApproval(params: {
  dataDir: string;
  expiresAt: number;
  pollIntervalMs?: number;
}): Promise<InteractivePairOutcome> {
  const pollIntervalMs = params.pollIntervalMs ?? 600;
  const stdin = process.stdin;
  const stdout = process.stdout;

  if (!stdin.isTTY || !stdout.isTTY) {
    console.log('[提示] 当前非交互终端，请在收到配对请求后使用交互终端确认审批。');
    return 'cancelled';
  }

  console.log(
    ansi.cyan('⏳ 正在等待手机 / 浏览器扫码或输入配对码...（按 Esc / Ctrl+C 取消并作废当前配对码）'),
  );

  return new Promise<InteractivePairOutcome>((resolve) => {
    readline.emitKeypressEvents(stdin);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let settled = false;
    let inAltScreen = false;
    let activePending: PendingPairSummary | null = null;
    let selectedIdx = 0; // 0: approve, 1: reject
    let deciding = false;
    let pollInFlight = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const enterAltScreen = () => {
      if (inAltScreen || !stdout.isTTY) return;
      inAltScreen = true;
      // Standard VT/xterm alternate screen buffer has zero scrollback, forcing viewport snap across terminals
      stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H');
    };

    const leaveAltScreen = () => {
      if (!inAltScreen || !stdout.isTTY) return;
      inAltScreen = false;
      stdout.write('\x1b[?25h\x1b[?1049l');
    };

    const cleanup = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      leaveAltScreen();
      stdin.removeListener('keypress', onKey);
      // When invoked inside an active pagt TUI session (wasRaw === true), keep raw/flowing intact
      // so returning to the menu does not trigger Windows libuv TTY pause/setRawMode stalls.
      if (!wasRaw) {
        if (stdin.isTTY) stdin.setRawMode(false);
        stdin.pause();
      }
    };

    const finish = (outcome: InteractivePairOutcome) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(outcome);
    };

    const drawApprovalScreen = (req: PendingPairSummary, isFirstArrival: boolean) => {
      const width = getBoxWidth();
      enterAltScreen();
      if (isFirstArrival) stdout.write('\x07');
      const parts = [
        ansi.bold('=== Pocket Agent · 双向人工审批配对 ==='),
        '',
        renderBox('⚠ 收到新设备配对申请 · 请核对信息与指纹', buildApprovalDetailLines(req), width, ansi.yellow),
        '',
        renderDecisionMenu(selectedIdx, width),
        '',
        '  快捷键：↑/↓ 选择  ·  Enter 确认  ·  数字键 1/2 直达  ·  Esc 拒绝并退出',
      ];
      stdout.write(`\x1b[H\x1b[J${parts.join('\n')}\n`);
    };

    const submitDecision = async (approve: boolean) => {
      if (!activePending || deciding || settled) return;
      deciding = true;
      const target = activePending;
      const res = await sendAdminCommand(params.dataDir, {
        type: 'pair:decision',
        requestId: target.requestId,
        approve,
      });

      leaveAltScreen();
      if (!res?.ok) {
        console.log(
          ansi.boldRed(`\n✕ 审批提交失败: ${res && !res.ok ? res.error : '无法连接本地服务'}\n`),
        );
        finish('expired');
        return;
      }

      if (approve && res.decision === 'approved') {
        console.log('');
        console.log(
          renderBox(
            '✓ 已批准绑定 · 写入本机 devices 表成功',
            [
              `已授权设备 : ${ansi.boldGreen(res.deviceName ?? target.deviceName)} (${res.deviceId ?? '-'})`,
              `公钥指纹   : ${ansi.boldCyan(res.fingerprint ?? target.fingerprint)}`,
              `来源 IP    : ${target.pairedIp}`,
              '安全通道   : 已通过本机 admin.sock (0600) 落库，客户端已自动放行建连',
            ],
            getBoxWidth(),
            ansi.green,
          ),
        );
        console.log('');
        finish('approved');
      } else {
        console.log('');
        console.log(
          renderBox(
            '✕ 已拒绝本次设备配对申请',
            [
              `已拦截设备 : ${ansi.boldRed(target.deviceName)} (${target.pairedIp})`,
              '数据库状态 : 本机 devices 表零写入，临时配对码已销毁',
            ],
            getBoxWidth(),
            ansi.red,
          ),
        );
        console.log('');
        finish('rejected');
      }
    };

    const cancelPairing = async () => {
      if (deciding || settled) return;
      deciding = true;
      await sendAdminCommand(params.dataDir, { type: 'pair:cancel' });
      console.log(ansi.yellow('\n已取消本次配对，当前配对码已立即作废。\n'));
      finish('cancelled');
    };

    const onKey = (str: string, key: readline.Key) => {
      if (settled || deciding) return;
      const isCtrlC = Boolean(key?.ctrl && key?.name === 'c');
      const isEsc = key?.name === 'escape';

      if (!activePending) {
        if (isCtrlC || isEsc || key?.name === 'q') {
          void cancelPairing();
        }
        return;
      }

      if (key?.name === 'up' || key?.name === 'k') {
        selectedIdx = (selectedIdx - 1 + DECISION_OPTIONS.length) % DECISION_OPTIONS.length;
        drawApprovalScreen(activePending, false);
        return;
      }
      if (key?.name === 'down' || key?.name === 'j') {
        selectedIdx = (selectedIdx + 1) % DECISION_OPTIONS.length;
        drawApprovalScreen(activePending, false);
        return;
      }
      if (key?.name === 'return' || key?.name === 'enter') {
        const picked = DECISION_OPTIONS[selectedIdx];
        void submitDecision(Boolean(picked?.approve));
        return;
      }
      if (str === '1') {
        void submitDecision(true);
        return;
      }
      if (str === '2' || isEsc || isCtrlC) {
        void submitDecision(false);
      }
    };

    const pollOnce = async () => {
      if (settled || deciding || pollInFlight) return;
      pollInFlight = true;
      try {
        const res = await sendAdminCommand(params.dataDir, { type: 'pair:pending' });
        if (settled || deciding) return;

        if (!res || !res.ok) {
          console.log(ansi.boldRed('\n✕ 与本地 Pocket Agent 服务的连接已断开，停止配对等待。\n'));
          finish('cancelled');
          return;
        }

        const nextPending = res.pending?.[0] ?? null;
        if (nextPending) {
          const isNew = !activePending || activePending.requestId !== nextPending.requestId;
          activePending = nextPending;
          if (isNew) {
            selectedIdx = 0;
            drawApprovalScreen(nextPending, true);
          }
          return;
        }

        if (activePending) {
          leaveAltScreen();
          console.log(ansi.yellow('\n⏱ 配对审批请求已超时（60s 未确认），已自动作废。\n'));
          finish('expired');
          return;
        }

        if (!res.pairingActive && Date.now() >= params.expiresAt) {
          console.log(ansi.yellow('\n⏱ 当前配对码已过期，请重新运行 pagt pair 生成新码。\n'));
          finish('expired');
        }
      } finally {
        pollInFlight = false;
      }
    };

    stdin.on('keypress', onKey);
    pollTimer = setInterval(() => {
      void pollOnce();
    }, pollIntervalMs);
    void pollOnce();
  });
}
