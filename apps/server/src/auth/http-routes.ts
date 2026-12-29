import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  challengeRequestSchema,
  pairRequestSchema,
  type ChallengeResponse,
  type PairAccessMode,
  type PairPendingResponse,
} from '@pocket-agent/shared';
import { computeKeyFingerprint } from './crypto.js';
import type { ChallengeStore } from './challenge-store.js';
import { summarizeUserAgent, type DeviceStore } from './device-store.js';
import type { PairApprovalStore } from './pair-approval-store.js';
import type { PairingManager } from './pairing.js';
import type { IpRateLimiter } from './rate-limit.js';

export interface AuthRoutesDeps {
  deviceStore: DeviceStore;
  challengeStore: ChallengeStore;
  pairingManager: PairingManager;
  pairApprovalStore: PairApprovalStore;
  rateLimiter: IpRateLimiter;
}

function sendUnauthorized(reply: FastifyReply): void {
  void reply.code(401).send({ error: 'Unauthorized' });
}

function getClientIp(req: FastifyRequest): string {
  return req.ip || '127.0.0.1';
}

function isPrivateIp(ip: string): boolean {
  const cleaned = ip.replace(/^::ffff:/, '').toLowerCase();
  if (cleaned === '127.0.0.1' || cleaned === '::1' || cleaned === 'localhost') return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleaned)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(cleaned)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(cleaned)) return true;
  return false;
}

function inferAccessMode(req: FastifyRequest, ip: string, explicit?: PairAccessMode): PairAccessMode {
  if (explicit) return explicit;
  const forwarded = req.headers['x-forwarded-for'] ?? req.headers['x-forwarded-host'];
  if (!forwarded && isPrivateIp(ip)) return 'lan';
  return 'public';
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  app.get('/health', async () => {
    return {
      ok: true,
      service: 'pocket-agent',
    };
  });

  void app.register(async (authScope) => {
    authScope.setErrorHandler((err, req, reply) => {
      const ip = getClientIp(req);
      deps.rateLimiter.recordFailure(ip);
      const message = err instanceof Error ? err.message : String(err);
      req.log.warn({ ip, err: message }, 'Auth route request error');
      return sendUnauthorized(reply);
    });

    authScope.post('/auth/pair', async (req, reply) => {
      const ip = getClientIp(req);
      if (deps.rateLimiter.isBlocked(ip)) {
        req.log.warn({ ip }, 'Blocked IP attempted /auth/pair');
        return sendUnauthorized(reply);
      }

      const parsed = pairRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip }, 'Invalid /auth/pair request payload');
        return sendUnauthorized(reply);
      }

      const { pairingCode, publicKeySpki, sigFormat, deviceName, replaceDeviceId, mode, clientInfo } =
        parsed.data;

      let fingerprint: string;
      try {
        fingerprint = computeKeyFingerprint(publicKeySpki);
      } catch {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip }, 'Invalid ECDSA P-256 SPKI public key in /auth/pair');
        return sendUnauthorized(reply);
      }

      const pairResult = await deps.pairingManager.verifyAndConsume(pairingCode);
      if (!pairResult.ok) {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip, reason: pairResult.reason }, 'Pairing verification failed');
        return sendUnauthorized(reply);
      }

      deps.rateLimiter.reset(ip);
      const userAgent = summarizeUserAgent(
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      );
      const accessMode = inferAccessMode(req, ip, mode);
      const pending = deps.pairApprovalStore.create({
        deviceName,
        publicKeySpki,
        sigFormat,
        fingerprint,
        pairedIp: ip,
        userAgent,
        clientInfo,
        accessMode,
        replaceDeviceId,
      });

      req.log.info(
        { requestId: pending.requestId, fingerprint: pending.fingerprint, ip, accessMode },
        'Pairing request queued for local host approval',
      );

      const response: PairPendingResponse = {
        status: 'pending_approval',
        requestId: pending.requestId,
        requestSecret: pending.requestSecret,
        fingerprint: pending.fingerprint,
        expiresAt: pending.expiresAt,
      };
      return reply.code(202).send(response);
    });

    authScope.get<{ Params: { requestId: string } }>('/auth/pair/:requestId', async (req, reply) => {
      const ip = getClientIp(req);
      if (deps.rateLimiter.isBlocked(ip)) {
        req.log.warn({ ip }, 'Blocked IP attempted /auth/pair/:requestId');
        return sendUnauthorized(reply);
      }

      const requestId = req.params.requestId?.trim();
      const rawSecret = req.headers['x-pair-secret'];
      const requestSecret = typeof rawSecret === 'string' ? rawSecret.trim() : '';

      if (!requestId || !requestSecret) {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip }, 'Missing requestId or X-Pair-Secret in /auth/pair/:requestId');
        return sendUnauthorized(reply);
      }

      const status = deps.pairApprovalStore.getStatus(requestId, requestSecret);
      if (!status) {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip, requestId }, 'Invalid pair approval status query');
        return sendUnauthorized(reply);
      }

      deps.rateLimiter.reset(ip);
      return reply.code(200).send(status);
    });

    authScope.post('/auth/challenge', async (req, reply) => {
      const ip = getClientIp(req);
      if (deps.rateLimiter.isBlocked(ip)) {
        req.log.warn({ ip }, 'Blocked IP attempted /auth/challenge');
        return sendUnauthorized(reply);
      }

      const parsed = challengeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip }, 'Invalid /auth/challenge request payload');
        return sendUnauthorized(reply);
      }

      const device = deps.deviceStore.getDevice(parsed.data.deviceId);
      if (!device) {
        deps.rateLimiter.recordFailure(ip);
        req.log.warn({ ip, deviceId: parsed.data.deviceId }, 'Unknown deviceId in /auth/challenge');
        return sendUnauthorized(reply);
      }

      deps.rateLimiter.reset(ip);
      const challenge = deps.challengeStore.create(device.deviceId);
      const response: ChallengeResponse = {
        challengeId: challenge.challengeId,
        nonce: challenge.nonce,
        expiresAt: challenge.expiresAt,
      };
      return reply.code(200).send(response);
    });
  });
}
