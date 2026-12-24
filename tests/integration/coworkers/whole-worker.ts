// The whole worker as it runs, on a test database, with nothing real outside: a pretend model, and no web, mail, PC or Forge.
import { generateKeyPairSync } from 'node:crypto'

import { assemble, type Crew } from '../../../lib/coworkers/assemble'
import type { CoworkerDb } from '../../../lib/coworkers/db'
import type { ModelCaller } from '../../../lib/coworkers/model-door'
import { keys } from './harness'

/** Stands in for every part that is not there. A tool that needs one fails and says so. */
const nothing = new Proxy(function none(): void {} as object, { get: (): unknown => nothing }) as never

export interface Whole { crew: Crew; errors: string[]; /** Until there is no more to do. */ drain: () => Promise<void> }
export function wholeWorker(db: CoworkerDb, call: ModelCaller, o: { orgIds?: string[]; atOnce?: number } = {}): Whole {
  const errors: string[] = []
  const crew = assemble({
    db, keys, call, orgIds: o.orgIds ?? ['firm-a', 'firm-b'], atOnce: o.atOnce ?? 1, modelPlaces: 4, forgeHosts: ['forge.example'], commandKey: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    search: nothing, fetcher: nothing, forge: nothing, google: nothing, office: { box: 'x', readable: [] }, onError: (part, e) => { errors.push(`${part}: ${String((e as Error).stack ?? e)}`) },
  })
  return { crew, errors, drain: async () => { for (let i = 0; i < 60 && (await crew.workers[0]!.tick()); i++); } }
}
