import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = 'v1';

/** `AI_SECRETS_KEY` is missing or is not 32 base64 bytes. */
export class AiSecretsKeyError extends Error {
  constructor(reason: 'missing' | 'malformed') {
    super(
      reason === 'missing'
        ? 'AI_SECRETS_KEY is not set'
        : 'AI_SECRETS_KEY must be 32 bytes encoded as base64',
    );
    this.name = 'AiSecretsKeyError';
  }
}

/** A stored ciphertext is malformed, altered, or encrypted with another key. */
export class AiDecryptError extends Error {
  constructor() {
    super('Stored API key cannot be decrypted');
    this.name = 'AiDecryptError';
  }
}

/** Decode and validate `AI_SECRETS_KEY`. Buffer's base64 decoder never throws, hence the regex. */
export function parseSecretsKey(raw: string | undefined): Buffer {
  if (!raw) throw new AiSecretsKeyError('missing');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new AiSecretsKeyError('malformed');
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== KEY_BYTES) throw new AiSecretsKeyError('malformed');
  return key;
}

/** AES-256-GCM with a fresh IV per call, stored as `v1.<iv>.<tag>.<ciphertext>`. */
export function encryptSecret(
  plaintext: string,
  rawKey: string | undefined,
): string {
  const key = parseSecretsKey(rawKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64')))
    .join('.');
}

/** Throws rather than returning a wrong key: GCM authenticates the ciphertext. */
export function decryptSecret(
  payload: string,
  rawKey: string | undefined,
): string {
  const key = parseSecretsKey(rawKey);
  const [version, iv, tag, ciphertext, ...rest] = payload.split('.');
  if (version !== VERSION || !iv || !tag || !ciphertext || rest.length > 0) {
    throw new AiDecryptError();
  }
  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      key,
      Buffer.from(iv, 'base64'),
      { authTagLength: TAG_BYTES },
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new AiDecryptError();
  }
}
