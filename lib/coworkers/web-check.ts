/**
 * Checks facts against the pages they are said to come from (T27, F21). The program looks for each quote in the kept
 * page and for each figure in the quote. A reader without tools then says whether the words mean the same. Only what
 * passes may go into an answer.
 */
import { z } from 'zod'

import { differences, WHAT_TO_DO, type Difference } from './differ'
import { all, list, maybe, N, T, YES } from './gives'
import { factKey, type KeptPage, type KeptPages } from './kept'
import type { PageOpener } from './open-page'
import { wasSeen } from './page-kind'
import { ours } from './planted'
import { quoteIn, quoteTrouble, type QuoteTrouble } from './quotes'
import { notSaid, type AskReader } from './reader'
import { defineAction, NotDoneError, type ActionDef, type ToolContext } from './tools'
import { agreeOnFigures } from './values'
import { sumArgs, workOut, type Worked } from './web-sums'
import { dayInWords } from './when'

const MAX_FACTS = 40
/** Read longer ago than this, a page is opened again: it may be gone, or say something else now. */
const FRESH_MS = 10 * 60_000
const MAX_REOPEN = 12
const REOPEN_MS = 20_000
/** Only these mean that the page is gone. A slow site is not a missing page. */
const GONE = ['page-not-there', 'no-such-site']

const WHY: Record<QuoteTrouble | 'page-not-read', string> = {
  'page-not-read': ours('No such page was read in this job. Read it first, then use its short name, such as P1.'),
  'quote-too-short': ours('The quote is too short to prove anything. Copy a few more words around it.'),
  'quote-not-on-the-page': ours('These words are not on that page. Copy them exactly, in one piece, without leaving words out.'),
  'says-the-opposite': ours('The fact and its quote seem to say the opposite: a word like "not", "except" or "only if" stands on one side only. Correct the fact. If it is right as it is, check it once more unchanged: the person then sees the quote beside it.'),
  'number-not-in-the-quote': ours('A figure, date or unit in the fact is not in the quote. Correct the fact, or copy the part that holds it.'),
}
const fact = z.strictObject({
  about: z.string().trim().min(1).max(80).describe('What it is about, in 1 to 4 words. Use the same words when two pages speak of the same thing: "last date"'),
  fact: z.string().trim().min(1).max(500).describe('One fact, as you will write it'),
  quote: z.string().max(800).describe('The words on the page that say it, copied exactly, in one piece'),
  page: z.string().trim().min(1).max(2000).describe('Its short name, such as P1'),
})

export interface CheckConfig { kept: KeptPages; opener: PageOpener; ask: AskReader | null }
type Wrong = { n: number; fact: string; why: string }

