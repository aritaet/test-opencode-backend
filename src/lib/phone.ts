/**
 * Phone number normalization + validation.
 * Shared by client and server — the ONLY accepted format is 09XXXXXXXXX (11 digits).
 */

const PHONE_REGEX = /^09\d{9}$/;

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'; // ۰-۹
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'; // ٠-٩

/** Trim whitespace and convert Persian/Arabic-Indic digits to Latin. No other transformation. */
export function normalizePhoneNumber(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  let out = '';
  for (const ch of value) {
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    const aIdx = ARABIC_INDIC_DIGITS.indexOf(ch);
    out += pIdx !== -1 ? String(pIdx) : aIdx !== -1 ? String(aIdx) : ch;
  }
  value = out;
  return PHONE_REGEX.test(value) ? value : null;
}

/** True only if the raw input normalizes to exactly /^09\d{9}$/. */
export function isValidPhoneNumber(raw: unknown): boolean {
  return normalizePhoneNumber(raw) !== null;
}

/** Masked phone for logs/responses: keep first 4 and last 4 digits, e.g. 0912***6789. */
export function maskPhone(phone: string): string {
  const clean = String(phone).replace(/\D/g, '');
  if (clean.length < 8) return '***';
  return `${clean.slice(0, 4)}***${clean.slice(-4)}`;
}