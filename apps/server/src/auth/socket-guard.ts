import type { FastifyBaseLogger } from 'fastify';
import type { Socket } from 'socket.io';
import { socketAuthSchema } from '@pocket-agent/shared';
import type { ChallengeStore } from './challenge-store.js';
import type { DeviceStore } from './device-store.js';
import type { IpRateLimiter } from './rate-limit.js';
import { verifyEcdsaSignature } from './crypto.js';

export interface SocketGuardDeps {
  deviceStore: DeviceStore;
  challengeStore: ChallengeStore;
  rateLimiter: IpRateLimiter;
  logger: FastifyBaseLogger;
  trustProxy: boolean;
}

const FORBIDDEN_QUERY_KEYS = ['deviceId', 'signature', 'challengeId', 'token', 'nonce'];

function extractIp(socket: Socket, trustProxy: boolean): string {
  if (trustProxy) {
    const realIp = socket.handshake.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim().length > 0) {
      return realIp.trim();
    }
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
      return forwarded.split(',')[0]?.trim() || socket.handshake.address;
    }
  }
  return socket.handshake.address || '127.0.0.1';
}

function unauthorizedError(): Error {
  const err = new Error('401 Unauthorized') as Error & { data?: { status: number } };
  err.data = { status: 401 };
  return err;
}

export function createSocketGuard(deps: SocketGuardDeps) {
  return (socket: Socket, next: (err?: Error) => void): void => {
    const ip = extractIp(socket, deps.trustProxy);

    if (deps.rateLimiter.isBlocked(ip)) {
      deps.logger.warn({ ip }, 'Blocked IP rejected in Socket.IO handshake');
      return next(unauthorizedError());
    }

    const query = socket.handshake.query;
    for (const key of FORBIDDEN_QUERY_KEYS) {
      if (Object.prototype.hasOwnProperty.call(query, key)) {
        deps.rateLimiter.recordFailure(ip);
        deps.logger.warn({ ip }, 'Rejected Socket.IO handshake with query credentials');
        return next(unauthorizedError());
      }
    }

    const parsed = socketAuthSchema.safeParse(socket.handshake.auth);
    if (!parsed.success) {
      deps.rateLimiter.recordFailure(ip);
      deps.logger.warn({ ip }, 'Invalid Socket.IO handshake auth payload');
      return next(unauthorizedError());
    }

    const { deviceId, challengeId, signature, sigFormat } = parsed.data;
    const challenge = deps.challengeStore.consume(challengeId);
    if (!challenge || challenge.deviceId !== deviceId) {
      deps.rateLimiter.recordFailure(ip);
      deps.logger.warn({ ip, deviceId }, 'Missing, expired, or mismatched challenge');
      return next(unauthorizedError());
    }

    const device = deps.deviceStore.getDevice(deviceId);
    if (!device) {
      deps.rateLimiter.recordFailure(ip);
      deps.logger.warn({ ip, deviceId }, 'Device not in whitelist during WS handshake');
      return next(unauthorizedError());
    }

    const valid = verifyEcdsaSignature({
      publicKeySpki: device.publicKeySpki,
      sigFormat,
      nonce: challenge.nonce,
      signature,
    });

    if (!valid) {
      deps.rateLimiter.recordFailure(ip);
      deps.logger.warn({ ip, deviceId }, 'ECDSA signature verification failed');
      deps.deviceStore.recordAudit('auth_fail', { deviceId, clientIp: ip, detail: 'invalid_signature' });
      return next(unauthorizedError());
    }

    deps.rateLimiter.reset(ip);
    socket.data.deviceId = device.deviceId;
    void deps.deviceStore.touch(device.deviceId, ip);
    next();
  };
}
