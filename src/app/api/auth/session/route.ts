import { NextResponse } from 'next/server';
import { loadAndRefreshSession, destroySession } from '@/services/session.service';
import { readSessionIdFromRequest } from '@/lib/cookies';
import { getDb } from '@/lib/db';
import { jsonOk } from '@/lib/http';

/**
 * GET /api/auth/session
 * Reports the current session state with a sliding TTL refresh.
 * 200 with `authenticated: false` when no cookie is present (poll-friendly);
 * an invalid/expired cookie destroys it and reports authenticated:false as well.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const sessionId = readSessionIdFromRequest(request);
  if (!sessionId) return jsonOk({ ok: true, authenticated: false, userId: null, hasPassword: false });

  // Sliding refresh happens inside loadAndRefreshSession (Lua).
  const session = await loadAndRefreshSession(sessionId);
  if (!session) {
    void destroySession(sessionId); // best-effort index cleanup
    return jsonOk({ ok: true, authenticated: false, userId: null, hasPassword: false });
  }

  const db = getDb();
  const user = await db.user.findUnique({
    where: { id: session.userId },
    select: { id: true, passwordHash: true },
  });

  if (!user) {
    // Account deleted — kill the dangling session.
    await destroySession(sessionId);
    return jsonOk({ ok: true, authenticated: false, userId: null, hasPassword: false });
  }

  return jsonOk({ ok: true, authenticated: true, userId: user.id, hasPassword: Boolean(user.passwordHash) });
}