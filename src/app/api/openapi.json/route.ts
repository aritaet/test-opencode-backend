import { NextResponse } from 'next/server';
import { openapiSpec } from '@/lib/openapi';

/** GET /api/openapi.json — the OpenAPI 3.0 document (consumed by Swagger UI at /docs). */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(openapiSpec);
}