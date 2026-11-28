/**
 * Direct access to the sandbox database, for seeding fixtures and for checks
 * the API cannot show (organizationId stamps, append-only history, guards).
 * Uses a plain PrismaClient, so NOTHING here is company-scoped: always filter
 * by organizationId yourself.
 */
import { PrismaClient } from '@prisma/client'

import { assertSafeTarget, sandboxDatabaseUrl } from './env'

let client: PrismaClient | null = null

export function db(): PrismaClient {
  if (!client) {
    assertSafeTarget()
    client = new PrismaClient({ datasources: { db: { url: sandboxDatabaseUrl() } } })
  }
  return client
}

export async function closeDb(): Promise<void> {
  if (client) await client.$disconnect()
  client = null
}
