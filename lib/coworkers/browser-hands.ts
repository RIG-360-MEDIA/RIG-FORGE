/**
 * One way to give a command to either browser: the coworker's own, or the person's Chrome. Which of the two a page is in
 * stands in the page's name, so nothing has to be remembered between steps.
 */
import { z } from 'zod'

import { BrowserDoorError, type BrowserDoor } from './browser-door'
import type { SiteSignIns } from './browser-signins'
import type { BrowserWho } from './browser-ticket'
import type { CoworkerDb } from './db'
import { rootOf } from './job-family'
import type { CommandSender } from './link'
import { NotDoneError, type LookContext, type LookedBack, type ToolContext } from './tools'

export type Where = 'own' | 'person'
export const PAGE = /^[oc]-p[0-9a-z]{4,12}$/
export const whereOf = (page: string): Where => (page.startsWith('c-') ? 'person' : 'own')
export const inside = (page: string): string => page.slice(2)
export const named = (where: Where, page: string): string => `${where === 'own' ? 'o' : 'c'}-${page}`

const outcome = z.object({ status: z.enum(['done', 'failed', 'unsure']), result: z.unknown(), personal: z.boolean().optional() })
const did = z.object({ known: outcome.nullable(), upSince: z.number() })
const MOST_KNOWN = 5_000
const whyOf = (r: unknown): string => String((r as { why?: unknown } | null)?.why ?? 'did-not-work').slice(0, 300)

export class BrowserHands {
  private readonly families = new Map<string, string>()
  /** `db`: to find the job a helper works for. Without it every job has a browser to itself. */
  constructor(private readonly own: BrowserDoor | null, private readonly sender: CommandSender, private readonly signIns: SiteSignIns | null = null, private readonly db: CoworkerDb | null = null) {}

  /** A job never changes the one it belongs to, so it is looked up once. */
  private async whoOf(ctx: Pick<ToolContext, 'orgId' | 'userId' | 'jobId'>): Promise<BrowserWho> {
    const who = { orgId: ctx.orgId, userId: ctx.userId, jobId: ctx.jobId }
    if (!this.db) return who
    const key = JSON.stringify([who.orgId, who.jobId])
    const family = this.families.get(key) ?? (await this.db.tx((q) => rootOf(q, who.orgId, who.jobId))) ?? who.jobId
    if (this.families.size >= MOST_KNOWN) this.families.clear()
    this.families.set(key, family)
    return { ...who, family }
  }

  /** The person's kept sign-in goes to their own browser before the page opens. It passes no model, and no other person's job. */
  async bringSignIn(ctx: ToolContext, address: string): Promise<void> {
    if (!this.own || !this.signIns) return
    const who = await this.whoOf(ctx)
    for (const s of await this.signIns.forBrowser(ctx, new URL(address).hostname)) {
      try { await this.own.json(who, 'sign-in', s, { signal: ctx.signal }) } catch (e) { if (!(e instanceof BrowserDoorError)) throw e; throw new NotDoneError(e.why) }
    }
  }

  /** `part` tells the commands of one step apart. The same step with the same part is done once, however often it is asked. */
  async ask<T>(ctx: ToolContext, where: Where, what: string, args: Record<string, unknown>, shape: z.ZodType<T>, o: { effect?: boolean; part?: string } = {}): Promise<{ value: T; personal: boolean }> {
    const effect = o.effect ?? false
    const all = { job: ctx.jobId, ...args }
    const got = where === 'person' ? { result: await this.sender.send(ctx, 'chrome', what, all, effect), personal: true } : await this.askOwn(ctx, what, all, effect, o.part)
    const out = shape.safeParse(got.result)
    if (out.success) return { value: out.data, personal: got.personal }
    if (effect) throw new Error('unreadable-answer')
    throw new NotDoneError('unreadable-answer')
  }

  private async askOwn(ctx: ToolContext, what: string, args: unknown, effect: boolean, part = what): Promise<{ result: unknown; personal: boolean }> {
    if (!this.own) throw new NotDoneError('own-browser-not-set-up')
    const who = await this.whoOf(ctx)
    let raw: unknown
    try {
      raw = await this.own.json(who, 'do', { id: effect ? ctx.actionId : `${ctx.actionId}:${part}`, what, args, hasEffect: effect }, { signal: ctx.signal })
    } catch (e) {
      if (!(e instanceof BrowserDoorError)) throw e
      if (effect && e.reached) throw e
      throw new NotDoneError(e.why)
    }
    const o = outcome.safeParse(raw)
    if (!o.success) { if (effect) throw new Error('unreadable-answer'); throw new NotDoneError('unreadable-answer') }
    if (o.data.status === 'failed') throw new NotDoneError(whyOf(o.data.result))
    if (o.data.status === 'unsure') throw new Error(whyOf(o.data.result))
    // Not said counts as personal.
    return { result: o.data.result, personal: o.data.personal ?? true }
  }

  /** What became of a send whose answer got lost. The own browser remembers; the person's Chrome cannot say. */
  async lookBack(ctx: LookContext, where: Where): Promise<LookedBack> {
    if (where === 'person' || !this.own) return { happened: 'unknown' }
    const { value } = await this.ask(ctx, 'own', 'did', { id: ctx.actionId }, did, { part: `did-${Date.now()}` })
    if (value.known) return { happened: value.known.status === 'done' ? 'yes' : value.known.status === 'failed' ? 'no' : 'unknown' }
    // Running since before the send, and it never heard of it: then it never arrived.
    return { happened: value.upSince < ctx.startedAt.getTime() ? 'no' : 'unknown' }
  }
}
