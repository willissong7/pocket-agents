import readline from 'node:readline';

const USE_COLOR = !process.env.NO_COLOR;
const paint = (code: string, text: string) => (USE_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text);

export const ansi = {
  bold: (s: string) => paint('1', s),
  cyan: (s: string) => paint('36', s),
  boldCyan: (s: string) => paint('1;36', s),
  green: (s: string) => paint('32', s),
  boldGreen: (s: string) => paint('1;32', s),
  blue: (s: string) => paint('34', s),
  boldBlue: (s: string) => paint('1;34', s),
  magenta: (s: string) => paint('35', s),
  boldMagenta: (s: string) => paint('1;35', s),
  yellow: (s: string) => paint('33', s),
  boldYellow: (s: string) => paint('1;33', s),
  red: (s: string) => paint('31', s),
  boldRed: (s: string) => paint('1;31', s),
  inverse: (s: string) => paint('7;1', s),
};

// eslint-disable-next-line no-control-regex
const ANSI_REGEX = /\x1b\[[0-9;]*m/g;

export function stripAnsi(str: string): string {
  return str.replace(ANSI_REGEX, '');
}

function isWideCodePoint(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe19) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff)
  );
}

export function displayWidth(str: string): number {
  const plain = stripAnsi(str);
  let width = 0;
  for (const ch of plain) {
    const code = ch.codePointAt(0) ?? 0;
    width += isWideCodePoint(code) ? 2 : 1;
  }
  return width;
}

export function truncateToWidth(str: string, maxWidth: number): string {
  if (displayWidth(str) <= maxWidth) return str;
  const plain = stripAnsi(str);
  let out = '';
  let w = 0;
  for (const ch of plain) {
    const cw = isWideCodePoint(ch.codePointAt(0) ?? 0) ? 2 : 1;
    if (w + cw > maxWidth - 1) break;
    out += ch;
    w += cw;
  }
  return `${out}…`;
}

export function padRightWidth(str: string, targetWidth: number): string {
  const w = displayWidth(str);
  if (w >= targetWidth) return str;
  return `${str}${' '.repeat(targetWidth - w)}`;
}

export function getBoxWidth(): number {
  const cols = process.stdout.columns || 80;
  return Math.max(58, Math.min(76, cols - 2));
}

export function clearScreen(stdout: NodeJS.WriteStream = process.stdout): void {
  if (stdout.isTTY) {
    stdout.write('\x1b[2J\x1b[H');
  }
}

export function showLoadingScreen(
  title: string,
  detail = '正在读取状态，请稍候...',
  stdout: NodeJS.WriteStream = process.stdout,
): void {
  clearScreen(stdout);
  stdout.write(`\n  ${ansi.boldCyan(title)}\n  ${ansi.cyan(`⏳ ${detail}`)}\n`);
}

export type TuiInputStream = NodeJS.ReadStream | (NodeJS.ReadableStream & {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  pause?: () => unknown;
  resume?: () => unknown;
});

interface SessionState {
  depth: number;
  wasRaw: boolean;
}

const sessionMap = new WeakMap<object, SessionState>();

function ensureRawInput(stdin: TuiInputStream): { release: () => void } {
  readline.emitKeypressEvents(stdin);
  const existing = sessionMap.get(stdin);
  if (existing && existing.depth > 0) {
    if (stdin.isTTY && !stdin.isRaw && typeof stdin.setRawMode === 'function') {
      stdin.setRawMode(true);
    }
    stdin.resume?.();
    return { release: () => undefined };
  }

  const wasRaw = Boolean(stdin.isRaw);
  if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
    stdin.setRawMode(true);
  }
  stdin.resume?.();

  return {
    release: () => {
      if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
        stdin.setRawMode(wasRaw);
      }
      stdin.pause?.();
    },
  };
}

/**
 * 在整个交互式面板生命周期内保持单一稳定的 raw + keypress 读取会话，
 * 避免在 Windows libuv TTY 下频繁 toggle setRawMode / stdin.pause() 导致二级菜单键盘失灵。
 */
