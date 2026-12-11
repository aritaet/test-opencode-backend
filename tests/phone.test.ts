import { describe, it, expect } from 'vitest';
import { normalizePhoneNumber, isValidPhoneNumber, maskPhone } from '../src/lib/phone';

describe('normalizePhoneNumber', () => {
  it('accepts a valid Latin-digit 09XXXXXXXXX number', () => {
    expect(normalizePhoneNumber('09121234567')).toBe('09121234567');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizePhoneNumber('  09121234567  ')).toBe('09121234567');
  });

  it('converts Persian digits to Latin', () => {
    expect(normalizePhoneNumber('۰۹۱۲۱۲۳۴۵۶۷')).toBe('09121234567');
  });

  it('converts Arabic-Indic digits to Latin', () => {
    expect(normalizePhoneNumber('٠٩١٢١٢٣٤٥٦٧')).toBe('09121234567');
  });

  it('handles mixed Persian/Latin input (trim + digit folding only)', () => {
    expect(normalizePhoneNumber('۰۹۱2۱۲34567')).toBe('09121234567');
  });

  it.each([
    ['+989121234567', 'country code prefix'],
    ['9121234567', 'missing leading zero'],
    ['0912123456', 'ten digits'],
    ['091212345678', 'twelve digits'],
    ['08121234567', 'wrong prefix'],
    ['09abc123456', 'contains letters'],
    ['09 12 12 34 56 7', 'spaces inside'],
    ['+98-912-123-4567', 'formatted with separators'],
  ])('rejects %s (%s)', (raw) => {
    expect(normalizePhoneNumber(raw)).toBeNull();
  });

  it.each([null, undefined, 0, 123, {}, []])('rejects non-string input %p', (raw) => {
    expect(normalizePhoneNumber(raw)).toBeNull();
  });
});

describe('isValidPhoneNumber', () => {
  it('mirrors normalize result as a boolean', () => {
    expect(isValidPhoneNumber('09121234567')).toBe(true);
    expect(isValidPhoneNumber('123')).toBe(false);
  });
});

describe('maskPhone', () => {
  it('keeps first 4 and last 4 digits', () => {
    expect(maskPhone('09121234567')).toBe('0912***4567');
  });

  it('masks short numbers entirely', () => {
    expect(maskPhone('123')).toBe('***');
  });

  it('strips non-digits before masking', () => {
    expect(maskPhone('0*9-*1*2-34567')).toBe('0912***4567');
  });
});