import crypto from 'node:crypto';
import type { SignatureFormat } from '@pocket-agent/shared';

function normalizeSpkiDer(publicKeySpki: string): Buffer {
  const cleaned = publicKeySpki
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');

  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    throw new Error('Invalid base64 SPKI public key');
  }

  const der = Buffer.from(cleaned, 'base64');
  if (der.length < 32 || der.length > 512) {
    throw new Error('Unexpected SPKI DER length');
  }
  return der;
}

export function createEcPublicKey(publicKeySpki: string): crypto.KeyObject {
  const der = normalizeSpkiDer(publicKeySpki);
  const keyObj = crypto.createPublicKey({
    key: der,
    format: 'der',
    type: 'spki',
  });

  if (keyObj.asymmetricKeyType !== 'ec') {
    throw new Error('Public key must be EC');
  }

  const details = keyObj.asymmetricKeyDetails;
  if (details?.namedCurve !== 'prime256v1') {
    throw new Error(`Unsupported EC curve: ${details?.namedCurve ?? 'unknown'}`);
  }

  return keyObj;
}

export function computeKeyFingerprint(publicKeySpki: string): string {
  const der = normalizeSpkiDer(publicKeySpki);
  // Validate key before computing fingerprint
  createEcPublicKey(publicKeySpki);
  const hashHex = crypto.createHash('sha256').update(der).digest('hex');
  const shortHex = hashHex.slice(0, 16);
  return shortHex.match(/.{1,4}/g)?.join(' ') ?? shortHex;
}

export function verifyEcdsaSignature(params: {
  publicKeySpki: string;
  sigFormat: SignatureFormat;
  nonce: string;
  signature: string;
}): boolean {
  try {
    const keyObj = createEcPublicKey(params.publicKeySpki);
    const sigBuf = Buffer.from(params.signature, 'base64');
    if (sigBuf.length === 0) {
      return false;
    }

    return crypto.verify(
      'sha256',
      Buffer.from(params.nonce, 'utf8'),
      {
        key: keyObj,
        dsaEncoding: params.sigFormat,
      },
      sigBuf,
    );
  } catch {
    return false;
  }
}
