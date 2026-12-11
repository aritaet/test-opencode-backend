import { NextResponse } from 'next/server';
import { hashPassword, checkPasswordPolicy } from '@/services/password.service';
import { loadAndRefreshSession, consumeResetPermission, invalidateUserSessionsExcept } from '@/services/session.service';
import { readSessionIdFromRequest } from '@/lib/cookies';
import { getDb, recordAuthEvent } from '@/lib/db';
import { jsonError, jsonOk, parseJsonBody, isAllowedOrigin } from '@/lib/http';

/**
 * POST /api/auth/password/reset
 * Requires a session that carries the one-time RESET_PASSWORD permission flag
 * (granted by otp/verify with purpose=RESET_PASSWORD). The flag is consumed atomically.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request)) return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');

  const sessionId = readSessionIdFromRequest(request);
  if (!sessionId) return jsonError(401, 'NO_SESSION', 'Not authenticated.');

  const session = await loadAndRefreshSession(sessionId);
  if (!session) return jsonError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');

  // Atomic GET+DEL — the flag can only ever be used once.
  const permitted = await consumeResetPermission(sessionId);
  if (!permitted) {
    return jsonError(403, 'NO_RESET_PERMISSION', 'Verify your identity again to reset the password.');
  }

  const body = await parseJsonBody<{ newPassword?: unknown }>(request);
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : null;
  if (newPassword === null) return jsonError(400, 'INVALID_PASSWORD', 'Invalid password.');

  const policy = checkPasswordPolicy(newPassword);
  if (!policy.ok) {
    // Flag already consumed → client must redo OTP verification with purpose=RESET_PASSWORD.
    return jsonError(400, 'WEAK_PASSWORD', policyReasonMessage(policy.reason));
  }

  const db = getDb();
  const user = await db.user.findUnique({ where: { id: session.userId }, select: { id: true } });
  if (!user) return jsonError(401, 'NO_SESSION', 'Not authenticated.');

  const hash = await hashPassword(newPassword);
  await db.user.update({ where: { id: user.id }, data: { passwordHash: hash, passwordSetAt: new Date() } });

  const destroyed = await invalidateUserSessionsExcept(user.id, sessionId); // keep this session alive, kill the rest
  recordAuthEvent({ userId: user.id, type: 'PASSWORD_RESET' });

  return jsonOk({ otherSessionsInvalidated: destroyed });
}

function policyReasonMessage(reason: string | undefined): string {
  switch (reason) {
    case 'too_short': return 'Password must be at least 8 characters.';
    case 'too_long': return 'Password is too long.';
    case 'common_password': return 'This password is too common. Please choose another one.';
    default: return 'Invalid password.';
  }
}