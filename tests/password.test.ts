import { describe, it, expect } from 'vitest';
import argon2 from 'argon2';
import { checkPasswordPolicy, hashPassword, verifyPassword, PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from '../src/services/password.service';

describe('checkPasswordPolicy', () => {
  it('accepts a policy-compliant password', () => {
    expect(checkPasswordPolicy('Sup3rSecret!').ok).toBe(true);
  });

  it('rejects non-string input', () => {
    expect(checkPasswordPolicy(12345678).reason).toBe('invalid_type');
    expect(checkPasswordPolicy(null).reason).toBe('invalid_type');
  });

  it(`rejects shorter than ${PASSWORD_MIN_LENGTH} characters`, () => {
    expect(checkPasswordPolicy('a'.repeat(PASSWORD_MIN_LENGTH - 1)).reason).toBe('too_short');
  });

  it(`accepts exactly ${PASSWORD_MIN_LENGTH} characters`, () => {
    expect(checkPasswordPolicy('a'.repeat(PASSWORD_MIN_LENGTH)).ok).toBe(true);
  });

  it(`rejects longer than ${PASSWORD_MAX_LENGTH} characters`, () => {
    expect(checkPasswordPolicy('a'.repeat(PASSWORD_MAX_LENGTH + 1)).reason).toBe('too_long');
  });

  it('accepts exactly the maximum length', () => {
    expect(checkPasswordPolicy('a'.repeat(PASSWORD_MAX_LENGTH)).ok).toBe(true);
  });

  it.each(['12345678', 'password', 'PASSWORD', 'qwertyuiop', 'abc12345'])(
    'rejects denylisted password "%s" (case-insensitive)',
    (pw) => {
      expect(checkPasswordPolicy(pw).reason).toBe('common_password');
    },
  );

  it('allows a denylist-adjacent but distinct password', () => {
    expect(checkPasswordPolicy('123456789!').ok).toBe(true);
  });
});

describe('hashPassword / verifyPassword (Argon2id, real crypto)', () => {
  it('round-trips a correct password', async () => {
    const hash = await hashPassword('Sup3rSecret!');
    expect(await verifyPassword('Sup3rSecret!', hash)).toBe(true);
  });

  it('produces Argon2id-encoded hashes', async () => {
    const hash = await hashPassword('Sup3rSecret!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const hash = await hashPassword('Sup3rSecret!');
    expect(await verifyPassword('wrong-password-xx', hash)).toBe(false);
  });

  it('treats malformed stored hashes as failures (no crash, no leak)', async () => {
    expect(await verifyPassword('anything', 'not-a-valid-hash')).toBe(false);
  });

  it('returns false when there is no stored hash (dummy-hash path)', async () => {
    // No real user → verify against a random dummy hash; result must be false, not an error.
    expect(await verifyPassword('anything', null)).toBe(false);
  });

  it('verifies hashes produced by the argon2 reference library (format compatibility)', async () => {
    const hash = await argon2.hash('AnotherPass1!', { type: argon2.argon2id, memoryCost: 19 * 1024, timeCost: 2, parallelism: 1 });
    expect(await verifyPassword('AnotherPass1!', hash)).toBe(true);
  });
});