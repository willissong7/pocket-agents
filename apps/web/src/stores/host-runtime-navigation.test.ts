import { describe, expect, it, vi } from 'vitest';
import type { SessionResumeAck } from '@pocket-agent/shared';
import { HostRuntimeController } from './host-runtime.js';

describe('HostRuntimeController observe/resume non-flash navigation', () => {
  function createRuntimeWithCodexAndAgyExternal() {
    let resolveResume!: (ack: SessionResumeAck) => void;
    const observeCalls: Array<{ provider: string; sessionId: string }> = [];

    const runtime = new HostRuntimeController(
      {
        hostId: 'h1',
        label: 'Mac',
        endpoint: 'http://127.0.0.1:3100',
        mode: 'lan',
        addedAt: Date.now(),
        lastUsedAt: Date.now(),
      },
      {
        onStateChange: vi.fn(),
        onTerminal: vi.fn(),
        onGrainPour: vi.fn(),
        getViewingKeyForHost: () => null,
      },
    );

    const runtimeAny = runtime as unknown as {
      socketClient: {
        observeSession: (p: { provider: string; sessionId: string }) => void;
        resumeSession: () => Promise<SessionResumeAck>;
        pullSync: () => void;
        disconnect: () => void;
      };
    };

    runtimeAny.socketClient = {
      observeSession: (p) => observeCalls.push(p),
      resumeSession: () =>
        new Promise<SessionResumeAck>((resolve) => {
          resolveResume = resolve;
        }),
      pullSync: vi.fn(),
      disconnect: vi.fn(),
    };

    runtime.state.agents = [
      {
        id: 'codex',
        toolId: 'codex',
        name: 'Codex CLI',
        command: 'codex',
        installed: true,
        cwd: '/repo',
        adapterType: 'pty',
        status: 'stopped',
        lastSeq: 0,
        updatedAt: 1,
      },
    ];
    runtime.state.selectedAgentId = 'codex';
    runtime.state.externalSessions = [
      {
        provider: 'agy',
        sessionId: 'agy_ses_1',
        title: 'AGY 任务',
        cwd: '/repo/agy',
        updatedAt: 2,
      },
    ];

    return {
      runtime,
      observeCalls,
      resolveResume: (ack: SessionResumeAck) => resolveResume(ack),
    };
  }

  it('populates observedSession synchronously for target provider before async cards or resume ACK arrives', async () => {
    const { runtime, observeCalls, resolveResume } = createRuntimeWithCodexAndAgyExternal();

    runtime.observeSession('agy', 'agy_ses_1');
    expect(observeCalls).toEqual([{ provider: 'agy', sessionId: 'agy_ses_1' }]);
    // Frame 1 immediately holds AGY instead of falling back to agents[0] (codex)
    expect(runtime.state.observedSession?.provider).toBe('agy');
    expect(runtime.state.observedSession?.sessionId).toBe('agy_ses_1');
    expect(runtime.state.observedSession?.loading).toBe(true);

    // Resuming preserves AGY observed placeholder (resuming=true) until ACK returns target instanceId
    const resumePromise = runtime.resumeSession('agy', 'agy_ses_1');
    expect(runtime.state.observedSession?.provider).toBe('agy');
    expect(runtime.state.observedSession?.resuming).toBe(true);

    resolveResume({ ok: true, instanceId: 'agy:inst_99' });
    await resumePromise;

    expect(runtime.state.observedSession).toBeNull();
    expect(runtime.state.selectedAgentId).toBe('agy:inst_99');

    runtime.dispose();
  });
});
