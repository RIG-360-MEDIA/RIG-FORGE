/**
 * What the program can see about a written way of working without asking a model: which lines changed, which rules a new
 * version lost or made softer, and up to three hints for the one who writes it.
 */
import { meanings } from './skill-words'

export interface LineChange { was: string | null; now: string | null }
const linesOf = (t: string): string[] => t.split('\n').map((l) => l.trim()).filter(Boolean)
/** Without its number, so that a step that only moved down is not a changed step. */
const bare = (l: string): string => l.replace(/^(?:\d{1,2}[.)]|[-*•])\s*/, '')

/** Only what differs, in the order of the new text; a changed line shows both forms. */
export function changedLines(was: string, now: string): LineChange[] {
  const [a, b] = [linesOf(was), linesOf(now)]
  const left = a.map((l, i) => ({ l, i, used: false }))
  const same = b.map((l) => { const hit = left.find((x) => !x.used && bare(x.l) === bare(l)); if (hit) hit.used = true; return hit !== undefined })
  const gone = left.filter((x) => !x.used)
  const out: LineChange[] = []
  for (const [i, l] of b.entries()) {
    if (same[i]) continue
    const near = gone.map((x) => ({ x, n: alike(x.l, l) })).filter((c) => !c.x.used && c.n >= 0.4).sort((p, q) => q.n - p.n || Math.abs(p.x.i - i) - Math.abs(q.x.i - i))[0]
    if (near) near.x.used = true
    out.push({ was: near?.x.l ?? null, now: l })
  }
  return [...out, ...gone.filter((x) => !x.used).map((x) => ({ was: x.l, now: null }))]
}

/** How much of the shorter line stands in the other, by meaning. */
export function alike(a: string, b: string): number {
  const [x, y] = [new Set(meanings(a)), new Set(meanings(b))]
  const small = Math.min(x.size, y.size)
  return small === 0 ? 0 : [...x].filter((w) => y.has(w)).length / small
}

/** Words that make a line a rule. Strong ones allow no exception. */
const STRONG = /\b(?:never|always|must|do not|don't|only|before|every|all)\b|कभी नहीं|हमेशा|ज़रूर|जरूर|मत(?![\p{L}\p{M}])|\b(?:kabhi nahi|hamesha|zaroor|zarur|mat)\b/iu
const RULE = /\b(?:never|always|must|do not|don't|only|before|every|check|ask|make sure|unless|without)\b|कभी|हमेशा|ज़रूर|जरूर|जाँच|जांच|पूछ|\b(?:kabhi|hamesha|zaroor|zarur|jaanch|poochh?)\b/iu
const sentences = (t: string): string[] => linesOf(t).flatMap((l) => bare(l).split(/(?<=[.!?।])\s+/)).map((s) => s.trim()).filter((s) => s.length > 3)

export interface RulesLost { missing: string[]; weaker: Array<{ was: string; now: string }>; added: string[] }
/** Rules of the old version that the new one no longer has, or only says softly. */
export function rulesLost(was: string, now: string): RulesLost {
  const next = sentences(now)
  const found = new Set<string>()
  const missing: string[] = []
  const weaker: RulesLost['weaker'] = []
  for (const r of sentences(was).filter((s) => RULE.test(s))) {
    const want = [...new Set(meanings(r))]
    const best = next.map((s) => { const has = new Set(meanings(s)); return { s, n: want.length === 0 ? (s === r ? 1 : 0) : want.filter((w) => has.has(w)).length / want.length } }).sort((a, b) => b.n - a.n)[0]
    if (!best || best.n < 0.6) { missing.push(r); continue }
    found.add(best.s)
    if (STRONG.test(r) && !STRONG.test(best.s)) weaker.push({ was: r, now: best.s })
  }
  return { missing, weaker, added: next.filter((s) => RULE.test(s) && !found.has(s) && !sentences(was).includes(s)) }
}

/** A new version that is much shorter usually forgot something. */
const MOST_LOST = 0.25
export const lostTooMuch = (was: string, now: string): boolean => was.length >= 200 && now.length < was.length * (1 - MOST_LOST)

const MANY_NEVERS = 6
const MOST_HINTS = 3
/** At most three short hints, the one that matters most first. They never stop anyone from saving. */
export function hints(s: { name: string; useWhen: string; steps: string }): string[] {
  const lines = linesOf(s.steps)
  const nevers = sentences(s.steps).filter((x) => /\b(?:never|do not|don't|must not)\b|कभी नहीं|मत(?![\p{L}\p{M}])/iu.test(x)).length
  const empty = [...new Set((s.steps.match(/\b(?:thoroughly|comprehensive(?:ly)?|robust(?:ly)?|high[- ]quality|world[- ]class|seamless(?:ly)?|best practices?|as needed|appropriately|professional(?:ly)?|carefully)\b/gi) ?? []).map((w) => w.toLowerCase()))]
  const out: string[] = []
  if (!/\b(?:check|compare|count|look again|read (?:it )?(?:once )?again|make sure|verify)\b|जाँच|जांच|मिला|\b(?:jaanch|check kar)/iu.test(lines.slice(-Math.max(2, Math.ceil(lines.length / 3))).join('\n'))) out.push('There is no check at the end. Say what to look at before it is finished.')
  if (s.steps.length > 5000) out.push(`It is long (${s.steps.length} letters). A small model follows short steps better: keep what matters.`)
  if (lines.length < 2) out.push('It is one block of text. Numbered steps work better.')
  // "one date form (5 January 2027)" shows how to write a date and is about no job.
  const dated = s.steps.replace(/\b(?:form|format|like|such as|for example|e\.g\.)\W{0,4}\d{1,2} \p{L}+ 20\d\d/giu, '').match(/\b(?:20\d\d-\d\d-\d\d|\d{1,2}[./]\d{1,2}[./]20\d\d|\d{1,2} (?:january|february|march|april|may|june|july|august|september|october|november|december) 20\d\d)\b/i)
  if (dated) out.push(`It names a date (${dated[0]}). That belongs to one job, not to the way of working.`)
  if (nevers >= MANY_NEVERS) out.push(`${nevers} lines say "never" or "do not". Say what to do instead; keep "never" for what is really dangerous.`)
  if (empty.length > 0) out.push(`Words like "${empty.slice(0, 3).join('", "')}" do not tell what to do. Say what to look at.`)
  if (s.useWhen.trim().split(/\s+/).length < 3) out.push('Say in one line when it fits, so that it is found.')
  return out.slice(0, MOST_HINTS)
}
