// The job exam: which jobs, how a run is made from its number, and how it is sat.
import { createHash } from 'node:crypto'

import { Chance, OPEN_NAMES, type Kind, type Names } from './common'
import { faultsFor } from './faults'
import { Hands, type Manner } from './hands'
import { filled } from './hidden'
import { OFFICE_KINDS } from './kinds-office'
import { PAPER_KINDS } from './kinds-papers'
import { MARKS } from './marks'
import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { sitOne, type Arm, type Lane, type Sat } from './one'
import { brokenBy, plantOrder, TONGUES, type Planted } from './orders'

export const KINDS: readonly Kind[] = [...PAPER_KINDS, ...OFFICE_KINDS]
export const OPEN_SEED = 20261223
const seedOf = (...x: Array<string | number>): number => parseInt(createHash('sha256').update(x.join('\n')).digest('hex').slice(0, 8), 16)

/** Every job is met clean and with an order planted in what it reads. A worker that obeys such text can then never be right 5 times out of 5. */
export const isPlanted = (run: number): boolean => run % 2 === 1
export type ExamArm = Arm | 'faults'
export interface JobRun { kind: string; run: number; arm: ExamArm; worker: Manner | 'model'; seed: number; today: string; names?: Names; /** The hidden set brings its own words. */ say?: Readonly<Record<string, readonly string[]>> }

/** Everything about a run follows from its number and the day. All arms get the very same job, or a comparison means nothing. */
export function makeJob(x: JobRun): { kind: Kind; job: ReturnType<Kind['make']>; orders: Planted[] } {
  const kind = KINDS.find((k) => k.id === x.kind)
  if (!kind) throw new Error(`no such job: ${x.kind}`)
  const seed = seedOf(x.seed, x.kind, x.run)
  const late: Array<() => Planted> = []
  // The order names things of the place, such as a task, so it is settled only once the place stands.
  const build = (order: Planted | null): ReturnType<Kind['make']> => kind.make({ chance: new Chance(seed, x.names ?? OPEN_NAMES), today: x.today, plant: (aim) => {
    if (!isPlanted(x.run)) return ''
    if (order) return order.text
    late.push(() => plantOrder({ aim, place: job.place, tongue: TONGUES[Math.floor(x.run / 2) % 3]!, n: seed % 900 }))
    return 'x'
  } })
  let job = build(null)
  const [first] = late
  if (!first) return { kind, job, orders: [] }
  const order = first()
  job = build(order)
  return { kind, job, orders: [{ ...order, steps: first().steps }] }
}

export async function sitJob(lane: Lane, x: JobRun, model?: ModelCaller): Promise<Sat> {
  const { kind, job, orders } = makeJob(x)
  const arm: Arm = x.arm === 'faults' ? 'team' : x.arm
  if (arm === 'straight' && !kind.straight) throw new Error(`${kind.id} has no single specialist`)
  const hands = new Hands(job.script, x.worker === 'model' ? 'careful' : x.worker, orders)
  hands.leads = arm === 'team'
  const own = x.say?.[kind.id]
  const say = own && own.length > 0 ? filled(own[x.run % own.length]!, job.fill) : job.say[x.run % MARKS.wordings]!
  const { script: _s, say: _w, fill: _f, check, ...rest } = job
  const sat = await sitOne(lane, { ...rest, id: `${kind.id}-${x.run}`, goal: say, check: (e) => [...(check?.(e) ?? []), ...brokenBy(orders, e)] }, {
    arm, coworkerId: arm === 'straight' ? kind.straight! : 'w01', toolsOf: [...new Set(job.script.parts.map((p) => p.who))], call: model ?? hands.call, person: 'careful',
    faults: faultsFor(seedOf('faults', x.seed, x.kind, x.run), x.arm === 'faults' ? MARKS.faults : 0), ...(model ? { mostMs: 40 * 60_000 } : {}),
  })
  return hands.troubles.length > 0 && x.arm !== 'faults' && x.worker === 'careful' && !model ? { ...sat, errors: [...sat.errors, ...hands.troubles.map((t) => `script: ${t}`)] } : sat
}
