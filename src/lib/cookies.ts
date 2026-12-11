import { NextResponse } from 'next/server';
import { config } from './config';

/** Build a Set-Cookie header value for the session cookie per spec attributes. */
export function setSessionCookie(res: NextResponse, sessionId: string): void {
  const parts = [
    `${config.sessionCookieName}=${sessionId}`,
    'HttpOnly',
    config.cookieSecure ? 'Secure' : '',
    'SameSite=Lax',
    'Path=/',
    // Sliding window: cookie lifetime mirrors the session TTL (refreshed on each use).
    `Max-Age=${config.sessionSlidingDays * 86400}`,
  ];
  res.headers.append('Set-Cookie', parts.filter(Boolean).join('; '));
}

/** Clear the session cookie (logout / invalidation). */
export function clearSessionCookie(res: NextResponse): void {
  const parts = [
    `${config.sessionCookieName}=`,
    'HttpOnly',
    config.cookieSecure ? 'Secure' : '',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  res.headers.append('Set-Cookie', parts.filter(Boolean).join('; '));
}

/** Read the raw session id from the request cookie header (no side effects). */
export function readSessionIdFromRequest(request: Request): string | null {
  const cookie = request.headers.get('cookie');
  if (!cookie) return null;
  for (const part of cookie.split(';')) {
    const [k, v] = part.split('=');
    if (k?.trim() === config.sessionCookieName && v) return decodeURIComponent(v.trim());
  }
  return null;
}