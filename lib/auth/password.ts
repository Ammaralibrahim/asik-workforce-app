import crypto from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';

const SALT_BYTES = 16;
const HASH_CONFIG = {
  t: 2,
  m: 65536,
  p: 1,
  dkLen: 32,
};

/**
 * Hashes a password with Argon2id using a cryptographically random 16-byte salt.
 * Format: argon2id$t=2,m=65536,p=1$<saltHex>$<hashHex>
 */
export function hashPasswordArgon2id(password: string): string {
  const salt = crypto.randomBytes(SALT_BYTES);
  const derived = argon2id(new TextEncoder().encode(password), salt, HASH_CONFIG);
  return `argon2id$t=${HASH_CONFIG.t},m=${HASH_CONFIG.m},p=${HASH_CONFIG.p}$${Buffer.from(
    salt
  ).toString('hex')}$${Buffer.from(derived).toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored Argon2id hash in constant time.
 */
export function verifyPasswordArgon2id(password: string, storedHash: string): boolean {
  try {
    const parts = storedHash.split('$');
    if (parts.length !== 4 || parts[0] !== 'argon2id') return false;

    const paramPairs = Object.fromEntries(
      parts[1].split(',').map((kv) => {
        const [k, v] = kv.split('=');
        return [k, Number(v)];
      })
    );

    const salt = Buffer.from(parts[2], 'hex');
    const expected = Buffer.from(parts[3], 'hex');
    if (salt.length < 8 || expected.length === 0) return false;

    const derived = argon2id(new TextEncoder().encode(password), salt, {
      t: paramPairs.t || HASH_CONFIG.t,
      m: paramPairs.m || HASH_CONFIG.m,
      p: paramPairs.p || HASH_CONFIG.p,
      dkLen: expected.length,
    });

    const derivedBuf = Buffer.from(derived);
    if (derivedBuf.length !== expected.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expected);
  } catch {
    return false;
  }
}
