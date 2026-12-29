import {
  arrayBufferToBase64,
  computeFingerprintFromSpki,
  type GeneratedKeyInfo,
  type IKeyProvider,
  type SignedChallenge,
} from './key-provider.js';

interface StoredKeyRecord {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeySpki: string;
  fingerprint: string;
}

interface StoredNobleKeyRecord {
  secretKeyBase64: string;
  publicKeySpki: string;
  fingerprint: string;
}

const DB_NAME = 'pocket-agent-auth';
const STORE_NAME = 'keypair';
const LEGACY_RECORD_KEY = 'primary';
const LEGACY_NOBLE_KEY = 'pocket-agent:p256-fallback';

// Fixed ASN.1 DER SPKI header for uncompressed NIST P-256 public key (0x04 || X || Y, 65 bytes).
const P256_SPKI_PREFIX = Uint8Array.from([
  0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01,
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
]);

export function isWebCryptoAvailable(): boolean {
  return Boolean(globalThis.crypto?.subtle);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return arrayBufferToBase64(buf);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function readNobleRecord(storageKey: string): StoredNobleKeyRecord | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredNobleKeyRecord>;
    if (
      typeof parsed.secretKeyBase64 === 'string' &&
      typeof parsed.publicKeySpki === 'string' &&
      typeof parsed.fingerprint === 'string'
    ) {
      return {
        secretKeyBase64: parsed.secretKeyBase64,
        publicKeySpki: parsed.publicKeySpki,
        fingerprint: parsed.fingerprint,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function loadNobleP256() {
  const [{ p256 }, { sha256 }] = await Promise.all([
    import('@noble/curves/nist.js'),
    import('@noble/hashes/sha2.js'),
  ]);
  return { p256, sha256 };
}

function openAuthDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

async function readRecord(recordKey: string): Promise<StoredKeyRecord | null> {
  const db = await openAuthDb();
  try {
    return await new Promise<StoredKeyRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(recordKey);
      req.onsuccess = () => resolve((req.result as StoredKeyRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read keypair'));
    });
  } finally {
    db.close();
  }
}

async function writeRecord(recordKey: string, record: StoredKeyRecord): Promise<void> {
  const db = await openAuthDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record, recordKey);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('Failed to store keypair'));
    });
  } finally {
    db.close();
  }
}

async function deleteRecord(recordKey: string): Promise<void> {
  const db = await openAuthDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(recordKey);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('Failed to delete keypair'));
    });
  } finally {
    db.close();
  }
}

/**
 * 端侧 ECDSA P-256 密钥提供器（按 hostId 严格隔离，避免多电脑串台）：
 * - 安全上下文（HTTPS / localhost / 127.0.0.1）使用 WebCrypto (`extractable: false`) 存 IndexedDB；
 * - 纯 HTTP 局域网 IP 无 `crypto.subtle` 时，按需动态导入 `@noble/curves` 执行真 P-256 签名。
 */
export class WebCryptoKeyProvider implements IKeyProvider {
  private readonly recordKey: string;
  private readonly nobleStorageKey: string;
  private readonly isScoped: boolean;

  constructor(hostId?: string) {
    this.isScoped = Boolean(hostId);
    this.recordKey = hostId ? `host:${hostId}` : LEGACY_RECORD_KEY;
    this.nobleStorageKey = hostId ? `${LEGACY_NOBLE_KEY}:${hostId}` : LEGACY_NOBLE_KEY;
  }

  /**
   * 将单机历史密钥 (`primary` / `pocket-agent:p256-fallback`) 迁移到当前 hostId 命名空间。
   */
  async migrateFromLegacyIfMissing(): Promise<boolean> {
    if (!this.isScoped) return false;
    if (!isWebCryptoAvailable()) {
      if (readNobleRecord(this.nobleStorageKey)) return false;
      const legacy = readNobleRecord(LEGACY_NOBLE_KEY);
      if (!legacy) return false;
      localStorage.setItem(this.nobleStorageKey, JSON.stringify(legacy));
      return true;
    }

    const existing = await readRecord(this.recordKey);
    if (existing?.privateKey) return false;
    const legacy = await readRecord(LEGACY_RECORD_KEY);
    if (!legacy?.privateKey) return false;
    await writeRecord(this.recordKey, legacy);
    return true;
  }

