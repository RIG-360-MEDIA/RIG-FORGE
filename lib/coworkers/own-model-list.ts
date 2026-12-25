/**
 * Puts our own models on RIG's list for every firm. The worker does it at its start, because only the worker reaches them:
 * what stands in its settings is on the list, with the address as it is now. Whether a model is on, and which one takes over
 * for it, is RIG's to say afterwards, and stays as it was said.
 */
import type { CoworkerDb } from './db'
import type { ModelRow } from './model-door'
import { dgxModel, qwenModel } from './own-model'

type Env = Readonly<Record<string, string | undefined>>

/** Those with settings here. One with only half of its settings is a mistake somebody should read, not a model that is missing. */
export function ownModels(env: Env): { models: ModelRow[]; problems: string[] } {
  const found = [{ any: ['DGX_BASE_URL', 'DGX_MODEL', 'DGX_API_KEY'], of: dgxModel }, { any: ['QWEN_BASE_URL', 'QWEN_MODEL'], of: qwenModel }]
    .filter((m) => m.any.some((k) => env[k]?.trim())).map((m) => m.of(env))
  return { models: found.flatMap((r) => (r.ok ? [r.model] : [])), problems: found.flatMap((r) => (r.ok ? [] : [r.why])) }
}

/** Returns the names of the models as they stand on the list now. */
export async function listOwnModels(db: CoworkerDb, models: readonly ModelRow[]): Promise<string[]> {
  return db.tx(async (q) => {
    for (const m of models) {
      await q(
        `INSERT INTO "CoworkerModel" ("organizationId","id","name","remoteModel","address","keyRef","isPrivate","workAllowed","paidNoTraining","contextTokens","maxOutput","inMicros","outMicros","marks","enabled","settings","changedAt")
         VALUES ('*',$1,$2,$3,$4,$5,$6::boolean,$7::boolean,$8::boolean,$9::int,$10::int,$11::bigint,$12::bigint,$13::text[],true,$14::jsonb,now())
         ON CONFLICT ("organizationId","id") DO UPDATE SET "name" = EXCLUDED."name", "remoteModel" = EXCLUDED."remoteModel", "address" = EXCLUDED."address", "keyRef" = EXCLUDED."keyRef",
           "contextTokens" = EXCLUDED."contextTokens", "maxOutput" = EXCLUDED."maxOutput", "marks" = EXCLUDED."marks", "settings" = EXCLUDED."settings", "changedAt" = now()`,
        m.id, m.name, m.remoteModel, m.address, m.keyRef, m.isPrivate, m.workAllowed, m.paidNoTraining, m.contextTokens, m.maxOutput, m.inMicros.toString(), m.outMicros.toString(), m.marks, JSON.stringify(m.settings))
    }
    return models.map((m) => m.name)
  })
}
