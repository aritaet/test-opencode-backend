import { NextResponse } from 'next/server';
import { normalizePhoneNumber, maskPhone } from '@/lib/phone';
import { verifyOtp, CODE_REGEX, getOtpAttemptsRemaining } from '@/services/otp.service';
import { createSession, grantResetPermission } from '@/services/session.service';
import { setSessionCookie } from '@/lib/cookies';
import { getDb, recordAuthEvent } from '@/lib/db';
import { jsonError, jsonOk, parseJsonBody, getClientIp, getUserAgent, isAllowedOrigin } from '@/lib/http';

/**
 * POST /api/auth/otp/verify
 * Atomically verifies the OTP (single-use, Lua script) and issues a session cookie.
 * purpose=RESET_PASSWORD grants the one-time password-reset permission instead of a plain login.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request)) return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');

  const body = await parseJsonBody<{ phone?: unknown; code?: unknown; purpose?: unknown }>(request);
  const phone = typeof body?.phone === 'string' ? normalizePhoneNumber(body.phone) : null;
  if (!phone) return jsonError(400, 'INVALID_PHONE', 'Invalid phone number.');

  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  if (!CODE_REGEX.test(code)) return jsonError(400, 'INVALID_CODE', 'Invalid verification code format.');

  let purpose: 'LOGIN' | 'RESET_PASSWORD' = 'LOGIN';
  if (body?.purpose !== undefined) {
    if (body.purpose !== 'LOGIN' && body.purpose !== 'RESET_PASSWORD') {
      return jsonError(400, 'INVALID_PURPOSE', 'Invalid purpose.');
    }
    purpose = body.purpose;
  }

  const outcome = await verifyOtp(phone, code);
  const ip = getClientIp(request);
  const ua = getUserAgent(request);

  if (outcome.status === 'expired_or_missing' || outcome.status === 'attempts_exhausted') {
    recordAuthEvent({ phoneMask: maskPhone(phone), type: 'OTP_VERIFY_FAILED', ip, userAgent: ua });
    return jsonError(410, 'OTP_EXPIRED', 'This code is no longer valid. Please request a new one.');
  }

  if (outcome.status === 'wrong_code') {
    const remaining = await getOtpAttemptsRemaining(phone);
    recordAuthEvent({ phoneMask: maskPhone(phone), type: 'OTP_VERIFY_FAILED', ip, userAgent: ua });
    return NextResponse.json(
      { ok: false, error: { code: 'INVALID_OTP', message: 'Incorrect verification code.', attemptsRemaining: remaining ?? null } },
      { status: 401 },
    );
  }

  // ---- outcome.status === 'valid' — the code is already deleted (single use) ----
  const db = getDb();
  const user = await db.user.findUnique({ where: { phoneNumber: phone }, select: { id: true, passwordHash: true } });
  if (!user) {
    // Verified OTP but account gone — generic failure, no existence hint beyond what identify already exposes.
    return jsonError(400, 'UNKNOWN_PHONE', 'No account found for this number.');
  }

  const session = await createSession(user.id, { ip, ua });
  if (purpose === 'RESET_PASSWORD') await grantResetPermission(session.sessionId);

  recordAuthEvent({ userId: user.id, phoneMask: maskPhone(phone), type: 'OTP_VERIFIED', ip, userAgent: ua });

  const res = jsonOk({
    authenticated: true,
    canResetPassword: purpose === 'RESET_PASSWORD',
    phoneMasked: maskPhone(phone),
    hasPassword: !!user.passwordHash,
  });
  setSessionCookie(res, session.sessionId);
  return res;
}