import { PrismaClient } from '@prisma/client';

/** Lazy singleton — instantiated on first use. */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function getDb(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = new PrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    });
  }
  return globalForPrisma.prisma;
}

export interface AuthEventInput {
  userId?: string | null;
  phoneMask?: string | null;
  type: string;
  ip?: string | null;
  userAgent?: string | null;
}

/** Fire-and-forget audit write — never blocks or fails the auth response. */
export function recordAuthEvent(input: AuthEventInput): void {
  if (!process.env.DATABASE_URL) return; // no DB configured (unit tests, demo runs) → skip silently
  getDb()
    .authEvent.create({ data: input })
    .catch((err) => console.error('[audit] failed to write event:', err?.message));
}