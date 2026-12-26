/** Where ready recipes are kept: per firm and person. A coworker can only suggest one; it runs after the person kept it. */
import { z } from 'zod'

import { recipeFrom, recipeStep, stepWords, type DoneStep, type RecipeStep } from './browser-steps'
import type { CoworkerDb, Query } from './db'
import { appendRecord } from './record'
import { doneFromShown } from './shown-steps'
import type { ShownStep } from './step-words'

export interface Recipe { id: string; site: string; name: string; steps: RecipeStep[]; inputs: string[] }
export interface RecipeOwner { orgId: string; userId: string }
export interface ListedRecipe { id: string; site: string; name: string; steps: string[]; needs: string[]; kept: boolean; lastRun: string | null; lastStopped: string | null }
interface Row { id: string; site: string; name: string; steps: unknown; inputs: string[]; status: string; ranAt: Date | null; missedAt: Date | null }

const MOST_PER_PERSON = 100
const SUGGESTED_DAYS = 30
const steps = (raw: unknown): RecipeStep[] | null => { const p = z.array(recipeStep).safeParse(raw); return p.success ? p.data : null }

/** By turn, not by the clock: a server that puts its clock right goes back a little, and then "back" would stand before what it took back. */
const BY_TURN = `substring(a."requestKey" from '^t([0-9]+)c')::int NULLS LAST, substring(a."requestKey" from '^t[0-9]+c([0-9]+)')::int NULLS LAST, a."createdAt", a."id"`

export class Recipes {
  constructor(private readonly d: { db: CoworkerDb; now?: () => Date }) {}
  private get now(): Date { return (this.d.now ?? (() => new Date()))() }

  /** Written from the job's own finished steps. It waits for the person. */
  async suggest(w: RecipeOwner & { jobId: string; actionId: string }, a: { name: string; changing: Readonly<Record<string, string>> }): Promise<{ ok: true; recipe: Recipe } | { ok: false; why: string }> {
    const showed = await this.d.db.tx((q) => shownOf(q, w))
    const rows = showed ? doneFromShown(showed) : await this.d.db.tx((q) => q<DoneStep>(
      `SELECT a."action", a."args", a."result" FROM "CoworkerAction" a JOIN "CoworkerJob" j ON j."organizationId" = a."organizationId" AND j."id" = a."jobId"
       WHERE a."organizationId" = $1 AND j."userId" = $2 AND a."jobId" = $3 AND a."tool" = 'site' AND a."status" = 'done' AND jsonb_typeof(a."result") = 'object' ORDER BY ${BY_TURN}`, w.orgId, w.userId, w.jobId))
    const got = recipeFrom(rows, a.changing)
    if (!got.ok) return got
    // The step's own number: a step done twice after a crash writes one recipe.
    const recipe: Recipe = { id: `r-${w.actionId.replace(/-/g, '').slice(0, 16)}`, site: got.site, name: a.name, steps: got.steps, inputs: got.inputs }
    return this.d.db.tx(async (q) => {
      const [n] = await q<{ n: bigint }>(`SELECT count(*) AS n FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" <> $3`, w.orgId, w.userId, recipe.id)
      if (Number(n?.n ?? 0) >= MOST_PER_PERSON) return { ok: false, why: 'too-many-recipes' }
      await q(
        `INSERT INTO "CoworkerRecipe" ("id","organizationId","userId","jobId","site","name","steps","inputs","status","createdAt")
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,'suggested',$9::timestamptz) ON CONFLICT ("id") DO NOTHING`,
        recipe.id, w.orgId, w.userId, w.jobId, recipe.site, recipe.name, JSON.stringify(recipe.steps), JSON.stringify(recipe.inputs), this.now.toISOString())
      return { ok: true, recipe }
    })
  }

