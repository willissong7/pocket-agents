import { describe, expect, it } from 'vitest';
import {
  PAIR_ACCESS_MODES,
  PAIR_APPROVAL_STATUSES,
  SOCKET_EVENTS,
  pairRequestSchema,
  qrPayloadSchema,
  challengeRequestSchema,
  socketAuthSchema,
  agentControlSchema,
  syncPullSchema,
} from './protocol.js';
import { AGENT_STATUSES, agentsConfigFileSchema } from './agent.js';

describe('@pocket-agent/shared schemas', () => {
  it('validates pairRequestSchema and qrPayloadSchema with access modes', () => {
    expect(PAIR_ACCESS_MODES).toEqual(['lan', 'public']);
    expect(PAIR_APPROVAL_STATUSES).toEqual([
      'pending_approval',
      'approved',
      'rejected',
      'expired',
    ]);

    const valid = pairRequestSchema.safeParse({
      pairingCode: '849201',
      publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1234567890abcdef',
      sigFormat: 'ieee-p1363',
      deviceName: 'iPhone (Safari)',
      mode: 'lan',
      clientInfo: {
        os: 'iOS 18.2',
        browser: 'Safari 18.2',
        formFactor: 'mobile',
        displayMode: 'pwa',
        screen: '390×844 (@3x)',
        language: 'zh-CN',
        timezone: 'Asia/Shanghai',
        origin: 'http://192.168.1.231:3100',
      },
    });
    expect(valid.success).toBe(true);

    const invalidMode = pairRequestSchema.safeParse({
      pairingCode: '849201',
      publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1234567890abcdef',
      sigFormat: 'ieee-p1363',
      deviceName: 'My-iPhone-15',
      mode: 'unknown',
    });
    expect(invalidMode.success).toBe(false);

    const invalidCode = pairRequestSchema.safeParse({
      pairingCode: 'abc',
      publicKeySpki: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1234567890abcdef',
      sigFormat: 'ieee-p1363',
      deviceName: 'iPhone',
    });
    expect(invalidCode.success).toBe(false);

    expect(
      qrPayloadSchema.safeParse({
        endpoint: 'https://pa.example.com',
        pairingCode: '123456',
        mode: 'public',
      }).success,
    ).toBe(true);
  });

  it('validates challenge & socket auth schemas', () => {
    expect(challengeRequestSchema.safeParse({ deviceId: 'dev-123' }).success).toBe(true);
    expect(challengeRequestSchema.safeParse({ deviceId: '' }).success).toBe(false);

    expect(
      socketAuthSchema.safeParse({
        deviceId: 'dev-123',
        challengeId: 'ch-123',
        signature: 'A'.repeat(32),
        sigFormat: 'der',
      }).success,
    ).toBe(true);
  });

  it('validates agent control and sync pull schemas', () => {
    expect(agentControlSchema.safeParse({ agentId: 'codex', action: 'start' }).success).toBe(true);
    expect(agentControlSchema.safeParse({ agentId: 'codex', action: 'exec' }).success).toBe(false);
    expect(syncPullSchema.safeParse({ agentId: 'codex', lastSeq: 0 }).success).toBe(true);
    expect(syncPullSchema.safeParse({ agentId: 'codex', lastSeq: -1 }).success).toBe(false);
  });

  it('validates agentsConfigFileSchema and constants', () => {
    expect(AGENT_STATUSES).toHaveLength(6);
    expect(SOCKET_EVENTS.AGENT_SNAPSHOT).toBe('agent:snapshot');
    const parsed = agentsConfigFileSchema.safeParse({
      agents: [
        {
          id: 'codex',
          name: 'Codex CLI',
          command: 'codex',
          args: [],
          cwd: '/tmp',
        },
      ],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.agents[0]?.adapterType).toBe('pty');
    }
  });
});
