import {
  AiDecryptError,
  AiSecretsKeyError,
  decryptSecret,
  encryptSecret,
  parseSecretsKey,
} from './ai-crypto';

const KEY = Buffer.alloc(32, 7).toString('base64');
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');
const SECRET = 'sk-abcdefghijkl1234';

describe('ai-crypto', () => {
  it('round-trips a secret', () => {
    expect(decryptSecret(encryptSecret(SECRET, KEY), KEY)).toBe(SECRET);
  });

  it('does not store the plaintext', () => {
    const stored = encryptSecret(SECRET, KEY);
    expect(stored).not.toContain(SECRET);
    expect(Buffer.from(stored.split('.')[3], 'base64').toString()).not.toBe(
      SECRET,
    );
  });

  it('uses a fresh IV per call', () => {
    const a = encryptSecret(SECRET, KEY);
    const b = encryptSecret(SECRET, KEY);
    expect(a.split('.')[1]).not.toBe(b.split('.')[1]);
    expect(a).not.toBe(b);
  });

  it('rejects a tampered ciphertext', () => {
    const [version, iv, tag, ciphertext] = encryptSecret(SECRET, KEY).split(
      '.',
    );
    const bytes = Buffer.from(ciphertext, 'base64');
    bytes[0] ^= 0xff;
    const tampered = [version, iv, tag, bytes.toString('base64')].join('.');
    expect(() => decryptSecret(tampered, KEY)).toThrow(AiDecryptError);
  });

  it('rejects a tampered auth tag', () => {
    const [version, iv, tag, ciphertext] = encryptSecret(SECRET, KEY).split(
      '.',
    );
    const bytes = Buffer.from(tag, 'base64');
    bytes[0] ^= 0xff;
    const tampered = [version, iv, bytes.toString('base64'), ciphertext].join(
      '.',
    );
    expect(() => decryptSecret(tampered, KEY)).toThrow(AiDecryptError);
  });

  it('rejects a ciphertext made with another key', () => {
    expect(() => decryptSecret(encryptSecret(SECRET, OTHER_KEY), KEY)).toThrow(
      AiDecryptError,
    );
  });

  it.each(['', 'nonsense', 'v2.a.b.c', 'v1.a.b', 'v1.a.b.c.d'])(
    'rejects the malformed payload %j',
    (payload) => {
      expect(() => decryptSecret(payload, KEY)).toThrow(AiDecryptError);
    },
  );

  it('fails clearly when the key is missing', () => {
    expect(() => encryptSecret(SECRET, undefined)).toThrow(AiSecretsKeyError);
    expect(() => encryptSecret(SECRET, '')).toThrow(
      'AI_SECRETS_KEY is not set',
    );
    expect(() => decryptSecret('v1.a.b.c', undefined)).toThrow(
      AiSecretsKeyError,
    );
  });

  it.each([
    ['too short', Buffer.alloc(16, 1).toString('base64')],
    ['too long', Buffer.alloc(33, 1).toString('base64')],
    ['not base64', '!'.repeat(44)],
  ])('rejects a malformed key: %s', (_label, key) => {
    expect(() => parseSecretsKey(key)).toThrow('must be 32 bytes');
  });

  it('accepts a valid key', () => {
    expect(parseSecretsKey(KEY)).toHaveLength(32);
  });
});
