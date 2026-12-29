import type { AgentStatus, ApprovalPrompt, StreamCardPayload } from '@pocket-agent/shared';

// Convert CSI horizontal cursor-forward spaces (e.g. \u001b[1C) so Ink/TUI phrases keep spaces
// eslint-disable-next-line no-control-regex
const CURSOR_RIGHT_REGEX = /\u001b\[(\d*)C/g;
// Convert CSI cursor positioning / next-line jumps to newlines so full-screen TUIs remain readable
// eslint-disable-next-line no-control-regex
const CURSOR_BREAK_REGEX = /\u001b\[(?:\d+(?:;\d+)?[Hf]|\d*E)/g;
// Detect full-screen TUI cursor-repositioning, partial line erase/move, or synchronized redraw frames
// eslint-disable-next-line no-control-regex
const TUI_REDRAW_REGEX = /\u001b\[(?:\d+;\d+[Hf]|\?2026[hl]|\?1049[hl]|\d*[ABCDGKJ])/;
const TUI_SPINNER_LINE_REGEX = /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⣿⣷⣯⣟⡿⢿⣻⣽⣾\s]*(?:Generating|Thinking|Working|Loading)\b/i;
// Folded history/thought/tool summary lines reprinted by AGY/Codex/Claude TUIs (never live approvals or fatal errors)
const TUI_FOLDED_HISTORY_LINE_REGEX =
  /^\s*(?:[○●▸▾•◦]\s*(?:Thought(?:\s+for\b)?|Ran\b|Explored\b|Read\b|Edited\b|Searched\b|Listed\b|Checked\b|Updated\b|Created\b|Deleted\b)|.*\(ctrl\+o to expand\)\s*$)/i;
// Strip CSI (including 24-bit RGB SGR like 38;2;r;g;bm), OSC, and 3-byte charset designations
// eslint-disable-next-line no-control-regex
const ANSI_REGEX = /\u001b\[[0-9;:?<>=()]*[A-Za-z@~]|\u009b[0-9;:?<>=]*[A-Za-z@~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Za-z0-9]/g;

export function stripAnsi(input: string): string {
  return input
    .replace(CURSOR_RIGHT_REGEX, (_, n: string) => ' '.repeat(Math.min(Number(n || 1), 4)))
    .replace(CURSOR_BREAK_REGEX, '\n')
    .replace(ANSI_REGEX, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
}

const APPROVAL_PATTERNS = [
  /\[Y\/n\]/i,
  /\[y\/N\]/i,
  /\(y\/n\)/i,
  /Allow command:\s*(.+)/i,
  /Do you want to proceed\?/i,
  /是否允许执行/,
  /需要人工确认/,
];

const INPUT_PATTERNS = [
  /等待.*输入/,
  /waiting for input/i,
  /Enter (?:command|input|reply|prompt)[:：]?\s*$/i,
  /^(?:>|❯|\$)\s*$/,
];

// eslint-disable-next-line no-control-regex
const OSC_ERROR_REGEX = /\u001b\]7501;state=error\b/i;

const ERROR_PATTERNS = [
  /\b(?:FATAL|UnhandledRejection|Uncaught Error)\b/i,
  /^Error:\s+/m,
  /\bERR!\b/,
  /\bCommand failed\b/i,
  /\bexit code [1-9]\d*\b/i,
  /"error"\s*:\s*\{/i,
  /\bupstream_status\s*:\s*HTTP\s*[45]\d{2}\b/i,
  /\bAPI\s+error\b/i,
  /\b\d{3}\s*P?rovider\s+returned\s+error/i,
  /There's an issue with the selected model/i,
];

function formatReadableErrorBody(
  linesForDetection: string[],
  joined: string,
  matchedPattern?: RegExp,
): string {
  const jsonMsgMatch = /"message"\s*:\s*"([^"]+)"/.exec(joined);
  if (jsonMsgMatch?.[1]) {
    return jsonMsgMatch[1].replace(/\\"/g, '"').trim();
  }
  if (matchedPattern) {
    const idx = linesForDetection.findIndex((line) => matchedPattern.test(line));
    if (idx !== -1) {
      return linesForDetection.slice(idx, idx + 3).join('\n').trim();
    }
  }
  return linesForDetection.slice(-3).join('\n') || joined.trim();
}

export interface ParsedChunkResult {
  cleanLines: string[];
  detectedStatus?: AgentStatus;
  approval?: Omit<ApprovalPrompt, 'seq'>;
  approvalType?: 'claude_trust';
  hasOscError?: boolean;
  card?: StreamCardPayload;
}

export class StateParser {
  private partialLine = '';
  private partialReported = false;
  private recentLines: string[] = [];

  reset(): void {
    this.partialLine = '';
    this.partialReported = false;
    this.recentLines = [];
  }

  feed(rawChunk: string, agentName: string): ParsedChunkResult {
    const isTuiRedraw = TUI_REDRAW_REGEX.test(rawChunk);
    const stripped = stripAnsi(rawChunk);
    const hadPartialReported = this.partialReported;
    const combined = this.partialLine + stripped;
    const parts = combined.split('\n');
    this.partialLine = parts.pop() ?? '';

    const completedNewLine = parts.length > 0;
    if (completedNewLine) {
      this.partialReported = false;
    }

    const cleanLines = parts.map((line) => line.trimEnd()).filter((line) => line.trim().length > 0);
    // If previous partialLine already triggered a state/card, skip re-evaluating its completed line on echo
    const linesForDetection =
      completedNewLine && hadPartialReported ? cleanLines.slice(1) : [...cleanLines];
    if (this.partialLine.trim().length > 0 && !( !completedNewLine && hadPartialReported )) {
      linesForDetection.push(this.partialLine.trimEnd());
    }

    for (const line of cleanLines) {
      this.recentLines.push(line);
      if (this.recentLines.length > 20) {
        this.recentLines.shift();
      }
    }

    const joined = linesForDetection.join('\n');
    if (!joined.trim()) {
      return { cleanLines };
    }

    // Filter out folded TUI thought/tool history lines before approval/error pattern detection
    const activeLines = linesForDetection.filter(
      (line) => !TUI_FOLDED_HISTORY_LINE_REGEX.test(line),
    );
    const activeJoined = activeLines.join('\n');
    const approvalTailLines = activeLines.slice(-6);
    const approvalTailJoined = approvalTailLines.join('\n');

    // 0. Check Claude Code workspace safety trust menu (default selection is "No, exit", so raw Enter exits!)
    if (/Yes,?\s*I\s*trust\s*this\s*folder/i.test(joined)) {
      if (!completedNewLine) {
        this.partialReported = true;
      }
      const promptText =
        'Claude Code 安全检查：是否信任当前工作区目录并允许其读写与执行文件？（直接回车默认会选中 No, exit 退出，请确认）';
      return {
        cleanLines,
        detectedStatus: 'waiting_approval',
        approvalType: 'claude_trust',
        approval: {
          promptText,
          commandPreview: 'Yes, I trust this folder',
        },
        card: {
          kind: 'approval',
          title: '需要确认工作区信任 · Claude Code',
          body: promptText,
          commandPreview: 'Yes, I trust this folder',
        },
      };
    }

    // 1. Check approval prompts first (highest priority, scoped to recent active non-folded lines)
    for (const pattern of APPROVAL_PATTERNS) {
      const match = pattern.exec(approvalTailJoined);
      if (match) {
        if (!completedNewLine) {
          this.partialReported = true;
        }
        const cmdMatch = /Allow command:\s*(.+)/i.exec(approvalTailJoined);
        const commandPreview =
          cmdMatch?.[1]?.trim() ||
          approvalTailLines
            .find((l) => l.includes('rm ') || l.includes('pnpm ') || l.includes('npm '))
            ?.trim() ||
          approvalTailLines[approvalTailLines.length - 1]?.trim() ||
          '确认执行待审批操作';
        const promptText = approvalTailJoined.trim();
        return {
          cleanLines,
          detectedStatus: 'waiting_approval',
          approval: {
            promptText,
            commandPreview,
          },
          card: {
            kind: 'approval',
            title: '需要人工确认 · [Y/n]',
            body: promptText,
            commandPreview,
          },
        };
      }
    }

    // 2. Check error markers (including OSC error state & Codex/Claude API/proxy JSON errors)
    const hasOscError = OSC_ERROR_REGEX.test(rawChunk);
    const matchedPattern = ERROR_PATTERNS.find((pattern) => pattern.test(activeJoined));
    if (hasOscError || matchedPattern) {
      if (!completedNewLine) {
        this.partialReported = true;
      }
      const errorLines = activeLines.length > 0 ? activeLines : linesForDetection;
      const errorText = activeJoined || joined;
      return {
        cleanLines,
        detectedStatus: 'error',
        hasOscError,
        card: {
          kind: 'error',
          title: `${agentName} · 执行异常`,
          body: formatReadableErrorBody(errorLines, errorText, matchedPattern),
        },
      };
    }

    // 3. Check waiting_input markers
    const lastLine = linesForDetection[linesForDetection.length - 1] ?? '';
    for (const pattern of INPUT_PATTERNS) {
      if (pattern.test(lastLine)) {
        if (!completedNewLine) {
          this.partialReported = true;
        }
        return {
          cleanLines,
          detectedStatus: 'waiting_input',
          card:
            cleanLines.length > 0
              ? {
                  kind: 'summary',
                  title: `${agentName} · 执行摘要`,
                  body: cleanLines[cleanLines.length - 1] ?? '',
                  steps: cleanLines.slice(-4),
                }
              : undefined,
        };
      }
    }

    // 4. Default running state with summary card when complete lines arrived (skip noisy TUI cursor redraws & spinner frames)
    const hasSpinnerNoise = cleanLines.some((line) => TUI_SPINNER_LINE_REGEX.test(line));
    return {
      cleanLines,
      detectedStatus: 'running',
      card:
        !isTuiRedraw && !hasSpinnerNoise && cleanLines.length > 0
          ? {
              kind: 'summary',
              title: `${agentName} · 输出更新`,
              body: cleanLines[cleanLines.length - 1] ?? '',
              steps: cleanLines.slice(-5),
            }
          : undefined,
    };
  }
}
