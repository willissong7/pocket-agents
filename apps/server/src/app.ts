import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors, { type FastifyCorsOptions } from '@fastify/cors';
import { Server as SocketIoServer } from 'socket.io';
import type { ServerConfig } from './config/env.js';
import { loadAgentsConfig } from './config/agents-config.js';
import { ChallengeStore } from './auth/challenge-store.js';
import { DeviceStore } from './auth/device-store.js';
import { PairApprovalStore } from './auth/pair-approval-store.js';
import { PairingManager } from './auth/pairing.js';
import { IpRateLimiter } from './auth/rate-limit.js';
import { registerAuthRoutes } from './auth/http-routes.js';
import { createSocketGuard } from './auth/socket-guard.js';
import { AgentManager, type AdapterFactory } from './bridge/agent-manager.js';
import { buildAgentWatcherOverrides } from './bridge/providers/registry.js';
import { SessionWatcher } from './bridge/session-watcher.js';
import { ProcessProbe } from './bridge/process-probe.js';
import { registerSocketHandlers } from './bridge/socket-handlers.js';
import { FileAccessStore } from './config/file-access.js';
import { FileViewerService } from './files/file-service.js';
import { registerStaticWeb, resolveWebDistDir } from './static-web.js';

export interface PocketAgentAppContext {
  app: FastifyInstance;
  io: SocketIoServer;
  deviceStore: DeviceStore;
  challengeStore: ChallengeStore;
  pairingManager: PairingManager;
  pairApprovalStore: PairApprovalStore;
  rateLimiter: IpRateLimiter;
  agentManager: AgentManager;
}

export async function createPocketAgentApp(
  config: ServerConfig,
  options?: { adapterFactory?: AdapterFactory; logger?: boolean },
): Promise<PocketAgentAppContext> {
  const app = Fastify({
    logger: options?.logger ?? config.nodeEnv !== 'test',
    trustProxy: config.trustProxy,
  });

  const lanOriginRegex =
    /^http:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;
  const publicOrigin = (() => {
    try {
      return new URL(config.publicEndpoint).origin;
    } catch {
      return undefined;
    }
  })();
  const allowedOrigins = Array.from(
    new Set([...config.corsOrigins, ...(publicOrigin ? [publicOrigin] : [])]),
  );
  const corsOriginConfig: string[] | Array<string | RegExp> | false = config.lanListen
    ? [...allowedOrigins, lanOriginRegex]
    : allowedOrigins.length > 0
      ? allowedOrigins
      : false;

  const isSameGatewayOrigin = (origin: string | undefined, headers: Record<string, string | string[] | undefined>) => {
    if (!origin) return true;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const rawHost = typeof headers.host === 'string' ? headers.host.toLowerCase() : '';
      const rawFwd =
        config.trustProxy && typeof headers['x-forwarded-host'] === 'string'
          ? headers['x-forwarded-host'].split(',')[0]?.trim().toLowerCase() ?? ''
          : '';
      return (rawHost !== '' && originHost === rawHost) || (rawFwd !== '' && originHost === rawFwd);
    } catch {
      return false;
    }
  };

  await app.register(cors, () => async (req: FastifyRequest): Promise<FastifyCorsOptions> => {
    const origin = req.headers.origin;
    if (
      config.lanListen &&
      isSameGatewayOrigin(origin, req.headers)
    ) {
      return { origin: true, methods: ['GET', 'POST', 'OPTIONS'] };
    }
    return { origin: corsOriginConfig, methods: ['GET', 'POST', 'OPTIONS'] };
  });

  const deviceStore = new DeviceStore(config.dataDir);
  await deviceStore.load();

  const challengeStore = new ChallengeStore({ ttlMs: 10_000 });
  const pairingManager = new PairingManager({
    ttlMs: config.lanListen ? 300_000 : 120_000,
    maxAttempts: 3,
    dataDir: config.dataDir,
  });
  const pairApprovalStore = new PairApprovalStore({ ttlMs: 60_000 });
  const rateLimiter = new IpRateLimiter({
    maxFailures: 5,
    blockDurationMs: 15 * 60 * 1000,
  });

  registerAuthRoutes(app, {
    deviceStore,
    challengeStore,
    pairingManager,
    pairApprovalStore,
    rateLimiter,
  });

  const agentConfigs = await loadAgentsConfig(config.agentsConfigPath);
  const sessionWatcher = new SessionWatcher(buildAgentWatcherOverrides(agentConfigs));
  app.log.info(
    { roots: sessionWatcher.getResolvedRoots(), platform: process.platform },
    'Resolved external session watcher roots',
  );
  const agentManager = new AgentManager(agentConfigs, {
    adapterFactory: options?.adapterFactory,
    sessionWatcher,
  });

  const io = new SocketIoServer(app.server, {
    cors: config.lanListen
      ? { origin: true, methods: ['GET', 'POST'] }
      : { origin: corsOriginConfig, methods: ['GET', 'POST'] },
    ...(config.lanListen
      ? {
          allowRequest: (req, callback) => {
            const origin = req.headers.origin;
            if (
              !origin ||
              allowedOrigins.includes(origin) ||
              lanOriginRegex.test(origin) ||
              isSameGatewayOrigin(origin, req.headers)
            ) {
              callback(null, true);
              return;
            }
            callback('Origin not allowed', false);
          },
        }
      : {}),
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  if (config.devBypassAuth) {
    app.log.warn('DEV_BYPASS_AUTH enabled in development mode');
  } else {
    io.use(
      createSocketGuard({
        deviceStore,
        challengeStore,
        rateLimiter,
        logger: app.log,
        trustProxy: config.trustProxy,
      }),
    );
  }

  const fileAccessStore = new FileAccessStore(
    config.fileAccessConfigPath ?? path.join(config.homeDir, 'file-access.json'),
  );
  const fileViewerService = new FileViewerService(fileAccessStore);

  registerSocketHandlers(io, agentManager, sessionWatcher, new ProcessProbe(), fileViewerService);

  const webDistDir = resolveWebDistDir(import.meta.dirname);
  if (webDistDir) {
    registerStaticWeb(app, webDistDir, {
      trustProxy: config.trustProxy,
      explicitPublicEndpoint: config.explicitPublicEndpoint,
    });
  }

  return {
    app,
    io,
    deviceStore,
    challengeStore,
    pairingManager,
    pairApprovalStore,
    rateLimiter,
    agentManager,
  };
}