export function checkAction(o: CheckConfig): ActionDef<never> {
  return defineAction({
    returns: all({ good: z.array(N), bad: list({ n: N, why: T }), sums: list({ ok: YES, worked: T }).optional(), differ: list({ name: T, say: list({ value: T, by: T }) }), pages: list({ page: T, note: T }), next: T }),
    asksModel: true, risk: 'R', describe: 'Check your facts against the pages you read, before you answer. Put all of them in one call. Use only the good ones.',
    args: z.strictObject({ facts: z.array(fact).min(1).max(MAX_FACTS), sums: z.array(sumArgs).max(20).default([]).describe('Figures worked out from two of these facts, such as a rise in percent') }),
    summary: (a) => `Check ${a.facts.length} fact${a.facts.length === 1 ? '' : 's'} against the pages`,
    run: async (a, ctx) => {
      const pages = new Map<string, KeptPage | null>()
      for (const ref of new Set(a.facts.map((f) => f.page))) pages.set(ref, await o.kept.find(ctx, ref))
      const bad: Wrong[] = []
      const held: Array<{ n: number; fact: string; quote: string; title?: string; site?: string }> = []
      const before = await o.kept.checkedBefore(ctx)
      const turned = new Set<number>()
      a.facts.forEach((f, i) => {
        const page = pages.get(f.page)
        const why = page ? quoteTrouble(f.fact, f.quote, page.text) : 'page-not-read' as const
        const again = why === 'says-the-opposite' && before.has(factKey(f))
        if (again) turned.add(i + 1)
        if (why && !again) bad.push({ n: i + 1, fact: f.fact, why: WHY[why] })
        else held.push({ n: i + 1, fact: f.fact, quote: f.quote, ...(page ? { title: page.title.slice(0, 200), site: new URL(page.address).hostname } : {}) })
      })
      const wrong = o.ask ? await notSaid(o.ask, ctx, held) : null
      for (const [n, why] of wrong ?? []) bad.push({ n, fact: a.facts[n - 1]!.fact, why: `The quote does not say this${why ? `: ${why}` : ''}. Correct the fact, or find a page that says it.` })
      const good = held.map((h) => h.n).filter((n) => !wrong?.has(n))
      const used = [...new Map(good.flatMap((n) => { const p = pages.get(a.facts[n - 1]!.page); return p ? [[p.page, p] as const] : [] })).values()]
      const notes = await lookAgain(o, ctx, used, (p) => a.facts.filter((f, i) => good.includes(i + 1) && pages.get(f.page)?.page === p.page))
      const differ = differences(good.map((n) => { const f = a.facts[n - 1]!; const p = pages.get(f.page)!; return { name: f.about, value: f.fact, by: `${p.page} ${new URL(p.address).hostname}`, date: p.readAt } }), agreeOnFigures)
      const sums = a.sums.map((s) => workOut(s, (n) => (good.includes(n) ? a.facts[n - 1]!.quote : null)))
      const doubt = good.filter((n) => turned.has(n)).map((n) => ({ n, page: pages.get(a.facts[n - 1]!.page)!.page }))
      const result = { good, bad: bad.sort((x, y) => x.n - y.n), ...(doubt.length > 0 ? { doubt } : {}), ...(sums.length > 0 ? { sums } : {}), differ, pages: notes, meaningChecked: wrong !== null, next: whatNext(good, bad, differ, wrong !== null, sums, doubt.length > 0) }
      return { result, label: 'public', outsideText: true }
    },
  })
}

function whatNext(good: readonly number[], bad: readonly Wrong[], differ: readonly Difference[], meaning: boolean, sums: readonly Worked[], doubt: boolean): string {
  return [
    good.length > 0 ? ours('Use the good facts. Put the short name of the page behind each one in your answer, like [P1]: Forge writes the list of sources under it.') : ours('None of these can be used as they are.'),
    bad.length > 0 ? ours('Correct the bad ones once and check them again, or leave them out and say what you could not find.') : '',
    sums.some((s) => !s.ok) ? ours('A sum that did not pass may not be used.') : '',
    sums.some((s) => s.ok) ? ours('For a figure that was worked out, name both pages and say how.') : '',
    doubt ? ours('Write a doubtful fact as the quote says it.') : '',
    differ.length > 0 ? WHAT_TO_DO : '',
    meaning ? '' : ours('Only words and figures were checked. Read once more whether each quote really says its fact.'),
  ].filter(Boolean).join(' ')
}

/** Does each page still open, and does it still say so? */
async function lookAgain(o: CheckConfig, ctx: ToolContext, pages: readonly KeptPage[], factsOf: (p: KeptPage) => ReadonlyArray<{ fact: string; quote: string }>): Promise<Array<{ page: string; note: string }>> {
  const old = pages.filter((p) => o.kept.now() - p.readAt.getTime() > FRESH_MS).slice(0, MAX_REOPEN)
  const out = await Promise.all(old.map(async (p): Promise<{ page: string; note: string } | null> => {
    const read = `It was read on ${dayInWords(p.readAt)}.`
    try {
      const now = await o.opener(p.address, AbortSignal.any([ctx.signal, AbortSignal.timeout(REOPEN_MS)]))
      if (!wasSeen(now.kind)) return { page: p.page, note: `This page did not open just now (${now.kind}). ${read}` }
      if (p.goneAt) await o.kept.mark(ctx, p.page, false)
      const lost = factsOf(p).filter((f) => !quoteIn(f.quote, now.text))
      return lost.length > 0 ? { page: p.page, note: `This page has changed and no longer says: ${lost.map((f) => f.fact).join('; ').slice(0, 400)}. ${read} Read it again.` } : null
    } catch (e) {
      const gone = e instanceof NotDoneError && GONE.includes(e.message)
      if (gone) await o.kept.mark(ctx, p.page, true)
      return { page: p.page, note: gone ? `This page no longer opens. ${read} Say so if you use it.` : `This page did not open just now. ${read}` }
    }
  }))
  return out.filter((x) => x !== null)
}
