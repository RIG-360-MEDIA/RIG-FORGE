/** The runs of one repeating job: how each ended, how long it worked, what it cost. Numbers only, nothing of what was said. */
import { costOfRuns } from './costs'
import type { Query } from './db'
import type { Person } from './passkeys'
import { outcomeOf, type Outcome } from './standing-outcome'
import { workTime } from './work-time'

const PAGE = 30
/** `tried-again`: it broke before it did anything, and the same turn was started once more. */
export interface RunLine { id: string; /** When it was due, and when it started. */ due: Date | null; at: Date; /** null: it is still open. */ outcome: Outcome | 'tried-again' | null; waits: boolean; steps: number; workedMs: number; rupees: number; /** Calls whose price nobody entered: the sum is then too small. */ noPrice: number; tokens: number }
export interface Runs { runs: RunLine[]; /** For the next page: give it back as `before`. */ older: string | null; limits: { rupees: number | null; minutes: number | null } }

/** null: there is no such repeating job of this person. */
export async function runsOf(q: Query, who: Person, scheduleId: string, before: string | null, now: Date): Promise<Runs | null> {
  const [s] = await q<{ mostMicros: bigint | null; mostMinutes: number | null }>(`SELECT "mostMicros","mostMinutes" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, who.orgId, who.userId, scheduleId)
  if (!s) return null
  const rows = await q<{ id: string; dueAt: Date | null; createdAt: Date; status: string; statusReason: string | null; outcome: string | null; steps: number }>(
    `SELECT j."id", j."dueAt", j."createdAt", j."status", j."statusReason", j."outcome", j."steps" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."scheduleId" = $3 AND j."parentJobId" IS NULL AND j."checkId" IS NULL
       AND ($4::text IS NULL OR (j."createdAt", j."id") < (SELECT b."createdAt", b."id" FROM "CoworkerJob" b WHERE b."organizationId" = $1 AND b."scheduleId" = $3 AND b."id" = $4)) ORDER BY j."createdAt" DESC, j."id" DESC LIMIT ${PAGE + 1}`,
    who.orgId, who.userId, scheduleId, before)
  const page = rows.slice(0, PAGE)
  const ids = page.map((r) => r.id)
  const [worked, cost] = [await workTime(q, who.orgId, ids, now), await costOfRuns(q, who.orgId, ids)]
  return {
    limits: { rupees: s.mostMicros === null ? null : Number(s.mostMicros) / 1_000_000, minutes: s.mostMinutes }, older: rows.length > PAGE ? page.at(-1)!.id : null,
    runs: page.map((r) => {
      const c = cost.get(r.id)
      return { id: r.id, due: r.dueAt, at: r.createdAt, outcome: r.outcome === 'tried-again' ? 'tried-again' as const : outcomeOf(r), waits: r.status === 'waiting', steps: r.steps, workedMs: worked.get(r.id) ?? 0, rupees: c?.rupees ?? 0, noPrice: c?.noPrice ?? 0, tokens: (c?.tokensIn ?? 0) + (c?.tokensOut ?? 0) }
    }),
  }
}
