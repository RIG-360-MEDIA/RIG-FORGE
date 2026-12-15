// The database side of scripts/deploy-check.mjs (plan ST0.02.04, red-team RT-P0A-03/-15),
// separate so the integration test runs it against the CI Postgres as the read-only role.
// Reads in a READ ONLY transaction; returns statuses and times only.
//
// The sentinel row (prisma/manual/2026-12-15-forge-build-lock.sql) is a permanent,
// released row the checking role must be able to read. If RLS hides rows from the role
// (no policy), the sentinel is missing too, and deploy-decision refuses (fail closed).

export const SENTINEL_ID = 'deploy-check-sentinel'

/** @param {import('@prisma/client').PrismaClient} db */
export async function readDeployState(db) {
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    const runs = await tx.$queryRawUnsafe(`
      SELECT 'bylaws' AS kind, "startedAt", "heartbeatAt" FROM public."BylawsReindexRun" WHERE status::text = 'RUNNING'
      UNION ALL
      SELECT 'nas', "startedAt", "heartbeatAt" FROM public."NasReindexRun" WHERE status::text = 'RUNNING'`)
    const [{ present }] = await tx.$queryRawUnsafe(`SELECT to_regclass('public."ForgeBuildLock"') IS NOT NULL AS present`)
    if (!present) return { runs, locks: [], lockTable: { present: false, sentinelVisible: false } }
    const [{ n }] = await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM public."ForgeBuildLock" WHERE id = $1`, SENTINEL_ID)
    const locks = await tx.$queryRawUnsafe(
      `SELECT id, kind, holder, "startedAt", "heartbeatAt" FROM public."ForgeBuildLock" WHERE "releasedAt" IS NULL AND id <> $1`, SENTINEL_ID)
    return { runs, locks, lockTable: { present: true, sentinelVisible: Number(n) === 1 } }
  })
}