export async function runWithTuiSession<T>(
  fn: () => Promise<T>,
  stdin: TuiInputStream = process.stdin,
): Promise<T> {
  readline.emitKeypressEvents(stdin);
  let state = sessionMap.get(stdin);
  if (!state) {
    state = { depth: 0, wasRaw: Boolean(stdin.isRaw) };
    sessionMap.set(stdin, state);
  }
  if (state.depth === 0) {
    state.wasRaw = Boolean(stdin.isRaw);
    if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
      stdin.setRawMode(true);
    }
    stdin.resume?.();
  }
  state.depth += 1;

  try {
    return await fn();
  } finally {
    state.depth -= 1;
    if (state.depth <= 0) {
      sessionMap.delete(stdin);
      if (stdin.isTTY && typeof stdin.setRawMode === 'function') {
        stdin.setRawMode(state.wasRaw);
      }
      stdin.pause?.();
    }
  }
}

export function renderBox(
  title: string,
  lines: string[],
  width: number = getBoxWidth(),
  borderColor: (s: string) => string = ansi.cyan,
): string {
  const innerWidth = width - 4;
  const titleText = title ? ` ${title} ` : '';
  const titleWidth = displayWidth(titleText);
  const topRightLen = Math.max(1, width - 3 - titleWidth);
  const top = `${borderColor('╭─')}${ansi.bold(titleText)}${borderColor(`${'─'.repeat(topRightLen)}╮`)}`;
  const bottom = borderColor(`╰${'─'.repeat(width - 2)}╯`);

  const body = lines.map((line) => {
    const clipped = displayWidth(line) > innerWidth ? truncateToWidth(line, innerWidth) : line;
    const padded = padRightWidth(clipped, innerWidth);
    return `${borderColor('│')} ${padded} ${borderColor('│')}`;
  });

  return [top, ...body, bottom].join('\n');
}

export interface TuiMenuItem {
  value: string;
  label: string;
  hint?: string;
  dotColor?: (s: string) => string;
}

export async function selectMenu(opts: {
  headerBox: string;
  title: string;
  items: TuiMenuItem[];
  initialValue?: string;
  footerHint?: string;
  notice?: string;
  stdin?: TuiInputStream;
  stdout?: NodeJS.WriteStream;
}): Promise<string | null> {
  const stdout = opts.stdout ?? process.stdout;
  const stdin: TuiInputStream = opts.stdin ?? process.stdin;
  const width = getBoxWidth();
  const innerWidth = width - 4;
  let index = Math.max(
    0,
    opts.initialValue ? opts.items.findIndex((i) => i.value === opts.initialValue) : 0,
  );
  if (index >= opts.items.length) index = 0;

  const draw = () => {
    clearScreen(stdout);
    const menuLines = opts.items.map((item, idx) => {
      const selected = idx === index;
      const num = idx < 9 ? `${idx + 1}. ` : '   ';
      const hintText = item.hint ? `  ${item.hint}` : '';
      const hintW = displayWidth(hintText);
      const prefixW = 6 + num.length; // "❯ ● " or "  ○ "
      const maxLabelW = Math.max(12, innerWidth - prefixW - hintW);
      const safeLabel = truncateToWidth(item.label, maxLabelW);
      const gap = Math.max(1, innerWidth - prefixW - displayWidth(safeLabel) - hintW);

      if (selected) {
        const plainRow = ` ❯ ● ${num}${safeLabel}${' '.repeat(gap)}${hintText} `;
        return ansi.inverse(padRightWidth(plainRow, innerWidth));
      }
      const dot = (item.dotColor ?? ansi.cyan)('○');
      const styledHint = hintText ? ansi.cyan(hintText) : '';
      return `   ${dot} ${num}${safeLabel}${' '.repeat(gap)}${styledHint}`;
    });

    const parts = [
      opts.headerBox,
      '',
      renderBox(opts.title, menuLines, width, ansi.blue),
    ];
    if (opts.notice) {
      parts.push('', `  ${opts.notice}`);
    }
    parts.push(
      '',
      `  ${opts.footerHint ?? '快捷键：↑/↓ 移动  ·  数字键 1-9 直达  ·  Enter 确认  ·  q / Esc 返回'}`,
    );
    stdout.write(`${parts.join('\n')}\n`);
  };

  draw();

  return new Promise<string | null>((resolve) => {
    const rawSession = ensureRawInput(stdin);

    const cleanup = () => {
      stdin.removeListener('keypress', onKey);
      rawSession.release();
    };

    const onKey = (str: string, key?: readline.Key) => {
      const keyName = key?.name;
      if ((key?.ctrl && keyName === 'c') || keyName === 'escape' || keyName === 'q') {
        cleanup();
        resolve(null);
        return;
      }
      if (keyName === 'up' || keyName === 'k') {
        index = (index - 1 + opts.items.length) % opts.items.length;
        draw();
        return;
      }
      if (keyName === 'down' || keyName === 'j') {
        index = (index + 1) % opts.items.length;
        draw();
        return;
      }
      if (keyName === 'return' || keyName === 'enter') {
        cleanup();
        resolve(opts.items[index]?.value ?? null);
        return;
      }
      if (str && /^[1-9]$/.test(str)) {
        const picked = Number(str) - 1;
        if (picked >= 0 && picked < opts.items.length) {
          cleanup();
          resolve(opts.items[picked]?.value ?? null);
        }
      }
    };

    stdin.on('keypress', onKey);
  });
}

