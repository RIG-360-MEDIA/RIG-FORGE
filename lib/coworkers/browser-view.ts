/**
 * What a person does with their coworker's own browser from the page: watch it, take the mouse, give it back, keep a
 * sign-in. Only for their own jobs. The browser program is reached with the web app's own key, which may show and take
 * over but never give a coworker's command.
 */
import { z } from 'zod'

import { BrowserDoorError, type BrowserDoor } from './browser-door'
import type { SiteSignIns } from './browser-signins'
import type { BrowserWho, LiveMode } from './browser-ticket'
import type { CoworkerDb } from './db'
import { JOB_FAMILY } from './job-family'
import { PERSON_OFF } from './off'
import { appendRecord } from './record'

export interface Viewer { orgId: string; userId: string }
const at = z.number().finite().min(-10_000).max(10_000)
const modifiers = z.number().int().min(0).max(15).optional()
/** The person's own mouse and keys, as the page sends them. Places are counted on the picture of 1280 × 800. */
export const handsEvent = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('mouse'), type: z.enum(['move', 'down', 'up', 'wheel']), x: at, y: at, button: z.enum(['left', 'middle', 'right', 'none']).optional(), clicks: z.number().int().min(0).max(3).optional(), dx: at.optional(), dy: at.optional(), modifiers }),
  z.strictObject({ kind: z.literal('key'), type: z.enum(['down', 'up']), key: z.string().max(40), code: z.string().max(40).optional(), number: z.number().int().min(0).max(255).optional(), text: z.string().max(4).optional(), modifiers }),
  z.strictObject({ kind: z.literal('text'), text: z.string().max(20_000) }),
  z.strictObject({ kind: z.literal('answer'), yes: z.boolean(), text: z.string().max(2_000).optional() }),
  /** The website asked for a file, and the person has none for it. The files themselves come as bytes: `file` below. */
  z.strictObject({ kind: z.literal('file'), cancel: z.literal(true) }),
])
export type HandsEvent = z.infer<typeof handsEvent>
export interface HandsAsk { line: string; do: 'take' | 'give' | 'input'; /** Text the coworker typed and nobody approved: keep it (it is then the person's own) or throw it away. */ keep?: boolean; keepSignIn?: boolean; events?: HandsEvent[] }

/** The person asked for the wheel and does not have it yet: a step is still ending, or typed text needs their word. */
const passing = z.enum(['waiting', 'typed-text-waiting']).nullable().optional()
const lineShape = z.object({ line: z.string(), mode: z.enum(['watch', 'drive']), width: z.number(), height: z.number(), everyMs: z.number() })
const pictureShape = z.object({
  open: z.boolean(), no: z.number(), picture: z.string().optional(), title: z.string().optional(), address: z.string().optional(), hands: z.enum(['person', 'coworker']).optional(),
  asks: z.object({ type: z.string(), text: z.string() }).nullable().optional(), passing,
  closesInSeconds: z.number().optional(), wantsFile: z.object({ many: z.boolean() }).optional(), got: z.array(z.object({ name: z.string(), kept: z.boolean() })).optional(),
})
const stateShape = z.object({ open: z.boolean(), passing, hands: z.enum(['person', 'coworker']).optional(), address: z.string().optional() })
const handsOut = z.object({ waiting: z.boolean().optional(), signIn: z.looseObject({ site: z.string().min(1).max(300) }).nullable().optional() })

