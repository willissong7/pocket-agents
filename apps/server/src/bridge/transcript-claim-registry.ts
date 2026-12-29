import path from 'node:path';
import type { ExternalSessionProvider } from '@pocket-agent/shared';

function normalizeFileKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function sessionKey(provider: ExternalSessionProvider, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

/**
 * 全局托管实例日志文件与 sessionId 互斥认领表。
 * 保证同一宿主机并发开启多个同款 Agent 托管会话时，每个日志文件与 sessionId
 * 至多归属于一个托管实例，彻底杜绝消息串台与重复接管。
 */
export class TranscriptClaimRegistry {
  private readonly fileToInstance = new Map<string, string>();
  private readonly sessionToInstance = new Map<string, string>();

  isFileClaimedByOther(filePath: string, instanceId: string): boolean {
    const owner = this.fileToInstance.get(normalizeFileKey(filePath));
    return Boolean(owner && owner !== instanceId);
  }

  claimFile(filePath: string, instanceId: string): boolean {
    const key = normalizeFileKey(filePath);
    const owner = this.fileToInstance.get(key);
    if (owner && owner !== instanceId) {
      return false;
    }
    this.fileToInstance.set(key, instanceId);
    return true;
  }

  getInstanceBySession(
    provider: ExternalSessionProvider,
    sessionId: string,
  ): string | undefined {
    return this.sessionToInstance.get(sessionKey(provider, sessionId));
  }

  claimSession(
    provider: ExternalSessionProvider,
    sessionId: string,
    instanceId: string,
  ): boolean {
    const key = sessionKey(provider, sessionId);
    const owner = this.sessionToInstance.get(key);
    if (owner && owner !== instanceId) {
      return false;
    }
    this.sessionToInstance.set(key, instanceId);
    return true;
  }

  releaseInstance(instanceId: string): void {
    for (const [k, owner] of this.fileToInstance.entries()) {
      if (owner === instanceId) this.fileToInstance.delete(k);
    }
    for (const [k, owner] of this.sessionToInstance.entries()) {
      if (owner === instanceId) this.sessionToInstance.delete(k);
    }
  }
}