  async hasKey(): Promise<boolean> {
    if (!isWebCryptoAvailable()) {
      return readNobleRecord(this.nobleStorageKey) !== null;
    }
    const record = await readRecord(this.recordKey);
    return Boolean(record?.privateKey && record?.publicKeySpki);
  }

  async generateKeyPair(): Promise<GeneratedKeyInfo> {
    if (!isWebCryptoAvailable()) {
      const { p256, sha256 } = await loadNobleP256();
      const { secretKey } = p256.keygen();
      const uncompressed = p256.getPublicKey(secretKey, false);
      const spki = new Uint8Array(P256_SPKI_PREFIX.length + uncompressed.length);
      spki.set(P256_SPKI_PREFIX, 0);
      spki.set(uncompressed, P256_SPKI_PREFIX.length);

      const publicKeySpki = uint8ToBase64(spki);
      const fpBytes = sha256(spki).slice(0, 8);
      const fpHex = Array.from(fpBytes, (b) => b.toString(16).padStart(2, '0')).join('');
      const fingerprint = fpHex.match(/.{1,4}/g)?.join(' ') ?? fpHex;

      const record: StoredNobleKeyRecord = {
        secretKeyBase64: uint8ToBase64(secretKey),
        publicKeySpki,
        fingerprint,
      };
      localStorage.setItem(this.nobleStorageKey, JSON.stringify(record));

      return {
        publicKeySpki,
        sigFormat: 'ieee-p1363',
        fingerprint,
      };
    }

    // Private key is non-extractable (cannot be read by JS)
    const keyPair = await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );

    const spkiBuf = await crypto.subtle.exportKey('spki', keyPair.publicKey);
    const publicKeySpki = arrayBufferToBase64(spkiBuf);
    const fingerprint = await computeFingerprintFromSpki(spkiBuf);

    await writeRecord(this.recordKey, {
      privateKey: keyPair.privateKey,
      publicKey: keyPair.publicKey,
      publicKeySpki,
      fingerprint,
    });

    return {
      publicKeySpki,
      sigFormat: 'ieee-p1363',
      fingerprint,
    };
  }

  async sign(nonce: string): Promise<SignedChallenge> {
    if (!isWebCryptoAvailable()) {
      const record = readNobleRecord(this.nobleStorageKey);
      if (!record) {
        throw new Error('No local P-256 fallback keypair found');
      }
      const { p256 } = await loadNobleP256();
      const secretKey = base64ToUint8(record.secretKeyBase64);
      const data = new TextEncoder().encode(nonce);
      const sigBytes = p256.sign(data, secretKey, { prehash: true });

      return {
        signature: uint8ToBase64(sigBytes),
        sigFormat: 'ieee-p1363',
      };
    }

    const record = await readRecord(this.recordKey);
    if (!record) {
      throw new Error('No local private key found in IndexedDB');
    }

    const data = new TextEncoder().encode(nonce);
    const sigBuf = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      record.privateKey,
      data,
    );

    return {
      signature: arrayBufferToBase64(sigBuf),
      sigFormat: 'ieee-p1363',
    };
  }

  async getFingerprint(): Promise<string | null> {
    if (!isWebCryptoAvailable()) {
      return readNobleRecord(this.nobleStorageKey)?.fingerprint ?? null;
    }
    const record = await readRecord(this.recordKey);
    return record?.fingerprint ?? null;
  }

  async clear(): Promise<void> {
    localStorage.removeItem(this.nobleStorageKey);
    if (!isWebCryptoAvailable()) return;
    await deleteRecord(this.recordKey);
  }
}
