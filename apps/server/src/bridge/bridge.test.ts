import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentState } from '@pocket-agent/shared';
import { AgentManager } from './agent-manager.js';
import { LogBuffer } from './log-buffer.js';
import type { IAgentAdapter } from './pty-adapter.js';
import { SessionWatcher } from './session-watcher.js';
import { StateParser, stripAnsi } from './state-parser.js';

const dummyAgent: AgentState = {
  id: 'codex',
  name: 'Codex CLI',
  adapterType: 'pty',
  cwd: '/tmp',
  status: 'running',
  lastSeq: 0,
  updatedAt: 0,
};

describe('Bridge LogBuffer & StateParser', () => {
  it('LogBuffer assigns monotonic seq, caps ring size, and handles incremental pull', () => {
    const buffer = new LogBuffer(5);
    for (let i = 1; i <= 7; i++) {
      buffer.append('codex', 'output', { chunk: `line-${i}\n` });
    }

    expect(buffer.getLatestSeq('codex')).toBe(7);

    // Pull within window (lastSeq = 4 -> entries 5,6,7)
    const delta = buffer.pull('codex', 4, dummyAgent);
    expect(delta.truncated).toBe(false);
    expect(delta.entries.map((e) => e.seq)).toEqual([5, 6, 7]);
    expect(delta.fromSeq).toBe(5);
    expect(delta.toSeq).toBe(7);

    // Pull outside window (lastSeq = 1, earliest is 3 -> truncated)
    const stale = buffer.pull('codex', 1, dummyAgent);
    expect(stale.truncated).toBe(true);
    expect(stale.entries.map((e) => e.seq)).toEqual([3, 4, 5, 6, 7]);
    expect(stale.rawTail).toContain('line-7');

    // Pull when already up to date
    const upToDate = buffer.pull('codex', 7, dummyAgent);
    expect(upToDate.entries).toHaveLength(0);
  });

  it('StateParser strips ANSI and detects approval, error, and input states', () => {
    const parser = new StateParser();
    expect(stripAnsi('\x1b[36m[codex]\x1b[0m hello\r\n')).toBe('[codex] hello\n');
    expect(stripAnsi('\x1b[38;2;26;36;49mcolored\x1b[0m\r\n')).toBe('colored\n');
    expect(stripAnsi('\x1b[2;1H\x1b(BUpdate available!\x1b[6;1H1. Skip')).toBe(
      '\nUpdate available!\n1. Skip',
    );
    const tuiRedraw = parser.feed('\x1b[28;3H怎\x1b[28;5H么', 'Codex CLI');
    expect(tuiRedraw.card).toBeUndefined();

    const approval = parser.feed(
      '\x1b[33m? Allow command: rm -rf apps/server/src/legacy-auth && pnpm test [Y/n]\x1b[0m\r\n',
      'Codex CLI',
    );
    expect(approval.detectedStatus).toBe('waiting_approval');
    expect(approval.approval?.commandPreview).toContain('rm -rf apps/server/src/legacy-auth');
    expect(approval.card?.kind).toBe('approval');

    const errRes = parser.feed('\x1b[31mError: Build failed with exit code 1\x1b[0m\r\n', 'Codex CLI');
    expect(errRes.detectedStatus).toBe('error');
    expect(errRes.card?.kind).toBe('error');

    const inputRes = parser.feed('Waiting for input >\r\n', 'Codex CLI');
    expect(inputRes.detectedStatus).toBe('waiting_input');
  });

  it('StateParser does not re-trigger approval when PTY echoes newline after inline prompt', () => {
    const parser = new StateParser();
    const first = parser.feed('? Allow command: pnpm test [Y/n] ', 'Codex CLI');
    expect(first.detectedStatus).toBe('waiting_approval');
    expect(first.card?.kind).toBe('approval');

    const echo = parser.feed('y\r\n', 'Codex CLI');
    expect(echo.detectedStatus).toBeUndefined();
    expect(echo.card).toBeUndefined();

    const next = parser.feed('PASS all tests\r\n', 'Codex CLI');
    expect(next.detectedStatus).toBe('running');
  });

  it('AgentManager rejects input on stopped agent without emitting phantom cards and supports restart', () => {
    let gen = 0;
    const oldExits: Array<() => void> = [];
    const manager = new AgentManager(
      [
        {
          id: 'mock',
          name: 'Mock Agent',
          command: 'mock',
          args: [],
          cwd: '/tmp',
          adapterType: 'pty',
        },
      ],
      {
        adapterFactory: (_cfg, cb): IAgentAdapter => {
          let running = false;
          let pid = 0;
          let myGen = 0;
          return {
            id: 'mock',
            start() {
              running = true;
              myGen = ++gen;
              pid = 1000 + myGen;
            },
            stop(opts) {
              const capturedGen = myGen;
              running = false;
              if (opts?.silent) {
                oldExits.push(() => {
                  if (capturedGen === myGen) cb.onExit(0);
                });
                return;
              }
              cb.onExit(0);
            },
            sendInput() {
              if (!running) throw new Error('not running');
            },
            sendRaw() {},
            sendSignal() {},
            resize() {},
            getPid() {
              return running ? pid : undefined;
            },
          };
        },
      },
    );

    expect(() => manager.sendInput('mock', 'hello')).toThrow(/not running/);
    expect(manager.pullSync('mock', 0).entries).toHaveLength(0);

    const started = manager.control('mock', 'start');
    expect(started.status).toBe('running');
    expect(started.pid).toBe(1001);

    const restarted = manager.control('mock', 'restart');
    expect(restarted.status).toBe('running');
    expect(restarted.pid).toBe(1002);

    // Late exit from old process must not clobber the restarted session
    oldExits.forEach((fn) => fn());
    expect(manager.getAgent('mock')?.status).toBe('running');
  });

  it('suppresses noisy PTY summary cards for transcript providers while keeping approvals, errors, and restart reset', () => {
    const parser = new StateParser();
    expect(parser.feed('⣿ Generating...\r\n', 'AGY CLI').card).toBeUndefined();
    expect(parser.feed('\x1b[2Kpartial redraw\r\n', 'AGY CLI').card).toBeUndefined();

    let emitData: ((chunk: string) => void) | null = null;
    const manager = new AgentManager(
      [
        {
          id: 'agy',
          name: 'AGY CLI',
          command: 'agy',
          args: [],
          cwd: '/tmp',
          adapterType: 'pty',
        },
      ],
      {
        adapterFactory: (_cfg, cb): IAgentAdapter => {
          let running = false;
          emitData = cb.onData;
          return {
            id: 'agy',
            start() {
              running = true;
            },
            stop() {
              running = false;
            },
            sendInput() {},
            sendRaw() {},
            sendSignal() {},
            resize() {},
            getPid() {
              return running ? 2001 : undefined;
            },
          };
        },
      },
    );

    manager.control('agy', 'start');
    emitData?.('普通 PTY 终端输出刷新行\r\n');
    const afterSummaryNoise = manager.pullSync('agy', 0).entries.filter((e) => e.type === 'card');
    expect(afterSummaryNoise).toHaveLength(0);

    emitData?.('? Allow command: pnpm test [Y/n]\r\n');
    const afterApproval = manager.pullSync('agy', 0).entries.filter((e) => e.type === 'card');
    expect(afterApproval).toHaveLength(1);
    expect((afterApproval[0]?.payload as { kind?: string }).kind).toBe('approval');

    // Restart must clear prior console entries for a fresh session
    manager.control('agy', 'restart');
    const afterRestart = manager.pullSync('agy', 0).entries.filter((e) => e.type === 'card');
    expect(afterRestart).toHaveLength(0);
    manager.disposeAll();
  });

  it('passes native initialPrompt args on fresh start and buffers early manual input until PTY is ready', async () => {
    const startCalls: Array<{ args?: string[]; cwd?: string }> = [];
    const sentInputs: string[] = [];
    let emitData: ((chunk: string) => void) | null = null;

    const manager = new AgentManager(
      [
        {
          id: 'agy',
          name: 'AGY CLI',
          command: 'agy',
          args: [],
          cwd: '/tmp',
          adapterType: 'pty',
        },
      ],
      {
        startupSettleMs: 30,
        startupFallbackMs: 200,
        adapterFactory: (_cfg, cb): IAgentAdapter => {
          let running = false;
          emitData = cb.onData;
          return {
            id: 'agy',
            start(override) {
              running = true;
              startCalls.push(override ?? {});
            },
            stop() {
              running = false;
            },
            sendInput(text) {
              if (!running) throw new Error('not running');
              sentInputs.push(text);
            },
            sendRaw() {},
            sendSignal() {},
            resize() {},
            getPid() {
              return running ? 3001 : undefined;
            },
          };
        },
      },
    );

    // 1. Fresh start with initialPrompt uses native CLI flag (--prompt-interactive) instead of blind PTY write
    manager.control('agy', 'start', { initialPrompt: '你好' });
    expect(startCalls[0]?.args).toEqual(['--prompt-interactive', '你好']);
    expect(sentInputs).toEqual([]);

    // 2. Restart without initialPrompt, then user immediately sends message while TUI is still booting
    manager.control('agy', 'restart');
    expect(startCalls[1]?.args).toBeUndefined();

    manager.sendInput('agy', '秒发第一条');
    // Buffered until PTY outputs and settles (not lost!)
    expect(sentInputs).toEqual([]);

    // Booting TUI splash arrives, then prompt '>' signals ready immediately
    emitData?.('Loading AGY CLI...\r\n');
    expect(sentInputs).toEqual([]);
    emitData?.('>\r\n');
    expect(sentInputs).toEqual(['秒发第一条']);

    // Subsequent inputs after ready go through immediately
    manager.sendInput('agy', '第二条');
    expect(sentInputs).toEqual(['秒发第一条', '第二条']);
    manager.disposeAll();
  });

  it('emits system card without hanging generating state on local slash /rename and syncs sessionTitle', async () => {
    const manager = new AgentManager(
      [
        {
          id: 'agy',
          name: 'AGY CLI',
          command: 'agy',
          args: [],
          cwd: '/tmp/demo-project',
          adapterType: 'pty',
        },
      ],
      {
        sessionWatcher: new SessionWatcher({
          codexDir: '/nonexistent-pa-test-dir/codex',
          claudeDir: '/nonexistent-pa-test-dir/claude',
          agyDir: '/nonexistent-pa-test-dir/agy',
          agyHomeDir: '/nonexistent-pa-test-dir/agy-home',
          opencodeDir: '/nonexistent-pa-test-dir/opencode',
          opencodeHomeDir: '/nonexistent-pa-test-dir/opencode-home',
          piDir: '/nonexistent-pa-test-dir/pi',
        }),
        adapterFactory: (): IAgentAdapter => {
          let running = false;
          return {
            id: 'agy',
            start() {
              running = true;
            },
            stop() {
              running = false;
            },
            sendInput() {},
            sendRaw() {},
            sendSignal() {},
            resize() {},
            getPid() {
              return running ? 4001 : undefined;
            },
          };
        },
      },
    );

    manager.control('agy', 'start');
    manager.sendInput('agy', '/rename 权限系统排查');

    const snapshot = manager.getSnapshot();
    expect(snapshot[0]?.sessionTitle).toBe('权限系统排查');

    const replay = manager.pullSync('agy', 0).entries;
    const renameCards = replay.filter((e) => e.type === 'card');
    expect(renameCards.length).toBe(1);
    expect((renameCards[0]?.payload as { kind?: string }).kind).toBe('system');

    // External title sync overrides when sessionId matches
    await manager.resumeExternalSession('agy', 'sess-123');
    expect(manager.getSnapshot()[0]?.sessionId).toBe('sess-123');
    const changed = manager.syncManagedSessionTitles([
      {
        provider: 'agy',
        sessionId: 'sess-123',
        title: '数据库同步的新标题',
        cwd: '/tmp/demo-project',
        filePath: '/tmp/fake.jsonl',
        updatedAt: Date.now(),
        lastSnippet: 'hello',
      },
    ]);
    expect(changed).toBe(true);
    expect(manager.getSnapshot()[0]?.sessionTitle).toBe('数据库同步的新标题');
    manager.disposeAll();
  });

  it('guards uninstalled CLI commands without entering error state and auto-recovers once installed', () => {
    let installed = false;
    let spawnCount = 0;
    const manager = new AgentManager(
      [
        {
          id: 'codex',
          name: 'Codex CLI',
          command: 'codex',
          args: [],
          cwd: '/tmp/demo-project',
          adapterType: 'pty',
        },
      ],
      {
        sessionWatcher: new SessionWatcher({
          codexDir: '/nonexistent-pa-test-dir/codex',
          claudeDir: '/nonexistent-pa-test-dir/claude',
          agyDir: '/nonexistent-pa-test-dir/agy',
          agyHomeDir: '/nonexistent-pa-test-dir/agy-home',
          opencodeDir: '/nonexistent-pa-test-dir/opencode',
          opencodeHomeDir: '/nonexistent-pa-test-dir/opencode-home',
          piDir: '/nonexistent-pa-test-dir/pi',
        }),
        spawnStrategy: {
          platform: 'posix',
          resolveSpawn: (input) => ({ file: input.command, args: input.args, env: {} }),
          isCommandInstalled: () => installed,
          terminate: () => undefined,
        },
        adapterFactory: (): IAgentAdapter => {
          let running = false;
          return {
            id: 'codex',
            start() {
              running = true;
              spawnCount += 1;
            },
            stop() {
              running = false;
            },
            sendInput() {},
            sendRaw() {},
            sendSignal() {},
            resize() {},
            getPid() {
              return running ? 5001 : undefined;
            },
          };
        },
      },
    );

    expect(manager.getSnapshot()[0]?.installed).toBe(false);
    expect(manager.getSnapshot()[0]?.command).toBe('codex');

    // Attempt to start while uninstalled must be safely guarded (no spawn, no error status)
    const blocked = manager.control('codex', 'start');
    expect(spawnCount).toBe(0);
    expect(blocked.status).toBe('stopped');
    expect(blocked.installed).toBe(false);

    // Once user installs CLI on host, refreshInstalledStatus flips installed -> true automatically
    installed = true;
    expect(manager.refreshInstalledStatus(true)).toBe(true);
    expect(manager.getSnapshot()[0]?.installed).toBe(true);

    const started = manager.control('codex', 'start');
    expect(spawnCount).toBe(1);
    expect(started.status).toBe('running');
    manager.disposeAll();
  });

  it('supports concurrent multi-managed sessions for same provider with prompt-matched claim, rollback, blank xterm, and max cap', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-multi-managed-'));
    const agyBrainDir = path.join(tmpRoot, 'brain');
    await fs.mkdir(agyBrainDir, { recursive: true });

    const exitTriggers = new Map<string, (code: number | null) => void>();
    const emittedEvents: Array<{ event: string; payload: unknown }> = [];
    let nextPid = 6000;

    try {
      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: agyBrainDir,
        agyHomeDir: tmpRoot,
        opencodeDir: path.join(tmpRoot, 'opencode'),
        opencodeHomeDir: tmpRoot,
        piDir: path.join(tmpRoot, 'pi'),
      });

      const manager = new AgentManager(
        [
          {
            id: 'agy',
            name: 'AGY CLI',
            command: 'agy',
            args: [],
            cwd: tmpRoot,
            adapterType: 'pty',
          },
        ],
        {
          sessionWatcher: watcher,
          maxManagedSessions: 3,
          adapterFactory: (cfg, cb): IAgentAdapter => {
            let running = false;
            const pid = ++nextPid;
            exitTriggers.set(cfg.id, cb.onExit);
            return {
              id: cfg.id,
              start() {
                running = true;
              },
              stop() {
                running = false;
              },
              sendInput() {},
              sendRaw() {},
              sendSignal() {},
              resize() {},
              getPid() {
                return running ? pid : undefined;
              },
            };
          },
        },
      );

      // Capture emitted socket events
      manager.attachServer({
        emit: (event: string, payload: unknown) => {
          emittedEvents.push({ event, payload });
        },
      } as never);

      // 1. Concurrent bootstrap of 2 AGY sessions in the exact same directory
      const boot1 = manager.bootstrapSession({
        clientRequestId: 'req-1',
        toolId: 'agy',
        cwd: tmpRoot,
        mode: 'prompt',
        initialPrompt: '排查登录权限漏洞',
      });
      const boot2 = manager.bootstrapSession({
        clientRequestId: 'req-2',
        toolId: 'agy',
        cwd: tmpRoot,
        mode: 'prompt',
        initialPrompt: '优化首页卡片布局',
      });
      expect(boot1.ok).toBe(true);
      expect(boot2.ok).toBe(true);
      expect(boot1.instanceId).not.toBe(boot2.instanceId);

      // While pending, NEITHER appears in active snapshot or managedCount
      expect(manager.getToolsSnapshot()[0]?.managedCount).toBe(0);
      expect(manager.getSnapshot().filter((a) => a.phase === 'active')).toHaveLength(0);

      // Write two separate AGY transcript files matching each session's distinct first prompt + assistant reply
      const file1Dir = path.join(agyBrainDir, 'sess-login-111', '.system_generated', 'logs');
      const file2Dir = path.join(agyBrainDir, 'sess-layout-222', '.system_generated', 'logs');
      await fs.mkdir(file1Dir, { recursive: true });
      await fs.mkdir(file2Dir, { recursive: true });
      await fs.writeFile(
        path.join(file1Dir, 'transcript_full.jsonl'),
        [
          JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>排查登录权限漏洞</USER_REQUEST>' }),
          JSON.stringify({ type: 'PLANNER_RESPONSE', content: '已定位权限拦截问题。' }),
        ].join('\n') + '\n',
      );
      await fs.writeFile(
        path.join(file2Dir, 'transcript_full.jsonl'),
        [
          JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>优化首页卡片布局</USER_REQUEST>' }),
          JSON.stringify({ type: 'PLANNER_RESPONSE', content: '已完成响应式布局调整。' }),
        ].join('\n') + '\n',
      );

      // Wait for tailer poll cycle to claim & commit both without cross-talk
      await new Promise((r) => setTimeout(r, 1100));

      const activeList = manager.getSnapshot().filter((a) => a.phase === 'active');
      expect(activeList).toHaveLength(2);
      expect(manager.getToolsSnapshot()[0]?.managedCount).toBe(2);
      expect(manager.getAgent(boot1.instanceId!)?.sessionId).toBe('sess-login-111');
      expect(manager.getAgent(boot2.instanceId!)?.sessionId).toBe('sess-layout-222');

      // 2. Idempotent resume of an already-managed session reuses existing instanceId
      const reused = await manager.resumeExternalSessionWithResult('agy', 'sess-login-111');
      expect(reused.ack.ok).toBe(true);
      expect(reused.ack.reused).toBe(true);
      expect(reused.ack.instanceId).toBe(boot1.instanceId);

      // 3. Blank Pending xterm creates NO fake sessionId and stays out of active snapshot
      const blank = manager.bootstrapSession({
        clientRequestId: 'req-blank',
        toolId: 'agy',
        cwd: tmpRoot,
        mode: 'blank_terminal',
      });
      expect(blank.ok).toBe(true);
      expect(manager.getAgent(blank.instanceId!)?.sessionId).toBeUndefined();
      expect(manager.getToolsSnapshot()[0]?.managedCount).toBe(2);

      // 4. Concurrency cap (3 = 2 active + 1 pending) blocks 4th session cleanly
      const capped = manager.bootstrapSession({
        clientRequestId: 'req-cap',
        toolId: 'agy',
        cwd: tmpRoot,
        mode: 'prompt',
        initialPrompt: '超上限测试',
      });
      expect(capped.ok).toBe(false);
      expect(capped.code).toBe('MAX_SESSIONS_REACHED');

      // Cancel blank pending frees slot cleanly
      expect(manager.cancelPendingSession({ instanceId: blank.instanceId })).toBe(true);

      // 5. Pending rollback when PTY exits before generating session/response
      const bootFail = manager.bootstrapSession({
        clientRequestId: 'req-fail',
        toolId: 'agy',
        cwd: tmpRoot,
        mode: 'prompt',
        initialPrompt: '必败首轮测试',
      });
      expect(bootFail.ok).toBe(true);
      exitTriggers.get(bootFail.instanceId!)?.(1);
      expect(
        emittedEvents.some(
          (e) =>
            e.event === 'session:bootstrap_failed' &&
            (e.payload as { clientRequestId?: string }).clientRequestId === 'req-fail',
        ),
      ).toBe(true);
      // Active count unaffected (still 2)
      expect(manager.getToolsSnapshot()[0]?.managedCount).toBe(2);

      // 6. Stopping instance #1 leaves instance #2 running undisturbed
      manager.control(boot1.instanceId!, 'stop');
      expect(manager.getToolsSnapshot()[0]?.managedCount).toBe(1);
      expect(manager.getAgent(boot2.instanceId!)?.status).toBe('running');

      manager.disposeAll();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it(
    'guards Claude workspace trust prompt (Down+Enter) and retains exited resumed instances without dropping selection',
    async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pagt-claude-trust-'));
    try {
      const parser = new StateParser();
      const trustRes = parser.feed(
        'Quick safety check\r\n❯No,exit\r\nYes,Itrustthisfolder\r\nentertoconfirm',
        'Claude Code',
      );
      expect(trustRes.detectedStatus).toBe('waiting_approval');
      expect(trustRes.approvalType).toBe('claude_trust');

      const dataTriggers = new Map<string, (chunk: string) => void>();
      const exitTriggers = new Map<string, (code: number | null) => void>();
      const rawWrites: string[] = [];
      const textWrites: string[] = [];
      const startArgsList: Array<string[] | undefined> = [];

      const manager = new AgentManager(
        [
          {
            id: 'codex',
            name: 'Codex CLI',
            command: 'codex',
            args: [],
            cwd: tmpRoot,
            adapterType: 'pty',
          },
          {
            id: 'claude',
            name: 'Claude Code',
            command: 'claude',
            args: [],
            cwd: tmpRoot,
            adapterType: 'pty',
          },
        ],
        {
          startupSettleMs: 30,
          startupFallbackMs: 80,
          adapterFactory: (cfg, cb) => {
            dataTriggers.set(cfg.id, cb.onData);
            exitTriggers.set(cfg.id, cb.onExit);
            let running = false;
            return {
              id: cfg.id,
              start(override) {
                running = true;
                startArgsList.push(override?.args);
              },
              stop() {
                running = false;
              },
              sendInput(t) {
                textWrites.push(t);
              },
              sendRaw(d) {
                rawWrites.push(d);
              },
              sendSignal() {},
              resize() {},
              getPid() {
                return running ? 56789 : undefined;
              },
            };
          },
        },
      );

      const resumed = await manager.resumeExternalSessionWithResult('claude', 'sess-trust-1');
      expect(resumed.ack.ok).toBe(true);
      const instId = resumed.ack.instanceId!;

      // Claude renders safety check with No, exit highlighted
      dataTriggers.get(instId)?.(
        'Accessing workspace:\r\n❯No,exit\r\nYes,Itrustthisfolder\r\n',
      );
      expect(manager.getAgent(instId)?.status).toBe('waiting_approval');

      // Wait past startupFallbackMs; queued/normal text must NOT leak raw \r onto No, exit
      await new Promise((r) => setTimeout(r, 120));
      manager.sendInput(instId, '你好 Claude');
      expect(textWrites).toEqual([]);

      // Approving sends Down arrow + Enter instead of 'y\r', and queued prompt flushes once ready
      manager.sendInput(instId, 'y');
      await new Promise((r) => setTimeout(r, 120));
      expect(rawWrites).toEqual(['\u001b[B', '\r']);
      dataTriggers.get(instId)?.('❯ ');
      await new Promise((r) => setTimeout(r, 60));
      expect(textWrites).toContain('你好 Claude');

      // When resumed instance exits unexpectedly, it stays in snapshot with error/stopped status instead of disappearing
      exitTriggers.get(instId)?.(1);
      const afterExit = manager.getSnapshot().find((a) => a.id === instId);
      expect(afterExit).toBeDefined();
      expect(afterExit?.status).toBe('error');
      expect(manager.getToolsSnapshot().find((t) => t.id === 'claude')?.managedCount).toBe(0);

      // Restarting resumes the same sessionId instead of blank start
      manager.control(instId, 'restart');
      expect(startArgsList[startArgsList.length - 1]).toEqual(['--resume', 'sess-trust-1']);

      manager.disposeAll();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  },
    10_000,
  );

  it('surfaces Codex proxy/JSON errors immediately on pending bootstrap and promotes pending on Claude approval', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pagt-pending-diag-'));
    try {
      const parser = new StateParser();
      const errParsed = parser.feed(
        '\u001b]7501;state=error:app=codex\u001b\\\n■ {"error":{"message":"CC Switch upstream HTTP 400","type":"unsupported_feature"}}',
        'Codex CLI',
      );
      expect(errParsed.detectedStatus).toBe('error');
      expect(errParsed.card?.body).toContain('CC Switch upstream HTTP 400');

      const dataTriggers = new Map<string, (chunk: string) => void>();
      const emittedEvents: Array<{ event: string; payload: unknown }> = [];
      const mockIo = {
        emit: (event: string, payload: unknown) => {
          emittedEvents.push({ event, payload });
        },
      };

      const manager = new AgentManager(
        [
          {
            id: 'codex',
            name: 'Codex CLI',
            command: 'codex',
            args: [],
            cwd: tmpRoot,
            adapterType: 'pty',
          },
          {
            id: 'claude',
            name: 'Claude Code',
            command: 'claude',
            args: [],
            cwd: tmpRoot,
            adapterType: 'pty',
          },
        ],
        {
          pendingTimeoutMs: 60_000,
          adapterFactory: (cfg, cb) => {
            dataTriggers.set(cfg.id, cb.onData);
            let running = false;
            return {
              id: cfg.id,
              start() {
                running = true;
              },
              stop() {
                running = false;
              },
              sendInput() {},
              sendRaw() {},
              sendSignal() {},
              resize() {},
              getPid() {
                return running ? 11111 : undefined;
              },
            };
          },
        },
      );
      manager.attachServer(mockIo as unknown as Parameters<AgentManager['attachServer']>[0]);

      // 1. Codex pending session hitting API JSON error fails fast instead of hanging 60s
      const bootCodex = manager.bootstrapSession({
        clientRequestId: 'req-codex-err',
        toolId: 'codex',
        cwd: tmpRoot,
        mode: 'prompt',
        initialPrompt: '你好',
      });
      expect(bootCodex.ok).toBe(true);
      dataTriggers.get(bootCodex.instanceId!)?.(
        '\u001b]7501;state=error:app=codex\u001b\\\n■ {"error":{"message":"CC Switch upstream HTTP 400"}}',
      );
      expect(
        emittedEvents.some(
          (e) =>
            e.event === 'session:bootstrap_failed' &&
            String((e.payload as { message?: string }).message).includes('CC Switch upstream HTTP 400'),
        ),
      ).toBe(true);

      // 2. Claude pending session hitting workspace trust prompt promotes immediately so user sees approval card
      const bootClaude = manager.bootstrapSession({
        clientRequestId: 'req-claude-trust',
        toolId: 'claude',
        cwd: tmpRoot,
        mode: 'prompt',
        initialPrompt: '你好',
      });
      expect(bootClaude.ok).toBe(true);
      dataTriggers.get(bootClaude.instanceId!)?.(
        'Accessing workspace:\r\n❯No,exit\r\nYes,Itrustthisfolder\r\n',
      );
      expect(
        emittedEvents.some(
          (e) =>
            e.event === 'session:bootstrap_committed' &&
            (e.payload as { instanceId?: string }).instanceId === bootClaude.instanceId,
        ),
      ).toBe(true);
      expect(manager.getAgent(bootClaude.instanceId!)?.status).toBe('waiting_approval');

      // 3. StateParser extracts matching error line rather than trailing chat scrollback
      const multiLineRes = new StateParser().feed(
        "There's an issue with the selected model (bad-model).\nThought for 4s\n你好，连接正常\n",
        'Claude Code',
      );
      expect(multiLineRes.card?.kind).toBe('error');
      expect(multiLineRes.card?.body).toContain("There's an issue with the selected model");
      expect(multiLineRes.card?.body).not.toBe('你好，连接正常');

      manager.disposeAll();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('suppresses false folded-TUI/resume-scrollback error & approval cards and hot-switches /resume without mtime write', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pagt-resume-guard-'));
    try {
      // 1. StateParser ignores folded TUI history summaries containing "exit code 139"
      const parser = new StateParser();
      const foldedErr = parser.feed(
        '○ Thought for 1m 13s (Task logs expose exit code 139, confirming a segmentation fault)\r\n● Ran 4 commands (ctrl+o to expand)\r\n',
        'AGY CLI',
      );
      expect(foldedErr.detectedStatus).toBe('running');
      expect(foldedErr.card?.kind).not.toBe('error');

      // 2. Prepare two historical Codex session files with OLD mtimes (neither will be modified on /resume)
      const codexDir = path.join(tmpRoot, 'codex-sessions');
      await fs.mkdir(codexDir, { recursive: true });
      const sessAId = '11111111-2222-3333-4444-555555555555';
      const sessBId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
      const fileA = path.join(codexDir, `rollout-2026-01-01-${sessAId}.jsonl`);
      const fileB = path.join(codexDir, `rollout-2026-01-02-${sessBId}.jsonl`);
      await fs.writeFile(
        fileA,
        [
          JSON.stringify({ type: 'session_meta', payload: { id: sessAId, cwd: tmpRoot } }),
          JSON.stringify({
            type: 'event_msg',
            timestamp: '2026-01-01T10:00:00.000Z',
            payload: { type: 'user_message', message: '知识库第一条会话主题排查' },
          }),
        ].join('\n') + '\n',
        'utf8',
      );
      await fs.writeFile(
        fileB,
        [
          JSON.stringify({ type: 'session_meta', payload: { id: sessBId, cwd: tmpRoot } }),
          JSON.stringify({
            type: 'event_msg',
            timestamp: '2026-01-02T10:00:00.000Z',
            payload: { type: 'user_message', message: '家庭保险库重型检索优化方案' },
          }),
        ].join('\n') + '\n',
        'utf8',
      );
      const oldTime = new Date(Date.now() - 3_600_000);
      await fs.utimes(fileA, oldTime, oldTime);
      await fs.utimes(fileB, oldTime, oldTime);

      const watcher = new SessionWatcher({
        codexDir,
        claudeDir: path.join(tmpRoot, 'empty-claude'),
        agyDir: path.join(tmpRoot, 'empty-agy'),
        opencodeDir: path.join(tmpRoot, 'empty-opencode'),
        piDir: path.join(tmpRoot, 'empty-pi'),
      });
      await watcher.scanRecentSessions(10);

      const dataTriggers = new Map<string, (chunk: string) => void>();
      const emittedEvents: Array<{ event: string; payload: unknown }> = [];
      const mockIo = {
        emit: (event: string, payload: unknown) => {
          emittedEvents.push({ event, payload });
        },
      };

      const manager = new AgentManager(
        [
          {
            id: 'codex',
            name: 'Codex CLI',
            command: 'codex',
            args: [],
            cwd: tmpRoot,
            adapterType: 'pty',
          },
        ],
        {
          sessionWatcher: watcher,
          startupSettleMs: 20,
          startupFallbackMs: 60,
          adapterFactory: (cfg, cb) => {
            dataTriggers.set(cfg.id, cb.onData);
            let running = false;
            return {
              id: cfg.id,
              start() {
                running = true;
              },
              stop() {
                running = false;
              },
              sendInput() {},
              sendRaw() {},
              sendSignal() {},
              resize() {},
              getPid() {
                return running ? 22222 : undefined;
              },
            };
          },
        },
      );
      manager.attachServer(mockIo as unknown as Parameters<AgentManager['attachServer']>[0]);

      const resumed = await manager.resumeExternalSessionWithResult('codex', sessAId);
      expect(resumed.ack.ok).toBe(true);
      const instId = resumed.ack.instanceId!;

      // Stale resume scrollback containing exit code & [Y/n] must NOT produce false error/approval cards
      dataTriggers.get(instId)?.(
        'historical line exit code 139\r\nDo you want to proceed? [Y/n]\r\n',
      );
      expect(manager.getAgent(instId)?.status).toBe('running');
      expect(
        emittedEvents.some(
          (e) =>
            e.event === 'agent:card' &&
            ((e.payload as { card?: { kind?: string } }).card?.kind === 'error' ||
              (e.payload as { card?: { kind?: string } }).card?.kind === 'approval'),
        ),
      ).toBe(false);

      // Direct /resume <sessionId> switches immediately even though fileB's mtime is 1h old
      manager.sendInput(instId, `/resume ${sessBId}`);
      await new Promise((r) => setTimeout(r, 80));
      expect(manager.getAgent(instId)?.sessionId).toBe(sessBId);
      expect(
        emittedEvents.some(
          (e) =>
            e.event === 'agent:reset' &&
            (e.payload as { reason?: string }).reason === 'session_switched',
        ),
      ).toBe(true);

      // Interactive /resume via xterm Enter + CLI banner echo switches back to sessA without mtime write
      manager.sendInput(instId, '/resume');
      manager.sendRaw(instId, '\r');
      // Multi-session picker menu listing both sessions must NOT switch prematurely
      dataTriggers.get(instId)?.(`1. 知识库第一条会话主题排查\r\n2. 家庭保险库重型检索优化方案\r\n`);
      await new Promise((r) => setTimeout(r, 60));
      expect(manager.getAgent(instId)?.sessionId).toBe(sessBId);

      // Selecting sessA and CLI printing resumed banner switches immediately
      dataTriggers.get(instId)?.(`Resumed session ${sessAId}\r\n`);
      await new Promise((r) => setTimeout(r, 80));
      expect(manager.getAgent(instId)?.sessionId).toBe(sessAId);

      manager.disposeAll();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
