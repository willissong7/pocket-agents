import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  parseAgyJsonlLine,
  parseClaudeJsonlLine,
  parseCodexJsonlLine,
} from './session-parsers.js';
import { ManagedTranscriptTailer } from './session-tailer.js';
import { SessionWatcher } from './session-watcher.js';

describe('SessionWatcher, Parsers & Tailer', () => {
  it('parses Codex, Claude, and AGY JSONL records into structured cards and filters noise', () => {
    const sys = parseCodexJsonlLine(
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '# AGENTS.md instructions...' }],
        },
      }),
      0,
    );
    expect(sys).toBeNull();

    const codexReply = parseCodexJsonlLine(
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'message',
          id: 'm1',
          role: 'assistant',
          content: [{ type: 'output_text', text: '你好！有什么可以帮你的？' }],
        },
      }),
      1,
    );
    expect(codexReply?.card?.card.kind).toBe('summary');
    expect(codexReply?.card?.card.body).toBe('你好！有什么可以帮你的？');

    const claudeAsst = parseClaudeJsonlLine(
      JSON.stringify({
        type: 'assistant',
        sessionId: 'sess-claude-1',
        cwd: '/tmp/proj',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'Checking files...' },
            { type: 'tool_use', name: 'Read' },
          ],
        },
      }),
      2,
    );
    expect(claudeAsst?.card?.card.steps).toEqual(['▸ 调用 Read']);

    const agyUser = parseAgyJsonlLine(
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content: '<USER_REQUEST>\n帮我优化组件\n</USER_REQUEST>',
      }),
      0,
    );
    expect(agyUser?.card?.card.kind).toBe('user');
    expect(agyUser?.card?.card.body).toBe('帮我优化组件');
  });

  it('scans external Codex/Claude/AGY sessions, reads cards, and tails live updates without duplicate user echo', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-sessions-'));
    try {
      const codexFile = path.join(tmpRoot, 'codex', '2026', 'rollout-11111111-2222-3333-4444-555555555555.jsonl');
      const agyFile = path.join(tmpRoot, 'agy', 'conv-abc-123', '.system_generated', 'logs', 'transcript.jsonl');
      await fs.mkdir(path.dirname(codexFile), { recursive: true });
      await fs.mkdir(path.dirname(agyFile), { recursive: true });

      await fs.writeFile(
        codexFile,
        [
          JSON.stringify({ type: 'session_meta', payload: { session_id: '11111111-2222-3333-4444-555555555555', cwd: '/tmp/demo' } }),
          JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '跑一下测试' }] } }),
        ].join('\n') + '\n',
      );
      await fs.writeFile(
        agyFile,
        JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n你好 AGY\n</USER_REQUEST>' }) + '\n',
      );

      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: path.join(tmpRoot, 'agy'),
        opencodeDir: path.join(tmpRoot, 'opencode'),
        piDir: path.join(tmpRoot, 'pi'),
      });

      const list = await watcher.scanRecentSessions(10);
      expect(list.map((s) => s.provider).sort()).toEqual(['agy', 'codex']);

      const codexCards = await watcher.readSessionCards('codex', '11111111-2222-3333-4444-555555555555');
      expect(codexCards?.cards).toHaveLength(1);
      expect(codexCards?.cards[0]?.card.body).toBe('跑一下测试');

      const emitted: Array<{ tag: string; isHistory?: boolean }> = [];
      const tailer = new ManagedTranscriptTailer(watcher, (_id, card, meta) =>
        emitted.push({ tag: `${card.kind}:${card.body}`, isHistory: meta?.isHistory }),
      );
      tailer.startTracking('codex', 'codex', { filePath: codexFile });
      tailer.noteUserInput('codex', '新问题');
      await new Promise((r) => setTimeout(r, 80));

      await fs.appendFile(
        codexFile,
        [
          JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '新问题' }] } }),
          JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已收到，正在处理' }] } }),
        ].join('\n') + '\n',
      );

      await new Promise((r) => setTimeout(r, 1200));
      tailer.dispose();
      // Duplicate mobile user prompt skipped; historical card marked isHistory=true, live delta marked false
      expect(emitted).toContainEqual({ tag: 'user:跑一下测试', isHistory: true });
      expect(emitted).toContainEqual({ tag: 'summary:已收到，正在处理', isHistory: false });
      expect(emitted.map((e) => e.tag)).not.toContain('user:新问题');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('resolves AGY workspace cwd, detects subagents across providers, and tags processAlive via probe', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-subagent-probe-'));
    try {
      const agyHome = path.join(tmpRoot, 'agy-home');
      const agyBrain = path.join(agyHome, 'brain');
      const rootAgyFile = path.join(agyBrain, 'root-conv-1111', '.system_generated', 'logs', 'transcript.jsonl');
      const subAgyFile = path.join(agyBrain, 'sub-conv-2222', '.system_generated', 'logs', 'transcript.jsonl');
      const codexSubFile = path.join(tmpRoot, 'codex', 'rollout-sub.jsonl');
      const claudeSubFile = path.join(tmpRoot, 'claude', 'proj', 'sess-1', 'subagents', 'agent-a1.jsonl');

      await fs.mkdir(path.dirname(rootAgyFile), { recursive: true });
      await fs.mkdir(path.dirname(subAgyFile), { recursive: true });
      await fs.mkdir(path.dirname(codexSubFile), { recursive: true });
      await fs.mkdir(path.dirname(claudeSubFile), { recursive: true });

      await fs.writeFile(
        path.join(agyHome, 'history.jsonl'),
        JSON.stringify({ conversationId: 'root-conv-1111', workspace: '/Users/demo/proj-alpha' }) + '\n',
      );
      await fs.writeFile(
        rootAgyFile,
        JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n主对话\n</USER_REQUEST>' }) + '\n',
      );
      await fs.writeFile(
        subAgyFile,
        JSON.stringify({ step_index: 0, source: 'SYSTEM_SDK', type: 'SYSTEM_MESSAGE', content: 'sender=root-conv-1111\n**Task**: 跑子任务' }) + '\n',
      );
      await fs.writeFile(
        codexSubFile,
        JSON.stringify({
          type: 'session_meta',
          payload: {
            session_id: 'codex-sub-3333',
            cwd: '/Users/demo/proj-beta',
            source: { subagent: { parent_thread_id: 'codex-root' } },
            agent_role: 'explorer',
          },
        }) + '\n',
      );
      await fs.writeFile(
        claudeSubFile,
        JSON.stringify({
          type: 'user',
          sessionId: 'claude-sub-4444',
          isSidechain: true,
          cwd: '/Users/demo/proj-gamma',
          message: { role: 'user', content: 'sub task' },
        }) + '\n',
      );

      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: agyBrain,
        agyHomeDir: agyHome,
      });

      const list = await watcher.scanRecentSessions(10, {
        externalByProvider: { agy: 1, codex: 0, claude: 0 },
        processes: [{ pid: 9001, ppid: 1, provider: 'agy', tty: 's001', cwd: '/Users/demo/proj-alpha' }],
      });

      const rootAgy = list.find((s) => s.sessionId === 'root-conv-1111');
      const subAgy = list.find((s) => s.sessionId === 'sub-conv-2222');
      const codexSub = list.find((s) => s.sessionId === 'codex-sub-3333');
      const claudeSub = list.find((s) => s.sessionId === 'claude-sub-4444');

      expect(rootAgy?.cwd).toBe('/Users/demo/proj-alpha');
      expect(rootAgy?.isSubagent).toBeUndefined();
      expect(rootAgy?.processAlive).toBe(true);

      expect(subAgy?.isSubagent).toBe(true);
      expect(subAgy?.parentSessionId).toBe('root-conv-1111');

      expect(codexSub?.isSubagent).toBe(true);
      expect(codexSub?.subagentName).toBe('explorer');
      expect(codexSub?.processAlive).toBe(false);

      expect(claudeSub?.isSubagent).toBe(true);
      expect(claudeSub?.processAlive).toBe(false);

      // Bidirectional subdirectory match: process cwd is inside a sub-folder of session's workspace
      const listNested = await watcher.scanRecentSessions(10, {
        externalByProvider: { agy: 1, codex: 0, claude: 0 },
        processes: [
          {
            pid: 9002,
            ppid: 1,
            provider: 'agy',
            tty: 's002',
            cwd: '/Users/demo/proj-alpha/sub-pkg',
          },
        ],
      });
      expect(listNested.find((s) => s.sessionId === 'root-conv-1111')?.processAlive).toBe(true);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('hot-switches ManagedTranscriptTailer when /resume intent leads to activity on another session file', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-hotswitch-'));
    try {
      const codexDir = path.join(tmpRoot, 'codex');
      const fileA = path.join(codexDir, '2026', 'rollout-aaaa1111-2222-3333-4444-555555555555.jsonl');
      const fileB = path.join(codexDir, '2026', 'rollout-bbbb1111-2222-3333-4444-555555555555.jsonl');
      await fs.mkdir(path.dirname(fileA), { recursive: true });

      await fs.writeFile(
        fileA,
        [
          JSON.stringify({ type: 'session_meta', payload: { session_id: 'aaaa1111-2222-3333-4444-555555555555', cwd: '/Users/demo/proj' } }),
          JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '旧会话 A 回复' }] } }),
        ].join('\n') + '\n',
      );
      await fs.writeFile(
        fileB,
        [
          JSON.stringify({ type: 'session_meta', payload: { session_id: 'bbbb1111-2222-3333-4444-555555555555', cwd: '/Users/demo/proj' } }),
          JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'B 原有提问' }] } }),
        ].join('\n') + '\n',
      );

      // Keep fileB slightly older initially so only post-intent write triggers hot switch
      const past = new Date(Date.now() - 10_000);
      await fs.utimes(fileB, past, past);

      const watcher = new SessionWatcher({
        codexDir,
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: path.join(tmpRoot, 'agy'),
      });

      const cards: string[] = [];
      const switches: string[] = [];
      const tailer = new ManagedTranscriptTailer(
        watcher,
        (_id, card) => cards.push(`${card.kind}:${card.body}`),
        (_id, next) => switches.push(next.sessionId),
      );
      tailer.startTracking('codex', 'codex', { filePath: fileA, cwd: '/Users/demo/proj' });
      await new Promise((r) => setTimeout(r, 120));
      expect(cards).toContain('summary:旧会话 A 回复');

      tailer.noteSessionSwitchIntent('codex', '/Users/demo/proj');
      await new Promise((r) => setTimeout(r, 80));
      await fs.appendFile(
        fileB,
        JSON.stringify({
          type: 'response_item',
          payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '新会话 B 接续输出' }] },
        }) + '\n',
      );

      await new Promise((r) => setTimeout(r, 1250));
      tailer.dispose();

      expect(switches).toEqual(['bbbb1111-2222-3333-4444-555555555555']);
      expect(cards).toContain('user:B 原有提问');
      expect(cards).toContain('summary:新会话 B 接续输出');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('discovers and reads OpenCode v2 SQLite sessions (session_v2/session_message/session_part) cleanly', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-opencode-sqlite-'));
    try {
      const ocHome = path.join(tmpRoot, 'opencode-home');
      await fs.mkdir(ocHome, { recursive: true });
      const dbPath = path.join(ocHome, 'opencode.db');
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE session_v2 (
          id TEXT PRIMARY KEY,
          parent_id TEXT,
          directory TEXT NOT NULL,
          title TEXT,
          summary_files INTEGER,
          summary_additions INTEGER,
          summary_deletions INTEGER,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          time_busy INTEGER,
          time_archived INTEGER
        );
        CREATE TABLE session_message (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          data TEXT NOT NULL
        );
        CREATE TABLE session_part (
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          ordinal INTEGER NOT NULL,
          type TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          data TEXT NOT NULL
        );
      `);
      const now = Date.now();
      db.prepare(
        'INSERT INTO session_v2 (id, parent_id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?)',
      ).run('ses_root_01', null, '/Users/alice/projects/demo-app', 'OpenCode SQLite 测试', now - 2000, now);
      db.prepare(
        'INSERT INTO session_v2 (id, parent_id, directory, title, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?)',
      ).run('ses_sub_02', 'ses_root_01', '/Users/alice/projects/demo-app', '子任务', now - 1000, now - 500);
      db.prepare(
        'INSERT INTO session_message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)',
      ).run('msg_u1', 'ses_root_01', now - 1500, now - 1500, JSON.stringify({ text: '帮我检查一下单测' }));
      db.prepare(
        'INSERT INTO session_message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)',
      ).run('msg_a1', 'ses_root_01', now - 1000, now - 800, JSON.stringify({ agent: 'build', finish: 'stop' }));
      db.prepare(
        'INSERT INTO session_part (message_id, session_id, ordinal, type, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run('msg_a1', 'ses_root_01', 0, 'text', now - 900, now - 800, JSON.stringify({ type: 'text', text: '全部单测通过！' }));
      db.close();

      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: path.join(tmpRoot, 'agy'),
        opencodeDir: path.join(ocHome, 'storage', 'session'),
        opencodeHomeDir: ocHome,
        piDir: path.join(tmpRoot, 'pi'),
      });

      const list = await watcher.scanRecentSessions(10);
      const root = list.find((s) => s.sessionId === 'ses_root_01');
      const sub = list.find((s) => s.sessionId === 'ses_sub_02');
      expect(root?.provider).toBe('opencode');
      expect(root?.title).toBe('OpenCode SQLite 测试');
      expect(root?.lastSnippet).toBe('全部单测通过！');
      expect(root?.isSubagent).toBeUndefined();
      expect(sub?.isSubagent).toBe(true);
      expect(sub?.parentSessionId).toBe('ses_root_01');

      const cardsPayload = await watcher.readSessionCards('opencode', 'ses_root_01', 20);
      expect(cardsPayload?.cards).toHaveLength(2);
      expect(cardsPayload?.cards[0]?.card.kind).toBe('user');
      expect(cardsPayload?.cards[0]?.card.body).toBe('帮我检查一下单测');
      expect(cardsPayload?.cards[1]?.card.kind).toBe('summary');
      expect(cardsPayload?.cards[1]?.card.body).toBe('全部单测通过！');
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('merges OpenCode SQLite and AGY without quota starvation, reads AGY SQLite via node:sqlite, and matches Windows no-cwd processes', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-win-agy-merge-'));
    try {
      const ocHome = path.join(tmpRoot, 'opencode-home');
      const agyHome = path.join(tmpRoot, 'agy-home');
      const agyBrain = path.join(agyHome, 'brain');
      const convId = '6802b112-f096-4f27-9e51-cd267c64e81d';
      const agyLogDir = path.join(agyBrain, convId, '.system_generated', 'logs');
      await fs.mkdir(ocHome, { recursive: true });
      await fs.mkdir(agyLogDir, { recursive: true });

      const now = Date.now();
      // Create 3 older OpenCode SQLite sessions (more than limit=2!)
      const ocDb = new DatabaseSync(path.join(ocHome, 'opencode.db'));
      ocDb.exec(`
        CREATE TABLE session_v2 (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          parent_id TEXT,
          title TEXT,
          directory TEXT,
          time_created INTEGER,
          time_updated INTEGER,
          time_busy INTEGER
        );
      `);
      for (let i = 1; i <= 3; i += 1) {
        ocDb
          .prepare(
            'INSERT INTO session_v2 (id, project_id, parent_id, title, directory, time_created, time_updated, time_busy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(`ses_old_${i}`, 'p1', null, `Old OC ${i}`, '/tmp/oc', now - 90_000 * i, now - 60_000 * i, null);
      }
      ocDb.close();

      // Create AGY conversation_summaries.db (read via built-in node:sqlite, zero external sqlite3 CLI)
      const agyDb = new DatabaseSync(path.join(agyHome, 'conversation_summaries.db'));
      agyDb.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          workspace_uris TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          agent_name TEXT,
          status TEXT,
          last_modified_time INTEGER
        );
      `);
      agyDb
        .prepare(
          'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          convId,
          'Windows AGY 活跃任务',
          JSON.stringify(['C:\\Users\\alice\\Gitee\\pocket-agent']),
          null,
          0,
          null,
          'CASCADE_RUN_STATUS_IDLE',
          now,
        );
      agyDb.close();

      await fs.writeFile(
        path.join(agyLogDir, 'transcript.jsonl'),
        `${JSON.stringify({
          type: 'USER_INPUT',
          step_index: 1,
          created_at: new Date(now).toISOString(),
          content: '<USER_REQUEST>\n检查 Windows 会话发现\n</USER_REQUEST>',
        })}\n`,
      );

      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: agyBrain,
        agyHomeDir: agyHome,
        opencodeDir: path.join(ocHome, 'storage', 'session'),
        opencodeHomeDir: ocHome,
        piDir: path.join(tmpRoot, 'pi'),
      });

      // Even with limit=2 and 3 OpenCode SQLite sessions, newer AGY session MUST appear and be marked alive by Windows no-cwd process!
      const list = await watcher.scanRecentSessions(2, {
        externalByProvider: { codex: 0, claude: 0, agy: 1, opencode: 0, pi: 0 },
        processes: [{ pid: 28984, ppid: 20400, provider: 'agy', tty: 'win' }],
      });

      const agySession = list.find((s) => s.provider === 'agy' && s.sessionId === convId);
      expect(agySession).toBeDefined();
      expect(agySession?.title).toBe('Windows AGY 活跃任务');
      expect(agySession?.cwd).toBe('C:\\Users\\alice\\Gitee\\pocket-agent');
      expect(agySession?.processAlive).toBe(true);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('prevents stale $HOME history sessions from stealing live process slots and honors openSessionIds', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-home-claim-'));
    try {
      const agyHome = path.join(tmpRoot, 'agy-home');
      const agyBrain = path.join(agyHome, 'brain');
      const realHome = os.homedir();
      const projDir = path.join(realHome, 'projects', 'pocket-agent');
      const now = Date.now();

      const activeId = 'aaaa1111-2222-3333-4444-555555555555';
      const staleHomeId = 'bbbb1111-2222-3333-4444-555555555555';

      for (const [id, offsetMs] of [
        [activeId, 0],
        [staleHomeId, 24 * 60 * 60 * 1000],
      ] as const) {
        const logDir = path.join(agyBrain, id, '.system_generated', 'logs');
        await fs.mkdir(logDir, { recursive: true });
        const file = path.join(logDir, 'transcript_full.jsonl');
        await fs.writeFile(
          file,
          `${JSON.stringify({
            type: 'USER_INPUT',
            step_index: 1,
            created_at: new Date(now - offsetMs).toISOString(),
            content: `<USER_REQUEST>task-${id}</USER_REQUEST>`,
          })}\n`,
        );
        const ts = new Date(now - offsetMs);
        await fs.utimes(file, ts, ts);
      }

      const agyDb = new DatabaseSync(path.join(agyHome, 'conversation_summaries.db'));
      agyDb.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT,
          workspace_uris TEXT,
          parent_conversation_id TEXT,
          nesting_depth INTEGER,
          agent_name TEXT,
          status TEXT,
          last_modified_time INTEGER
        );
      `);
      const insert = agyDb.prepare(
        'INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      insert.run(
        activeId,
        'Active Subdir Project',
        JSON.stringify([projDir]),
        null,
        0,
        null,
        'CASCADE_RUN_STATUS_IDLE',
        now,
      );
      insert.run(
        staleHomeId,
        'Stale Closed Home Chat',
        JSON.stringify([realHome]),
        null,
        0,
        null,
        '',
        now - 24 * 60 * 60 * 1000,
      );
      agyDb.close();

      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: agyBrain,
        agyHomeDir: agyHome,
        opencodeDir: path.join(tmpRoot, 'opencode'),
        piDir: path.join(tmpRoot, 'pi'),
      });

      // Case 1: Live $HOME process with openSessionIds binds directly to activeId even when old brain fd also exists
      const byOpenFd = await watcher.scanRecentSessions(10, {
        externalByProvider: { agy: 1, codex: 0, claude: 0, opencode: 0, pi: 0 },
        processes: [
          {
            pid: 9103,
            ppid: 1917,
            provider: 'agy',
            tty: 'ttys000',
            cwd: realHome,
            openSessionIds: [activeId, staleHomeId],
          },
        ],
      });
      expect(byOpenFd.find((s) => s.sessionId === activeId)?.processAlive).toBe(true);
      expect(byOpenFd.find((s) => s.sessionId === staleHomeId)?.processAlive).toBe(false);

      // Case 2: Live $HOME process WITHOUT openSessionIds prefers newer $HOME/subdir session over stale closed $HOME session
      const byHomeFallback = await watcher.scanRecentSessions(10, {
        externalByProvider: { agy: 1, codex: 0, claude: 0, opencode: 0, pi: 0 },
        processes: [
          {
            pid: 9103,
            ppid: 1917,
            provider: 'agy',
            tty: 'ttys000',
            cwd: realHome,
          },
        ],
      });
      expect(byHomeFallback.find((s) => s.sessionId === activeId)?.processAlive).toBe(true);
      expect(byHomeFallback.find((s) => s.sessionId === staleHomeId)?.processAlive).toBe(false);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('ManagedTranscriptTailer claims new OpenCode SQLite sessions and tails incremental replies without file lock conflicts', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'pa-tailer-opencode-'));
    try {
      const ocHome = path.join(tmpRoot, 'opencode-home');
      await fs.mkdir(ocHome, { recursive: true });
      const dbPath = path.join(ocHome, 'opencode.db');
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE session_v2 (
          id TEXT PRIMARY KEY,
          parent_id TEXT,
          directory TEXT NOT NULL,
          title TEXT,
          summary_files INTEGER,
          summary_additions INTEGER,
          summary_deletions INTEGER,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          time_busy INTEGER,
          time_archived INTEGER
        );
        CREATE TABLE session_message (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          data TEXT NOT NULL
        );
        CREATE TABLE session_part (
          id TEXT PRIMARY KEY,
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          ordinal INTEGER DEFAULT 0,
          type TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          data TEXT NOT NULL
        );
      `);
      const now = Date.now();
      db.prepare(
        `INSERT INTO session_v2 (id, parent_id, directory, title, time_created, time_updated)
         VALUES (?, NULL, ?, ?, ?, ?)`,
      ).run('ses_oc_new_1', '/Users/demo/proj', '新对话', now, now);
      db.prepare(
        `INSERT INTO session_message (id, session_id, time_created, time_updated, data)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('msg_u1', 'ses_oc_new_1', now, now, JSON.stringify({ text: '请回复OK' }));
      db.prepare(
        `INSERT INTO session_message (id, session_id, time_created, time_updated, data)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('msg_a1', 'ses_oc_new_1', now + 10, now + 10, JSON.stringify({ role: 'assistant' }));
      db.prepare(
        `INSERT INTO session_part (id, message_id, session_id, ordinal, type, time_created, time_updated, data)
         VALUES (?, ?, ?, 0, 'text', ?, ?, ?)`,
      ).run('prt_a1', 'msg_a1', 'ses_oc_new_1', now + 10, now + 10, JSON.stringify({ text: 'OK' }));

      const watcher = new SessionWatcher({
        codexDir: path.join(tmpRoot, 'codex'),
        claudeDir: path.join(tmpRoot, 'claude'),
        agyDir: path.join(tmpRoot, 'agy'),
        opencodeDir: path.join(tmpRoot, 'opencode-legacy'),
        opencodeHomeDir: ocHome,
        piDir: path.join(tmpRoot, 'pi'),
      });

      const emitted: Array<{ id: string; kind: string; body: string; isHistory?: boolean }> = [];
      const claimed: string[] = [];
      const tailer = new ManagedTranscriptTailer(
        watcher,
        (id, card, meta) =>
          emitted.push({ id, kind: card.kind, body: card.body, isHistory: meta?.isHistory }),
        undefined,
        {
          onFileClaimed: (_id, _fp, sid) => claimed.push(sid),
        },
      );

      // Concurrent instance #1: new OpenCode bootstrap matching initialPrompt
      tailer.startTracking('opencode:inst_1', 'opencode', {
        cwd: '/Users/demo/proj',
        initialPrompt: '请回复OK',
        requirePromptMatch: true,
      });
      await new Promise((r) => setTimeout(r, 150));

      expect(claimed).toEqual(['ses_oc_new_1']);
      expect(emitted.some((e) => e.id === 'opencode:inst_1' && e.kind === 'summary' && e.body === 'OK')).toBe(true);

      // Concurrent instance #2: resumed OpenCode session on the SAME opencode.db
      tailer.startTracking('opencode:inst_2', 'opencode', {
        sessionId: 'ses_oc_new_1',
        cwd: '/Users/demo/proj',
      });
      await new Promise((r) => setTimeout(r, 120));
      expect(
        emitted.some(
          (e) => e.id === 'opencode:inst_2' && e.isHistory === true && e.body === 'OK',
        ),
      ).toBe(true);

      // Incremental assistant message appended into SQLite appears live without re-emitting history
      db.prepare(
        `INSERT INTO session_message (id, session_id, time_created, time_updated, data)
         VALUES (?, ?, ?, ?, ?)`,
      ).run('msg_a2', 'ses_oc_new_1', now + 200, now + 200, JSON.stringify({ role: 'assistant' }));
      db.prepare(
        `INSERT INTO session_part (id, message_id, session_id, ordinal, type, time_created, time_updated, data)
         VALUES (?, ?, ?, 0, 'text', ?, ?, ?)`,
      ).run('prt_a2', 'msg_a2', 'ses_oc_new_1', now + 200, now + 200, JSON.stringify({ text: '增量回复完成' }));

      await new Promise((r) => setTimeout(r, 950));
      expect(
        emitted.some(
          (e) =>
            e.id === 'opencode:inst_2' &&
            e.isHistory === false &&
            e.body === '增量回复完成',
        ),
      ).toBe(true);

      // Provider error without parts emits an error card and deduplicates companion outcome=failed row
      db.prepare(
        `INSERT INTO session_message (id, session_id, time_created, time_updated, data)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        'msg_err_1',
        'ses_oc_new_1',
        now + 400,
        now + 400,
        JSON.stringify({
          finish: 'error',
          error: { type: 'provider.quota', status: 402, message: 'Credits exhausted' },
        }),
      );
      db.prepare(
        `INSERT INTO session_message (id, session_id, time_created, time_updated, data)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        'msg_err_2',
        'ses_oc_new_1',
        now + 410,
        now + 410,
        JSON.stringify({
          outcome: 'failed',
          error: { type: 'provider.quota', status: 402, message: 'Credits exhausted' },
        }),
      );
      const errCards = watcher.readOpenCodeSqliteCards('ses_oc_new_1', 20)?.cards.filter(
        (c) => c.card.kind === 'error',
      );
      expect(errCards).toHaveLength(1);
      expect(errCards?.[0]?.card.body).toContain('Credits exhausted');

      tailer.dispose();
      db.close();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