export async function multiSelectMenu(opts: {
  headerBox: string;
  title: string;
  items: TuiMenuItem[];
  stdin?: TuiInputStream;
  stdout?: NodeJS.WriteStream;
}): Promise<string[] | null> {
  const stdout = opts.stdout ?? process.stdout;
  const stdin: TuiInputStream = opts.stdin ?? process.stdin;
  const width = getBoxWidth();
  const innerWidth = width - 4;
  let index = 0;
  const checked = new Set<string>();

  const draw = () => {
    clearScreen(stdout);
    const lines = opts.items.map((item, idx) => {
      const selected = idx === index;
      const isChecked = checked.has(item.value);
      const box = isChecked ? '[✓]' : '[ ]';
      const hintText = item.hint ? `  ${item.hint}` : '';
      const hintW = displayWidth(hintText);
      const prefixW = 8; // " ❯ [✓] "
      const maxLabelW = Math.max(12, innerWidth - prefixW - hintW);
      const safeLabel = truncateToWidth(item.label, maxLabelW);
      const gap = Math.max(1, innerWidth - prefixW - displayWidth(safeLabel) - hintW);

      if (selected) {
        const row = ` ❯ ${box} ${safeLabel}${' '.repeat(gap)}${hintText} `;
        return ansi.inverse(padRightWidth(row, innerWidth));
      }
      const styledBox = isChecked ? ansi.boldYellow('[✓]') : '[ ]';
      return `   ${styledBox} ${safeLabel}${' '.repeat(gap)}${hintText ? ansi.cyan(hintText) : ''}`;
    });

    const output = [
      opts.headerBox,
      '',
      renderBox(`${opts.title} (已选 ${checked.size} 项)`, lines, width, ansi.yellow),
      '',
      '  快捷键：↑/↓ 移动  ·  Space 勾选  ·  a 全选/取消  ·  Enter 执行  ·  Esc/q 取消',
    ].join('\n');
    stdout.write(`${output}\n`);
  };

  draw();

  return new Promise<string[] | null>((resolve) => {
    const rawSession = ensureRawInput(stdin);

    const cleanup = () => {
      stdin.removeListener('keypress', onKey);
      rawSession.release();
    };

    const onKey = (str: string, key?: readline.Key) => {
      const keyName = key?.name;
      if ((key?.ctrl && keyName === 'c') || keyName === 'escape' || keyName === 'q') {
        cleanup();
        resolve(null);
        return;
      }
      if (keyName === 'up' || keyName === 'k') {
        index = (index - 1 + opts.items.length) % opts.items.length;
        draw();
        return;
      }
      if (keyName === 'down' || keyName === 'j') {
        index = (index + 1) % opts.items.length;
        draw();
        return;
      }
      if (keyName === 'space' || str === ' ') {
        const cur = opts.items[index];
        if (cur) {
          if (checked.has(cur.value)) checked.delete(cur.value);
          else checked.add(cur.value);
          draw();
        }
        return;
      }
      if (keyName === 'a') {
        if (checked.size === opts.items.length) checked.clear();
        else opts.items.forEach((item) => checked.add(item.value));
        draw();
        return;
      }
      if (keyName === 'return' || keyName === 'enter') {
        cleanup();
        resolve(Array.from(checked));
      }
    };

    stdin.on('keypress', onKey);
  });
}

