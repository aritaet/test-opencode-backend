import { NextResponse } from 'next/server';

/** Client IP (first XFF hop, falls back to socket address). */
export function getClientIp(request: Request): string | null {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim() || null;
  const real = request.headers.get('x-real-ip');
  if (real) return real.trim();
  return null; // Next dev sockets don't expose peer IP in Request
}

export function getUserAgent(request: Request): string | null {
  const ua = request.headers.get('user-agent');
  return ua ? ua.slice(0, 300) : null;
}

/**
 * CSRF Origin defence for state-changing endpoints:
 * the Origin header must be absent (curl/mobile clients) or match the Host.
 */
export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // same-origin GETs / non-browser clients — cookies still apply SameSite=Lax
  try {
    const url = new URL(origin);
    const host = request.headers.get('host') ?? request.url.split('/')[2];
    return url.host === host;
  } catch {
    return false;
  }
}

export interface ApiErrorBody {
  ok: false;
  error: { code: string; message: string; retryAfterSeconds?: number };
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  retryAfterSeconds?: number,
): NextResponse {
  const body: ApiErrorBody = { ok: false, error: { code, message } };
  if (retryAfterSeconds !== undefined) body.error.retryAfterSeconds = retryAfterSeconds;
  return NextResponse.json(body, { status, headers: retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : undefined });
}

export function jsonOk(data: Record<string, unknown> = {}, init?: ResponseInit): NextResponse {
  return NextResponse.json({ ok: true, ...data }, init);
}

/** Parse the JSON body; returns null when unparseable/missing. Never trusts extra keys implicitly. */
export async function parseJsonBody<T>(request: Request): Promise<T | null> {
  try {
    const body = await request.json();
    return typeof body === 'object' && body !== null ? (body as T) : null;
  } catch {
    return null;
  }
}

/** Open-redirect protection: `next` must be a same-site relative path. */
export function sanitizeNext(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  if (!raw.startsWith('/')) return null; // reject protocol-relative and absolute URLs
  if (raw.startsWith('//') || raw.startsWith('/\\')) return null;
  if (/[\\\r\n\t]/.test(raw)) return null;
  return raw;
}