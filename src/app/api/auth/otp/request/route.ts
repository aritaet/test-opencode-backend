import { NextResponse } from 'next/server';
import { normalizePhoneNumber, maskPhone } from '@/lib/phone';
import { requestOtp } from '@/services/otp.service';
import { recordAuthEvent } from '@/lib/db';
import { config } from '@/lib/config';
import { jsonError, jsonOk, parseJsonBody, getClientIp, getUserAgent, isAllowedOrigin } from '@/lib/http';

/**
 * POST /api/auth/otp/request
 * Sends a 5-digit OTP via the configured SMS provider.
 * Rate limits (per phone + per IP) and a resend cooldown are enforced in Redis atomically.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request)) return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');

  const body = await parseJsonBody<{ phone?: unknown }>(request);
  const phone = typeof body?.phone === 'string' ? normalizePhoneNumber(body.phone) : null;
  if (!phone) return jsonError(400, 'INVALID_PHONE', 'Invalid phone number.');

  const ip = getClientIp(request) ?? 'unknown';

  const result = await requestOtp(phone, ip);

  if (result.ok) {
    recordAuthEvent({ phoneMask: maskPhone(phone), type: 'OTP_REQUESTED', ip, userAgent: getUserAgent(request) });
    // NOTE: the OTP code itself is never logged in production; only via SMS_DEV_LOG console stub.
    return jsonOk({ ok: true, cooldownSeconds: config.otpResendCooldownSeconds });
  }

  if (result.reason === 'send_failed') {
    return jsonError(503, 'SEND_FAILED', 'Could not send the code. Please try again later.');
  }

  // rate_limited | cooldown — both surface as 429 with Retry-After + remaining seconds.
  return jsonError(
    429,
    result.reason === 'cooldown' ? 'COOLDOWN_ACTIVE' : 'RATE_LIMITED',
    'Too many requests. Please try again later.',
    result.retryAfterSeconds,
  );
}