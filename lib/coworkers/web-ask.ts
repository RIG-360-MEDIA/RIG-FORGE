/**
 * Questions about a page or about emails, answered by a reader without tools (WR29). The long text from outside never
 * enters the talk of the coworker that can send or change things: only short answers do, each proved by the program.
 */
import { z } from 'zod'

import { all, list, maybe, N, T, YES } from './gives'
import type { KeptPages } from './kept'
import type { PageOpener } from './open-page'
import { wasSeen } from './page-kind'
import { ours, PLANTED_NOTE, withoutOrders } from './planted'
import { quoteIn } from './quotes'
import { KINDS, readFor, type AskReader } from './reader'
import type { RefusalId } from './refusals'
import { defineAction, NotDoneError, type ActionDef, type ToolContext } from './tools'

const questions = z.array(z.strictObject({ ask: z.string().trim().min(3).max(300).describe('One question'), kind: z.enum(KINDS).describe('What the answer is') })).min(1).max(10)
const answers = list({ ask: T, answer: maybe(T), quote: maybe(T), at: T.optional().describe('the page and the clause or heading the quote stands under') })
const NOT_THERE = ours('Where the answer is empty, the text does not say it. Do not guess: look elsewhere, or say that it is not there.')
const IN_PART = 'The text is long. Only the parts that fit the questions were read.'
const notes = (r: { answers: ReadonlyArray<{ answer: string | null }>; whole: boolean }): string[] => [...(r.answers.some((a) => a.answer === null) ? [NOT_THERE] : []), ...(r.whole ? [] : [IN_PART])]

/** Some of it was read, and how much cannot be said. */
const PARTLY = { span: { from: 0, to: 1000, of: 2000 } }

export interface WebAskConfig { kept: KeptPages; opener: PageOpener; ask: AskReader; webAddress: z.ZodType<string>; refuse: (address: string) => RefusalId | null }

export function askPageAction(o: WebAskConfig): ActionDef<never> {
  const short = z.string().trim().regex(/^p\d{1,4}$/i)
  const isShort = (a: string): boolean => short.safeParse(a).success
  return defineAction({
    returns: all({ page: maybe(T), answers, readAll: YES, notes: z.array(T) }),
    asksModel: true, risk: 'R', describe: 'Ask up to 10 questions about one page. Gives short answers with their quotes, not the page. Better than reading it all when you need only a few facts.',
    args: z.strictObject({ page: z.union([o.webAddress, short]).describe('Its address, or its short name, such as P1'), questions }),
    summary: (a) => `Look up ${a.questions.length === 1 ? `"${a.questions[0]!.ask}"` : `${a.questions.length} things`} on ${a.page}`,
    prepare: async (a, ctx) => (isShort(a.page) ? a : { ...a, page: await o.kept.asSeen(ctx, a.page) }),
    refuse: (a) => (isShort(a.page) ? null : o.refuse(a.page)),
    outgoing: (a) => (isShort(a.page) ? [] : [{ kind: 'address', value: a.page }]),
    run: async (a, ctx) => {
      const had = isShort(a.page) ? await o.kept.find(ctx, a.page) : null
      if (!had && isShort(a.page)) throw new NotDoneError('no-such-page')
      const p = had ?? await o.opener(a.page, ctx.signal, ctx)
      // Nothing was seen, so no question can be answered, not even with "it is not there".
      if (!wasSeen(p.kind)) return { result: { page: null, kind: p.kind, answers: a.questions.map((x) => ({ ask: x.ask, answer: null, quote: null })), readAll: false, notes: p.notes }, label: 'public', outsideText: true, known: [p.address] }
      const name = had?.page ?? (await o.kept.keep(ctx, a.page, p))?.page ?? null
      if (p.text.trim() === '') throw new NotDoneError('not-a-text-page')
      const r = await readFor(o.ask, ctx, p.text, a.questions)
      return {
        result: { page: name, kind: p.kind, answers: r.answers, readAll: r.whole, notes: [...p.notes, ...notes(r)] }, label: 'public', outsideText: true, known: [p.address],
        cover: { opened: [{ id: had?.asked ?? a.page, name: p.title || p.address, kind: 'page', ...(r.whole ? {} : { span: { from: 0, to: Math.min(r.shown, p.text.length - 1), of: p.text.length } }) }] },
      }
    },
  })
}

/** `whole` false: only sender, subject, date and the short preview could be read. */
export interface Mail { id: string; text: string; name: string; whole: boolean }
/** `read` gives one email as text. */
export function askMailAction(o: { read: (ctx: ToolContext, id: string) => Promise<Mail>; ask: AskReader }): ActionDef<never> {
  return defineAction({
    returns: all({ answers: list({ ask: T, answer: maybe(T), quote: maybe(T), message: maybe(T) }), read: N, notes: z.array(T) }),
    asksModel: true, risk: 'R', describe: 'Ask up to 10 questions about up to 10 emails. Gives short answers with their quotes and says from which email. Where only the short previews could be read, it says so.',
    args: z.strictObject({ messages: z.array(z.string().min(1).max(200)).min(1).max(10).describe('Email ids, as listed'), questions }),
    summary: (a) => `Look up ${a.questions.length === 1 ? `"${a.questions[0]!.ask}"` : `${a.questions.length} things`} in ${a.messages.length} email${a.messages.length === 1 ? '' : 's'}`,
    run: async (a, ctx) => {
      const mails: Mail[] = []
      let planted = false
      for (const id of new Set(a.messages)) {
        const m = await o.read(ctx, id)
        const t = withoutOrders(m.text)
        planted ||= t.found.length > 0
        mails.push({ ...m, text: t.text })
      }
      const r = await readFor(o.ask, ctx, mails.map((m, i) => `Email ${i + 1}\n${m.text}`).join('\n\n'), a.questions)
      const short = mails.filter((m) => !m.whole)
      const from = (quote: string | null): string | null => (quote === null ? null : mails.find((m) => quoteIn(quote, m.text))?.id ?? null)
      return {
        // A quote that runs over two emails belongs to neither, so its answer falls away.
        result: { answers: r.answers.map((x) => { const message = from(x.quote); return message ? { ...x, message } : { ...x, answer: null, quote: null, message: null } }), read: mails.length, notes: [...notes(r), ...(short.length > 0 ? [short.length === mails.length ? 'Only the short preview of each email was read.' : `Of ${short.length} of the ${mails.length} emails only the short preview was read.`] : []), ...(planted ? [PLANTED_NOTE] : [])] },
        label: 'private', outsideText: true, cover: { opened: mails.map((m) => ({ id: m.id, name: m.name, kind: 'email' as const, ...(m.whole && r.whole ? {} : PARTLY) })) },
      }
    },
  })
}