export async function waitAnyKey(
  hint = '按任意键返回菜单...',
  stdin: TuiInputStream = process.stdin,
  stdout: NodeJS.WriteStream = process.stdout,
): Promise<void> {
  if (!stdin.isTTY) return;
  stdout.write(`\n${ansi.boldCyan(`[ ${hint} ]`)}`);
  await new Promise<void>((resolve) => {
    const rawSession = ensureRawInput(stdin);
    const onKey = () => {
      stdin.removeListener('keypress', onKey);
      rawSession.release();
      stdout.write('\n');
      resolve();
    };
    stdin.on('keypress', onKey);
  });
}

function readRawLinePrompt(
  promptText: string,
  defaultValue: string,
  stdin: TuiInputStream,
  stdout: NodeJS.WriteStream | { write: (chunk: string) => unknown },
): Promise<string | null> {
  stdout.write(promptText);
  return new Promise<string | null>((resolve) => {
    const rawSession = ensureRawInput(stdin);
    let buffer = '';

    const cleanup = () => {
      stdin.removeListener('keypress', onKey);
      rawSession.release();
    };

    const eraseChars = (count: number) => {
      for (let i = 0; i < count; i += 1) {
        const chars = Array.from(buffer);
        const last = chars.pop();
        if (last === undefined) break;
        buffer = chars.join('');
        const cols = Math.max(1, displayWidth(last));
        stdout.write('\b \b'.repeat(cols));
      }
    };

    const onKey = (str: string, key?: readline.Key) => {
      const keyName = key?.name;
      if ((key?.ctrl && keyName === 'c') || keyName === 'escape') {
        cleanup();
        stdout.write('\n');
        resolve(null);
        return;
      }
      if (keyName === 'return' || keyName === 'enter') {
        cleanup();
        stdout.write('\n');
        const trimmed = buffer.trim();
        resolve(trimmed === '' ? defaultValue : trimmed);
        return;
      }
      if (keyName === 'backspace') {
        eraseChars(1);
        return;
      }
      if (key?.ctrl && keyName === 'u') {
        eraseChars(Array.from(buffer).length);
        return;
      }
      if (str && !key?.ctrl && !key?.meta && str !== '\r' && str !== '\n') {
        const printable = Array.from(str)
          .filter((ch) => {
            const code = ch.codePointAt(0) ?? 0;
            return code >= 0x20 && code !== 0x7f;
          })
          .join('');
        if (printable.length > 0) {
          buffer += printable;
          stdout.write(printable);
        }
      }
    };

    stdin.on('keypress', onKey);
  });
}

export async function askText(
  question: string,
  defaultValue = '',
  io?: { stdin?: TuiInputStream; stdout?: NodeJS.WriteStream | { write: (chunk: string) => unknown } },
): Promise<string | null> {
  const stdin = io?.stdin ?? process.stdin;
  const stdout = io?.stdout ?? process.stdout;
  const suffix = defaultValue ? ` [${defaultValue}]` : '';
  const promptText = `${ansi.boldCyan('?')} ${question}${suffix}: `;

  // In interactive TTY sessions, read via the shared raw-mode keypress stream rather than creating/closing
  // a new readline.Interface, which calls stdin.pause() + setRawMode(false) and stalls Windows TTY input.
  if (stdin.isTTY) {
    return readRawLinePrompt(promptText, defaultValue, stdin, stdout);
  }

  const rl = readline.createInterface({ input: stdin, output: stdout as NodeJS.WriteStream });
  return new Promise<string | null>((resolve) => {
    let settled = false;
    rl.once('SIGINT', () => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(null);
    });
    rl.question(promptText, (answer) => {
      if (settled) return;
      settled = true;
      rl.close();
      const trimmed = answer.trim();
      resolve(trimmed === '' ? defaultValue : trimmed);
    });
  });
}

export async function askConfirm(question: string, defaultYes = false): Promise<boolean> {
  const hint = defaultYes ? '[Y/n]' : '[y/N]';
  const res = await askText(`${question} ${hint}`, defaultYes ? 'y' : 'n');
  if (res === null) return false;
  return /^y(es)?$/i.test(res);
}
