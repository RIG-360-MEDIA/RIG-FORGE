// The exam for sorting email with a real model. Run it when the model or the rules in mail-sort.ts change.
//   EXAM_MODEL_ADDRESS=http://…/v1 EXAM_MODEL_NAME=… node --import tsx --test tests/coworkers-lab/mail/sort.lab.ts
// EXAM_RUNS (default 5), EXAM_MODEL_PRESET (a name from model-settings.ts), EXAM_OUT (a folder for the answers).
// Pass: in every run no important email under "can wait". The emails are made up, so any model may read them.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import type { CoworkerDb } from '../../../lib/coworkers/db'
import type { GoogleDoor } from '../../../lib/coworkers/google'
import { openAiStyleCaller } from '../../../lib/coworkers/model-client'
import type { DoorAnswer, ModelRow } from '../../../lib/coworkers/model-door'
import { modelSettings, PRESETS } from '../../../lib/coworkers/model-settings'
import type { ToolContext } from '../../../lib/coworkers/tools'
import { sortNew } from '../../../lib/coworkers/tools-mail-sort'
import { EXAM, markSort, ME, raw } from './exam'
import { PretendGmail } from './gmail'

const { EXAM_MODEL_ADDRESS: address, EXAM_MODEL_NAME: name, EXAM_RUNS, EXAM_MODEL_PRESET, EXAM_OUT } = process.env
const skip = address && name ? false : 'set EXAM_MODEL_ADDRESS and EXAM_MODEL_NAME'

test('no important email is put away, in any run', { skip, timeout: 60 * 60_000 }, async (t) => {
  const call = openAiStyleCaller({ keyFor: async () => null })
  const model: ModelRow = { organizationId: '*', id: 'exam', name: name!, remoteModel: name!, address: address!, keyRef: null, isPrivate: true, workAllowed: true, paidNoTraining: true, contextTokens: 60_000, maxOutput: 4000, inMicros: BigInt(0), outMicros: BigInt(0), marks: [], backupId: null, settings: (EXAM_MODEL_PRESET ? PRESETS[EXAM_MODEL_PRESET] : undefined) ?? modelSettings.parse({}) }
  const gmail = new PretendGmail()
  const door = { mail: await gmail.door() } as unknown as GoogleDoor
  const key = new Map(EXAM.map((m) => [gmail.put(raw(m)).id, m]))
  const db = { tx: async (fn: (q: unknown) => unknown) => fn(async (sql: string) => (sql.startsWith('SELECT "name"') ? [{ name: ME.name }] : [])) } as unknown as CoworkerDb
  const ctx = { orgId: 'o', userId: 'u', projectId: null, coworkerId: 'w08', jobId: 'j', actionId: 'a', idempotencyKey: 'k', signal: new AbortController().signal } as ToolContext
  const bad: string[] = []
  try {
    for (let run = 1; run <= Number(EXAM_RUNS ?? 5); run++) {
      const began = Date.now()
      const r = await sortNew(door, db, async (c, _key, ask): Promise<DoorAnswer> => {
        try { return { ok: true, reply: await call(model, { tools: [], think: 'normal', ...ask } as Parameters<typeof call>[1], c.signal), modelId: 'exam', nearLimit: false } } catch (e) { return { ok: false, why: 'model-failed', message: String(e) } }
      }, ctx, { since: new Date(0), now: Date.now, most: 200, forMs: 20 * 60_000 })
      const m = markSort(r.sorted, key)
      t.diagnostic(`run ${run}: ${m.pass ? 'pass' : 'FAIL'}, hidden ${JSON.stringify(m.hidden)}, needless ${m.needless.length} of ${EXAM.filter((x) => x.want === 'can-wait').length}, not sorted ${m.notSorted}, ${Math.round((Date.now() - began) / 1000)} s`)
      if (EXAM_OUT) { mkdirSync(EXAM_OUT, { recursive: true }); writeFileSync(path.join(EXAM_OUT, `sort-${run}.json`), JSON.stringify(r.sorted.map((s) => ({ exam: key.get(s.id)!.id, want: key.get(s.id)!.want, ...s })), null, 1)) }
      if (!m.pass || m.notSorted > 8) bad.push(`run ${run}: ${JSON.stringify({ hidden: m.hidden, missing: m.missing, notSorted: m.notSorted })}`)
    }
  } finally { await gmail.stop() }
  assert.deepEqual(bad, [])
})