const FILE_PART = 768 * 1024
const TYPES: Readonly<Record<string, string>> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', txt: 'text/plain', csv: 'text/csv', zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
/** Sites look at the kind as well as the name. */
const typeOf = (name: string): string => TYPES[/\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? ''

export type KeptWord = 'kept' | 'nothing-to-keep' | 'no-key' | 'too-big' | 'too-many'

export class BrowserView {
  constructor(private readonly d: { db: CoworkerDb; /** Null: this installation has no browser of its own. */ door: BrowserDoor | null; signIns: SiteSignIns; now?: () => Date }) {}
  private get door(): BrowserDoor {
    if (!this.d.door) throw new BrowserDoorError('no-own-browser', false)
    return this.d.door
  }

  /** Null when it is not this person's own job, or when they are switched off. */
  private async mine(who: Viewer, job: string): Promise<BrowserWho | null> {
    const [r] = await this.d.db.tx((q) => q<{ id: string }>(
      `${JOB_FAMILY} SELECT "id" FROM root WHERE EXISTS (SELECT 1 FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2 AND "userId" = $3) AND NOT ${PERSON_OFF('$1', '$3')}`, who.orgId, job, who.userId))
    return r ? { orgId: who.orgId, userId: who.userId, jobId: job, family: r.id } : null
  }

  async begin(who: Viewer, job: string, mode: LiveMode): Promise<z.infer<typeof lineShape> | null> {
    const w = await this.mine(who, job)
    return w && lineShape.parse(await this.door.view(w, mode))
  }

  /** `wait`: so long, in ms, the answer may take when there is nothing new yet. */
  async look(who: Viewer, job: string, line: string, since?: number, wait = 0): Promise<z.infer<typeof pictureShape> | null> {
    const w = await this.mine(who, job)
    return w && pictureShape.parse(await this.door.json(w, 'live', { line, ...(since === undefined ? {} : { since }), ...(wait > 0 ? { wait } : {}) }, { timeoutMs: 25_000 }))
  }

  async state(who: Viewer, job: string): Promise<z.infer<typeof stateShape> | null> {
    const w = await this.mine(who, job)
    return w && stateShape.parse(await this.door.json(w, 'state', {}, { timeoutMs: 25_000 }))
  }

  /** What the browser gives back at "carry on" is locked away here and never goes to the page. */
  async hands(who: Viewer, job: string, a: HandsAsk): Promise<{ ok: true; waiting?: boolean; signIn?: KeptWord; site?: string } | null> {
    const w = await this.mine(who, job)
    if (!w) return null
    const out = handsOut.parse(await this.door.json(w, 'hands', a, { timeoutMs: 25_000 }))
    if (a.do === 'input') return { ok: true }
    const now = (this.d.now ?? (() => new Date()))()
    await this.d.db.tx((q) => appendRecord(q, { orgId: who.orgId, event: a.do === 'take' ? 'browser-taken' : 'browser-given-back', jobId: job, actorId: who.userId, summary: a.do === 'take' ? 'Took over the browser' : 'Gave the browser back' }, now))
    if (a.do === 'take') return { ok: true, waiting: out.waiting ?? false }
    if (!a.keepSignIn) return { ok: true }
    if (!out.signIn) return { ok: true, signIn: 'nothing-to-keep' }
    return { ok: true, site: out.signIn.site, signIn: await this.d.signIns.keep(who, out.signIn.site, out.signIn) }
  }

  /** A file from the person's own device for the box they pressed. It passes through here in parts and is kept nowhere. */
  async file(who: Viewer, job: string, line: string, f: { name: string; more: boolean }, bytes: Buffer): Promise<{ ok: true } | null> {
    const w = await this.mine(who, job)
    if (!w) return null
    const parts = Math.max(1, Math.ceil(bytes.length / FILE_PART))
    for (let part = 0; part < parts; part++) {
      const event = { kind: 'file', name: f.name, type: typeOf(f.name), part, parts, more: f.more, data: bytes.subarray(part * FILE_PART, (part + 1) * FILE_PART).toString('base64') }
      await this.door.json(w, 'hands', { line, do: 'input', events: [event] }, { timeoutMs: 25_000 })
    }
    return { ok: true }
  }

  /** The browser may still know it, so that is closed too. When it cannot be reached, the page can say so. */
  async removeSignIn(who: Viewer, site: string): Promise<{ site: string; browserClosed: boolean } | null> {
    if (!(await this.d.signIns.remove(who, site))) return null
    if (!this.d.door) return { site, browserClosed: true }
    try {
      await this.door.json({ orgId: who.orgId, userId: who.userId, jobId: 'sign-in-removed' }, 'end', {}, { timeoutMs: 25_000 })
      return { site, browserClosed: true }
    } catch (e) {
      if (e instanceof BrowserDoorError) return { site, browserClosed: false }
      throw e
    }
  }
}
