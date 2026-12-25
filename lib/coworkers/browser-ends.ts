/**
 * The coworkers' own browser knows no database, so it cannot know that a job is over. This round tells it, every second:
 * what is open there, and what of it may still be. It looks at how things stand, not at who pressed what, so it is the same
 * for Stop, for a job that ended by itself, for a person who left or was switched off, and after a worker was away.
 */
import { z } from 'zod'

import { BrowserDoorError, type BrowserDoor } from './browser-door'
import type { SiteSignIns } from './browser-signins'
import type { BrowserWho } from './browser-ticket'
import type { CoworkerDb, Query } from './db'
import { JOB_FAMILY } from './job-family'
import { PERSON_OFF } from './off'
import { FINISHED } from './wake'

const ASK_MS = 5_000
const openShape = z.array(z.object({ orgId: z.string(), userId: z.string(), family: z.string(), jobs: z.array(z.string()) }))
export type OpenBrowser = z.infer<typeof openShape>[number]
export type EndWhat = 'person' | 'family' | 'job'
/** Not one job's question. The ticket still has to name somebody. */
const EVERYBODY: BrowserWho = { orgId: 'everybody', userId: 'everybody', jobId: 'everybody' }

export class BrowserEnds {
  constructor(private readonly d: { db: CoworkerDb; /** Null: no browser of its own here. */ door: BrowserDoor | null; signIns: SiteSignIns; stillHere: (q: Query, orgId: string, userId: string) => Promise<boolean>; onError: (part: string, error: unknown) => void }) {}

  /** Never more to do at once: the next look is a second later. */
  async go(): Promise<false> {
    await this.d.signIns.forgetSwitchedOff()
    if (!this.d.door) return false
    try {
      const door = this.d.door
      const open = openShape.parse(await door.json(EVERYBODY, 'open', {}, { timeoutMs: ASK_MS }))
      // Side by side: one that closes slowly does not keep the next one open.
      await Promise.all(open.map((b) => this.lookAt(door, b).catch((e: unknown) => { if (!(e instanceof BrowserDoorError)) this.d.onError('close the browser', e) })))
    } catch (e) {
      // It is away: then nothing is open in it, or the next look finds it.
      if (!(e instanceof BrowserDoorError)) throw e
    }
    return false
  }

  private async lookAt(door: BrowserDoor, b: OpenBrowser): Promise<void> {
    const end = (what: EndWhat, jobId: string): Promise<unknown> => door.json({ orgId: b.orgId, userId: b.userId, jobId, family: b.family }, 'end', { what }, { timeoutMs: 2 * ASK_MS })
    const { here, open } = await this.d.db.tx(async (q) => {
      const [p] = await q<{ off: boolean }>(`SELECT ${PERSON_OFF('$1', '$2')} AS "off"`, b.orgId, b.userId)
      const jobs = await q<{ id: string }>(`${JOB_FAMILY} SELECT j."id" FROM "CoworkerJob" j WHERE j."organizationId" = $1 AND j."id" IN (SELECT "id" FROM family) AND NOT j."status" = ANY($3::text[])`, b.orgId, b.family, FINISHED)
      return { here: !p?.off && (await this.d.stillHere(q, b.orgId, b.userId)), open: new Set(jobs.map((j) => j.id)) }
    })
    if (!here) await end('person', b.family)
    else if (open.size === 0) await end('family', b.family)
    else for (const j of b.jobs) if (!open.has(j)) await end('job', j)
  }
}
