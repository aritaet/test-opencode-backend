import { NextResponse } from 'next/server';
import { hashPassword, checkPasswordPolicy, verifyPassword } from '@/services/password.service';
import { loadAndRefreshSession, invalidateUserSessionsExcept } from '@/services/session.service';
import { readSessionIdFromRequest } from '@/lib/cookies';
import { getDb, recordAuthEvent } from '@/lib/db';
import { jsonError, jsonOk, parseJsonBody, isAllowedOrigin } from '@/lib/http';

/** Shared session gate for authenticated password endpoints. Returns the user row or a response. */
async function requireUserSession(request: Request): Promise<{ sessionId: string; userId: string; hasPassword: boolean } | NextResponse> {
  const sessionId = readSessionIdFromRequest(request);
  if (!sessionId) return jsonError(401, 'NO_SESSION', 'Not authenticated.');

  const session = await loadAndRefreshSession(sessionId);
  if (!session) return jsonError(401, 'SESSION_EXPIRED', 'Your session has expired. Please sign in again.');

  const db = getDb();
  const user = await db.user.findUnique({ where: { id: session.userId }, select: { id: true, passwordHash: true } });
  if (!user) return jsonError(401, 'NO_SESSION', 'Not authenticated.'); // account deleted → treat as anonymous

  return { sessionId, userId: user.id, hasPassword: !!user.passwordHash };
}

/**
 * POST /api/auth/password/set
 * First-time set (no password yet) or change (requires currentPassword).
 * On success all OTHER sessions are invalidated.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isAllowedOrigin(request)) return jsonError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');

  const auth = await requireUserSession(request);
  if (auth instanceof NextResponse) return auth;

  const body = await parseJsonBody<{ newPassword?: unknown; currentPassword?: unknown }>(request);
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : null;
  if (newPassword === null) return jsonError(400, 'INVALID_PASSWORD', 'Invalid password.');

  const policy = checkPasswordPolicy(newPassword);
  if (!policy.ok) return jsonError(400, 'WEAK_PASSWORD', policyMessage(policy.reason));

  const db = getDb();
  const user = await db.user.findUnique({ where: { id: auth.userId }, select: { passwordHash: true } });

  // Changing an existing password requires proving the current one.
  if (user?.passwordHash) {
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : null;
    if (current === null) return jsonError(400, 'CURRENT_PASSWORD_REQUIRED', 'Your current password is required to change it.');
    const valid = await verifyPassword(current, user.passwordHash);
    if (!valid) {
      recordAuthEvent({ userId: auth.userId, type: 'PASSWORD_CHANGE_FAILED' });
      return jsonError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect.');
    }
  }

  const hash = await hashPassword(newPassword);
  await db.user.update({ where: { id: auth.userId }, data: { passwordHash: hash, passwordSetAt: new Date() } });

  const destroyed = await invalidateUserSessionsExcept(auth.userId, auth.sessionId);
  recordAuthEvent({ userId: auth.userId, type: 'PASSWORD_SET' });

  return jsonOk({ otherSessionsInvalidated: destroyed });
}

function policyMessage(reason: string | undefined): string {
  switch (reason) {
    case 'too_short': return `Password must be at least 8 characters.`;
    case 'too_long': return 'Password is too long.';
    case 'common_password': return 'This password is too common. Please choose another one.';
    default: return 'Invalid password.';
  }
}