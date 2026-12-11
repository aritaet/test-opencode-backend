import { NextResponse } from 'next/server';
import { loadAndRefreshSession, destroySession } from '@/services/session.service';
import { readSessionIdFromRequest, clearSessionCookie } from '@/lib/cookies';
import { recordAuthEvent } from '@/lib/db';
import { jsonOk } from '@/lib/http';

/**
 * POST /api/auth/logout
 * Destroys the current session (if any) and clears the cookie. Idempotent:
 * logging out without a session still returns 200 ok:true.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const sessionId = readSessionIdFromRequest(request);

  if (sessionId) {
    const session = await loadAndRefreshSession(sessionId).catch(() => null);
    await destroySession(sessionId); // best-effort; already gone → no-op
    recordAuthEvent({
      userId: session?.userId ?? null,
      type: 'SESSION_INVALIDATED',
      ip: session?.ip ?? null,
      userAgent: session?.ua ?? null,
    });
  }

  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res);
  return res;
}