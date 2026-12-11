/**
 * Central typed configuration — every value is env-configurable with spec defaults.
 * One place to read/validate process.env; everything else imports from here.
 */

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Env ${name} must be a positive integer, got "${raw}"`);
  }
  return n;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw.toLowerCase() === 'true' || raw === '1';
}

function str(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export const config = {
  databaseUrl: str('DATABASE_URL', ''),
  redisUrl: str('REDIS_URL', 'redis://127.0.0.1:6379'),

  smsProvider: str('SMS_PROVIDER', 'console'),
  /** Logging the OTP is allowed ONLY in non-production with this flag (never in prod). */
  smsDevLog: bool('SMS_DEV_LOG', true),

  sessionCookieName: str('SESSION_COOKIE_NAME', 'auth_session'),
  cookieSecure: bool('COOKIE_SECURE', process.env.NODE_ENV === 'production'),

  otpTtlSeconds: int('OTP_TTL_SECONDS', 180),
  otpResendCooldownSeconds: int('OTP_RESEND_COOLDOWN_SECONDS', 120),
  otpMaxAttempts: int('OTP_MAX_ATTEMPTS', 3),
  otpPhoneLimitHour: int('OTP_PHONE_LIMIT_HOUR', 5),
  otpPhoneLimitDay: int('OTP_PHONE_LIMIT_DAY', 10),
  otpIpLimitHour: int('OTP_IP_LIMIT_HOUR', 20),

  identifyIpLimit: int('IDENTIFY_IP_LIMIT', 30), // per 10 min window
  identifyPhoneLimit: int('IDENTIFY_PHONE_LIMIT', 10), // per 10 min window

  loginFailThreshold: int('LOGIN_FAIL_THRESHOLD', 5),
  loginFailWindowSeconds: int('LOGIN_FAIL_WINDOW_SECONDS', 900), // 15 min
  loginIpLimit15Min: int('LOGIN_IP_LIMIT_15MIN', 30),

  sessionSlidingDays: int('SESSION_SLIDING_DAYS', 30),
  sessionMaxDays: int('SESSION_MAX_DAYS', 90),

  resetFlagTtlSeconds: int('RESET_FLAG_TTL_SECONDS', 600), // 10 min
} as const;

export type Config = typeof config;