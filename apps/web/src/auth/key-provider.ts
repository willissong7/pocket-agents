import type { SignatureFormat } from '@pocket-agent/shared';

export interface GeneratedKeyInfo {
  publicKeySpki: string;
  sigFormat: SignatureFormat;
  fingerprint: string;
}

export interface SignedChallenge {
  signature: string;
  sigFormat: SignatureFormat;
}

export interface IKeyProvider {
  hasKey(): Promise<boolean>;
  generateKeyPair(): Promise<GeneratedKeyInfo>;
  sign(nonce: string): Promise<SignedChallenge>;
  getFingerprint(): Promise<string | null>;
  clear(): Promise<void>;
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export async function computeFingerprintFromSpki(spkiBuffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', spkiBuffer);
  const bytes = new Uint8Array(hashBuffer).slice(0, 8);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex;
}
