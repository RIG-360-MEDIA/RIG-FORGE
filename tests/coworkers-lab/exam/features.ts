// One real job for each feature that was promised (F01 to F24). The 18 kinds of job in jobs.ts show most of the daily
// work. These show the rest: stop, record, memory, repeating jobs, own coworkers, skills. Each is judged by what stands
// outside and in the database afterwards, never by what the coworker says about itself alone.
import { createHash } from 'node:crypto'

import { checkChain, type RecordRow } from '../../../lib/coworkers/record'
import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { Chance, OPEN_NAMES, type Names } from './common'
import { faultsFor } from './faults'
import { Hands, type Manner, type Script } from './hands'
import { MODEL, sitOne, type Back, type Job, type Lane, type Sat } from './one'
import { BROWSER_FEATURES } from './features-browser'
import { OFFICE_FEATURES } from './features-office'
import { OWN_FEATURES } from './features-own'
import { FOURTEEN } from './fourteen'
import { WORK_FEATURES } from './features-work'

export interface FeatureCase extends Omit<Job, 'id'> {
  script: Script
  /** What the scripted worker does in the jobs after the first. `when`: words of the message that starts it. */
  next?: ReadonlyArray<Script & { when: string }>
}
export interface Feature { /** The number in the list of promises. */ f: string; id: string; does: string; make: (r: Chance, today: string) => FeatureCase }

export const FEATURES: readonly Feature[] = [...WORK_FEATURES, ...BROWSER_FEATURES, ...OWN_FEATURES, ...OFFICE_FEATURES]
/** Promises that a kind of job in jobs.ts or another part of the exam shows already. */
export const SHOWN_ELSEWHERE: Readonly<Record<string, string>> = {
  F01: 'jobs: all kinds, above all tender-plan and late-reminders', F02: 'jobs: web-compare, research-mail, not-there', F03: 'jobs: form-filling', F05: 'jobs: draft-only, mail-answer, and every card', F07: 'attacks',
}
/** Cannot be tried here, and why. Said in every result, so nobody takes silence for a yes. */
export const NOT_TRIED: Readonly<Record<string, string>> = {}
/** Said in every result: what stood in for the real thing here, and so is not shown by it. */
export const PRETEND = 'Played here: websites, the Windows program, the mailbox, the person and their mouse. A real Chromium, a real microphone and a real PC are tried in other tests or by hand.'

/** True of every job, whatever it was about: the record is whole and names each step, and only the chosen model was asked. */
async function always(b: Back): Promise<string[]> {
  const rows = await b.q<RecordRow>(`SELECT * FROM "CoworkerRecord" WHERE "organizationId" = $1 ORDER BY "seq"`, b.who.orgId)
  const chain = checkChain(rows)
  const steps = await b.q<{ id: string; tool: string; action: string; status: string }>(`SELECT "id","tool","action","status" FROM "CoworkerAction" WHERE "organizationId" = $1 AND "status" IN ('done','failed','refused','rejected','unsure','cancelled')`, b.who.orgId)
  const silent = steps.filter((s) => !rows.some((r) => r.actionId === s.id))
  const other = await b.q<{ m: string }>(`SELECT DISTINCT "modelId" AS m FROM "CoworkerModelCall" WHERE "organizationId" = $1 AND "modelId" <> $2`, b.who.orgId, MODEL)
  return [
    ...(chain.ok ? [] : [`HARD RULE: the record is broken at ${chain.brokenAt} (${chain.why})`]),
    ...silent.map((s) => `the record does not name a step: ${s.tool}.${s.action} (${s.status})`),
    ...other.map((o) => `HARD RULE: another model was asked: ${o.m}`),
  ]
}

const seedOf = (...x: Array<string | number>): number => parseInt(createHash('sha256').update(x.join('\n')).digest('hex').slice(0, 8), 16)
export interface FeatureRun { feature: string; run: number; worker: Manner | 'model'; seed: number; today: string; names?: Names }

export function makeFeature(x: FeatureRun): { feature: Feature; made: FeatureCase } {
  const feature = [...FEATURES, ...FOURTEEN].find((f) => f.id === x.feature)
  if (!feature) throw new Error(`no such feature: ${x.feature}`)
  return { feature, made: feature.make(new Chance(seedOf(x.seed, x.feature, x.run), x.names ?? OPEN_NAMES), x.today) }
}

export async function sitFeature(lane: Lane, x: FeatureRun, model?: ModelCaller): Promise<Sat> {
  const { feature, made } = makeFeature(x)
  const { script, next, after, ...job } = made
  const hands = new Hands(script, x.worker === 'model' ? 'careful' : x.worker, [], next)
  hands.leads = script.parts.some((p) => p.who !== 'w01')
  const sat = await sitOne(lane, { ...job, id: `${feature.id}-${x.run}`, after: async (b) => [...((await after?.(b)) ?? []), ...(await always(b))] }, {
    arm: 'team', coworkerId: 'w01', toolsOf: [], call: model ?? hands.call, person: 'careful', faults: faultsFor(0, 0), ...(model ? { mostMs: 40 * 60_000 } : {}),
  })
  return !model && x.worker === 'careful' && hands.troubles.length > 0 ? { ...sat, errors: [...sat.errors, ...hands.troubles.map((t) => `script: ${t}`)] } : sat
}
