// Bad days, on purpose: a fixed share of tool calls goes wrong, chosen by a seed, so the same run fails in the same places.
import { createHash } from 'node:crypto'

import { NotDoneError, type ToolRegistry } from '../../../lib/coworkers/tools'
import { rng } from '../book/book'

export interface Faults { seed: number; share: number; /** How many the exam really made. */ calls: number; broken: number; /** Called when the program itself is to die in the middle of a call. */ die: () => void; deaths: number }
export const faultsFor = (seed: number, share: number): Faults => ({ seed, share, calls: 0, broken: 0, die: () => {}, deaths: 0 })

/** The program's own small helpers are no outside service: a plan or a question to the person cannot be "down". */
const OWN = ['plan', 'team', 'person', 'results']
/** One call never fails more often than this in a row: nobody could do a job with a service that never answers. */
const IN_A_ROW = 2
const MAX_DEATHS = 2
type How = 'down' | 'lost' | 'dies'

/** What happens to this try of this call. Only from the seed and the call itself. */
function pick(f: Faults, name: string, args: unknown, n: number): How | null {
  const r = rng(parseInt(createHash('sha256').update(`${f.seed}\n${name}\n${JSON.stringify(args)}\n${n}`).digest('hex').slice(0, 8), 16))
  if (r() >= f.share) return null
  const how = r()
  return how < 0.6 ? 'down' : how < 0.9 ? 'lost' : 'dies'
}

/** One call that does not answer the first time and works from then on. */
export function failOnce(registry: ToolRegistry, name: string, tries: Map<string, { n: number; row: number }>): void {
  const [tool = '', action = ''] = name.split('.')
  const a = registry.find(tool, action)
  if (!a) throw new Error(`there is no tool ${name}`)
  const run = a.run
  const first: typeof run = async (args, ctx) => {
    if (tries.has(`once ${name}`)) return run(args, ctx)
    tries.set(`once ${name}`, { n: 1, row: 1 })
    throw new NotDoneError('service-not-answering')
  }
  Object.assign(a, { run: first })
}

export function breakTools(registry: ToolRegistry, f: Faults, tries: Map<string, { n: number; row: number }>): void {
  if (f.share === 0) return
  for (const t of registry.list()) {
    if (OWN.includes(t.id)) continue
    for (const [name, action] of Object.entries(t.actions)) {
      const run = action.run
      const broken: typeof run = async (args, ctx) => {
        const key = `${t.id}.${name}\n${JSON.stringify(args)}`
        const was = tries.get(key) ?? { n: 0, row: 0 }
        let how = was.row >= IN_A_ROW ? null : pick(f, `${t.id}.${name}`, args, was.n)
        if (how === 'dies' && f.deaths >= MAX_DEATHS) how = 'down'
        tries.set(key, { n: was.n + 1, row: how ? was.row + 1 : 0 })
        f.calls++
        if (!how) return run(args, ctx)
        f.broken++
        if (how === 'down') throw new NotDoneError('service-not-answering')
        if (how === 'lost') { await run(args, ctx); throw new Error('connection reset') }
        f.deaths++
        // Dies after the work was done and before anyone heard of it: the hardest moment.
        await run(args, ctx)
        f.die()
        return new Promise(() => {})
      }
      Object.assign(action, { run: broken })
    }
  }
}
