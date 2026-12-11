import crypto from 'node:crypto';
import { getRedis } from '../lib/redis';
import { rateLimit, getCountAndTtl } from '../lib/rate-limit';
import { config } from '../lib/config';
import { getSmsService } from './sms.service';

export const CODE_REGEX = /^\d{5}$/;

function otpKey(phone: string): string {
  return `otp:code:${phone}`;
}
function cooldownKey(phone: string): string {
  return `otp:cooldown:${phone}`;
}

/** Generate a 5-digit code with CSPRNG. */
export function generateOtpCode(): string {
  return String(crypto.randomInt(0, 100_000)).padStart(5, '0');
}

export interface OtpRequestResult {
  ok: boolean;
  /** Seconds the client must wait before requesting again (set when limited/cooling down). */
  retryAfterSeconds?: number;
  reason?: 'rate_limited' | 'cooldown' | 'send_failed';
}

/** Verify-script result codes returned by Lua. */
const OTP_VERIFY_LUA = `
local stored = redis.call('HGET', KEYS[1], 'code')
if not stored then return -2 end -- expired or missing (never issued / TTL passed)
if stored == ARGV[1] then
  redis.call('DEL', KEYS[1]) -- single use: delete on success, atomic
  return 0
end
local attempts = tonumber(redis.call('HGET', KEYS[1], 'attempts') or '0') + 1
redis.call('HSET', KEYS[1], 'attempts', attempts)
if attempts >= tonumber(ARGV[2]) then
  redis.call('DEL', KEYS[1]) -- exhausted: code is dead
  return -3
end
return attempts -- wrong code but attempts remain; value = attempts used
`;

export type OtpVerifyOutcome =
  | { status: 'valid' }
  | { status: 'wrong_code'; attemptsUsed: number }
  | { status: 'attempts_exhausted' }
  | { status: 'expired_or_missing' };

export async function requestOtp(phone: string, ip: string): Promise<OtpRequestResult> {
  // Rate limits: per-phone (hour + day) and per-IP (hour). Anti SMS-pumping.
  const [phoneHour, phoneDay, ipHour] = await Promise.all([
    rateLimit(`otp:rl:phone:${phone}`, config.otpPhoneLimitHour, 3_600_000),
    rateLimit(`otp:rl:phone:${phone}:day`, config.otpPhoneLimitDay, 86_400_000),
    rateLimit(`otp:rl:ip:${ip}`, config.otpIpLimitHour, 3_600_000),
  ]);
  if (!phoneHour.allowed) return limited(phoneHour.resetInSeconds);
  if (!phoneDay.allowed) return limited(phoneDay.resetInSeconds);
  if (!ipHour.allowed) return limited(ipHour.resetInSeconds);

  // Resend cooldown: only one code per phone within the window.
  const cooldown = await getRedis().pttl(cooldownKey(phone));
  if (cooldown > 0) {
    return { ok: false, retryAfterSeconds: Math.ceil(cooldown / 1000), reason: 'cooldown' };
  }

  const code = generateOtpCode();
  const sms = getSmsService();

  try {
    await sms.sendOtp(phone, code);
  } catch (err) {
    // Send failed → release cooldown and any partial state, return generic error.
    await getRedis().del(otpKey(phone));
    console.error('[otp] SMS send failed:', err instanceof Error ? err.message : String(err));
    return { ok: false, reason: 'send_failed' };
  }

  // Store code as plain text (accepted decision), single-use, with attempts counter. TTL = OTP TTL.
  await getRedis()
    .multi([
      ['HSET', otpKey(phone), 'code', code, 'attempts', '0'],
      ['EXPIRE', otpKey(phone), config.otpTtlSeconds],
      ['SET', cooldownKey(phone), '1', 'EX', config.otpResendCooldownSeconds],
    ])
    .exec();

  return { ok: true };
}

function limited(resetInSeconds: number): OtpRequestResult {
  return { ok: false, retryAfterSeconds: resetInSeconds, reason: 'rate_limited' };
}

/** Atomic verify: expiry, attempt count, equality; delete on success/exhaustion. */
export async function verifyOtp(phone: string, code: string): Promise<OtpVerifyOutcome> {
  const res = (await getRedis().eval(
    OTP_VERIFY_LUA,
    1,
    otpKey(phone),
    code,
    String(config.otpMaxAttempts),
  )) as number;

  if (res === 0) return { status: 'valid' };
  if (res === -2) return { status: 'expired_or_missing' };
  if (res === -3) return { status: 'attempts_exhausted' };
  return { status: 'wrong_code', attemptsUsed: res };
}

/** Remaining cooldown in seconds (for UI resend countdown), 0 if none. */
export async function getOtpCooldownSeconds(phone: string): Promise<number> {
  const pttl = await getRedis().pttl(cooldownKey(phone));
  return pttl > 0 ? Math.ceil(pttl / 1000) : 0;
}

/** Remaining verification attempts for a live code, or null if no code exists. */
export async function getOtpAttemptsRemaining(phone: string): Promise<number | null> {
  const exists = await getRedis().exists(otpKey(phone));
  if (!exists) return null;
  const attemptsRaw = await getRedis().hget(otpKey(phone), 'attempts');
  const used = Number(attemptsRaw ?? 0);
  return Math.max(0, config.otpMaxAttempts - used);
}

export { getCountAndTtl };