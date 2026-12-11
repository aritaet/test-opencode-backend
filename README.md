# test-opencode-backend — Phone-Number Auth Backend (OTP + optional password)

Identifier-first authentication backend: users sign in with an **Iranian mobile number**
(`09XXXXXXXXX`, 11 digits) via a 5-digit OTP, and may optionally set a password for future logins.

**Backend-only.** No frontend screens or components are included — API routes only, plus a
Swagger UI docs page served from a standalone HTML route handler (assets loaded from CDN).

## Stack

- Next.js 15 App Router (route handlers only) + TypeScript
- PostgreSQL via Prisma
- Redis (ioredis v5) for sessions, OTP codes, rate limiting
- Argon2id password hashing (`argon2` npm package, OWASP parameters)
- Vitest for unit tests

## Requirements

- Node.js >= 20
- A running PostgreSQL instance
- A running Redis instance

## Setup

```bash
npm install
cp .env.example .env        # then edit DATABASE_URL / REDIS_URL
npx prisma generate         # regenerate Prisma client
npx prisma migrate deploy   # apply migrations (creates tables)
```

## Run

```bash
npm run dev     # http://localhost:3000
npm run build && npm start   # production
```

- Interactive API docs (Swagger UI): **http://localhost:3000/docs**
- Raw OpenAPI spec: **http://localhost:3000/api/openapi.json**

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Dev server on port 3000 |
| `npm run build` | Production build |
| `npm start` | Serve production build |
| `npm test` | Run Vitest unit tests |
| `npx prisma migrate deploy` | Apply DB migrations |

## API endpoints

All responses are JSON: `{ ok: true, ... }` on success and
`{ ok: false, error: { code, message, retryAfterSeconds? } }` on failure. Errors are generic
(no user/account enumeration); phones in logs/responses are masked (`0912***4567`).

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/identify` | Check whether a phone is registered / needs OTP (CSRF-protected) |
| `POST` | `/api/auth/otp/request` | Send 5-digit OTP by SMS (per-phone/IP rate limits, resend cooldown) |
| `POST` | `/api/auth/otp/verify` | Verify code → creates session; grants password-reset permission on first login |
| `POST` | `/api/auth/password/login` | Login with phone + password (lockout + timing equalization) |
| `POST` | `/api/auth/password/set` | Set/change password while authenticated |
| `POST` | `/api/auth/password/reset` | Reset password using one-time session-bound permission flag |
| `GET` | `/api/auth/session` | Current session state with sliding TTL refresh (poll-friendly; returns 200 even when anonymous) |
| `POST` | `/api/auth/logout` | Destroy session, clear cookie (idempotent) |
| `GET` | `/docs` | Swagger UI (CDN assets) |
| `GET` | `/api/openapi.json` | OpenAPI 3 spec |

Full request/response schemas: see `/api/openapi.json`.

## Redis keys & TTLs

| Key | Type | TTL / notes |
| --- | --- | --- |
| `session:<id>` | hash (`userId`, `createdAt`, `ip`, `ua`) | Sliding: refreshed on each activity to `SESSION_SLIDING_DAYS` (30d); hard cap 90d via `createdAt` (Lua-atomic) |
| `user:sessions:<userId>` | set of session ids | Kept in sync with session hash lifecycle; used for "logout all" / revoke |
| `auth:reset:<sessionId>` | string | Single-use flag granting password-reset permission, `RESET_FLAG_TTL_SECONDS` (10 min), consumed atomically via GETDEL Lua |
| `otp:code:<phone>` | hash (`code`, `attempts`) | `OTP_TTL_SECONDS` (180s); max 3 verification attempts |
| `otp:cooldown:<phone>` | string | Resend cooldown, `OTP_RESEND_COOLDOWN_SECONDS` (120s) |
| `otp:rl:phone:<phone>` / `...:day`, `otp:rl:ip:<ip>`, `identify:rl:*`, `login:rl:ip:<ip>` | counters | Fixed-window limits (Lua INCR + PEXPIRE), windows 1h/day/10min/15min per config |

## Security measures

- Phone strictly validated: `^09\d{9}$` after trimming and folding Persian/Arabic-Indic digits — no other formats accepted.
- OTP codes are 5-digit CSPRNG (`crypto.randomInt`), stored only as Redis hashes with short TTL, max 3 attempts, resend cooldown.
- Passwords: Argon2id (19 MiB memory, timeCost 2, parallelism 1), policy = 8–128 chars + trivial denylist; non-existent users still run a dummy hash comparison (timing equalization).
- Sessions: opaque high-entropy cookies (`HttpOnly`, `Secure` outside localhost dev, `SameSite=Lax`); absolute 90-day cap enforced in Redis Lua on refresh.
- Rate limiting at every abuse-sensitive endpoint (per phone, per IP, per account) with honest `Retry-After`.
- CSRF: state-changing requests require an `X-CSRF-Token` header matching a per-request token; identical handling for invalid/missing tokens and unauthenticated POSTs.
- Login lockout after repeated failures within a window; generic error codes only (no account enumeration); phones masked in logs.

## SMS provider plug-in

`sms.service.ts` defines the `SmsService` interface (`sendOtp(phone, code)`). Selected by env:

- `SMS_PROVIDER=console` (default) — dev/test stub that simulates gateway latency and, when
  `SMS_DEV_LOG=true` **and** not production, logs the OTP (masked phone). Never logs in prod.
- Any other value selects a vendor implementation — plug in Kavenegar/SMS.ir/etc. by adding a
  class implementing `SmsService` and wiring it here.

## Tests

```bash
npm test
```

Unit tests (pure logic, no infra needed): phone normalization/validation/masking and password
policy + real Argon2id hash/verify round-trips (41 tests). Rate-limiting/session Redis flows are
integration-level by nature — run the app against a real Postgres+Redis to exercise them end-to-end.

## Project structure

```
src/
  lib/          config, phone utils, redis/db clients, http helpers, cookies, rate limiter, OpenAPI spec
  services/     sms (pluggable), session (Lua refresh/revoke), otp, password (Argon2id)
  app/api/auth/ route handlers (identify, otp/request, otp/verify, password/*, session, logout)
  app/docs/     Swagger UI HTML route handler (CDN assets)
prisma/         schema + migrations
tests/          Vitest unit tests
```
