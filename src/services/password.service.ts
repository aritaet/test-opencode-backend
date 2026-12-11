import crypto from 'node:crypto';
import * as argon2 from 'argon2';

/** OWASP-aligned Argon2id parameters required by spec (memory 19 MiB, iterations 2, parallelism 1). */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19 * 1024, // KiB → 19 MiB
  timeCost: 2,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Small built-in denylist of trivially common passwords (spec: reject only these). */
const DENYLIST = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  '11111111',
  '12345678a',
  'abc12345',
]);

export interface PasswordCheck {
  ok: boolean;
  reason?: string; // short, non-revealing code shown to the user
}

/** Validate against the password policy: length only + trivial denylist. */
export function checkPasswordPolicy(password: unknown): PasswordCheck {
  if (typeof password !== 'string') return { ok: false, reason: 'invalid_type' };
  if (password.length < PASSWORD_MIN_LENGTH) return { ok: false, reason: 'too_short' };
  if (password.length > PASSWORD_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  if (DENYLIST.has(password.toLowerCase())) return { ok: false, reason: 'common_password' };
  return { ok: true };
}

/** Hash with Argon2id per spec parameters. */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

let dummyHashPromise: Promise<string> | null = null;

/**
 * Precomputed hash of a random secret, verified for unknown users / missing-password
 * accounts to equalize response time (timing-equalization defence).
 */
export function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = argon2
      .hash(crypto.randomUUID() + crypto.randomUUID(), ARGON2_OPTIONS);
  }
  return dummyHashPromise;
}

/** Verify a password against a stored hash; falls back to the dummy hash when there is no real one. */
export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  const hash = storedHash ?? (await getDummyHash());
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false; // malformed stored hash → treat as failure (never leak the error)
  }
}