  async list(w: RecipeOwner): Promise<ListedRecipe[]> {
    const rows = await this.d.db.tx((q) => q<Row>(`SELECT * FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "userId" = $2 ORDER BY "status" DESC, "site", "name", "id"`, w.orgId, w.userId))
    return rows.map((r) => ({ id: r.id, site: r.site, name: r.name, steps: stepWords(steps(r.steps) ?? []), needs: r.inputs, kept: r.status === 'kept', lastRun: r.ranAt?.toISOString() ?? null, lastStopped: r.missedAt?.toISOString() ?? null }))
  }

  /** Only the person's own click comes here. A kept recipe takes the place of an older one with the same name. */
  async decide(w: RecipeOwner, id: string, keep: boolean): Promise<boolean> {
    return this.d.db.tx(async (q) => {
      const [r] = await q<Row>(`SELECT * FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 FOR UPDATE`, w.orgId, w.userId, id)
      if (!r) return false
      if (keep) {
        await q(`DELETE FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "userId" = $2 AND "site" = $3 AND "name" = $4 AND "status" = 'kept' AND "id" <> $5`, w.orgId, w.userId, r.site, r.name, id)
        await q(`UPDATE "CoworkerRecipe" SET "status" = 'kept', "keptAt" = $4::timestamptz WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3 AND "status" = 'suggested'`, w.orgId, w.userId, id, this.now.toISOString())
      } else await q(`DELETE FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, w.orgId, w.userId, id)
      await appendRecord(q, { orgId: w.orgId, event: keep ? 'recipe-kept' : 'recipe-removed', actorId: w.userId, summary: `${keep ? 'Kept' : 'Removed'} the steps "${r.name}" for ${r.site}` }, this.now)
      return true
    })
  }

  /** `whole` false: it stopped because the page was another. */
  async ran(w: RecipeOwner, id: string, whole: boolean): Promise<void> {
    await this.d.db.tx((q) => q(
      `UPDATE "CoworkerRecipe" SET "ranAt" = CASE WHEN $4::boolean THEN $5::timestamptz ELSE "ranAt" END, "missedAt" = CASE WHEN $4::boolean THEN "missedAt" ELSE $5::timestamptz END
       WHERE "organizationId" = $1 AND "userId" = $2 AND "id" = $3`, w.orgId, w.userId, id, whole, this.now.toISOString()))
  }

  /** Suggestions nobody decided about go after a month. */
  async tidy(): Promise<void> {
    await this.d.db.tx((q) => q(`DELETE FROM "CoworkerRecipe" WHERE "status" = 'suggested' AND "createdAt" < $1::timestamptz`, new Date(this.now.getTime() - SUGGESTED_DAYS * 86_400_000).toISOString()))
  }
}

/** What the person showed on their computer, when this job was made from it. */
async function shownOf(q: Query, w: RecipeOwner & { jobId: string }): Promise<ShownStep[] | null> {
  const [r] = await q<{ steps: ShownStep[] }>(
    `SELECT s."steps" FROM "CoworkerJob" j JOIN "CoworkerShown" s ON s."organizationId" = j."organizationId" AND s."userId" = j."userId" AND j."skillId" = 'shown:' || s."id"
     WHERE j."organizationId" = $1 AND j."userId" = $2 AND j."id" = $3`, w.orgId, w.userId, w.jobId)
  return r?.steps ?? null
}

/** Kept recipes of this person only: all of one site, or one by its id. */
export async function keptRecipes(q: Query, w: RecipeOwner, by: { site: string } | { id: string }): Promise<Recipe[]> {
  const rows = await q<Row>(
    `SELECT * FROM "CoworkerRecipe" WHERE "organizationId" = $1 AND "userId" = $2 AND "status" = 'kept' AND ${'site' in by ? '"site"' : '"id"'} = $3 ORDER BY "name", "id" LIMIT 10`, w.orgId, w.userId, 'site' in by ? by.site : by.id)
  return rows.flatMap((r) => { const s = steps(r.steps); return s ? [{ id: r.id, site: r.site, name: r.name, steps: s, inputs: r.inputs }] : [] })
}
