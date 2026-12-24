/**
 * "Our fee is 5,200 now." The old figure stands in more than one place, and a coworker that mends one note leaves the
 * others wrong. Code looks for the old words in notes, skills and repeating jobs, and shows the sentence as it is and as
 * it will be. Nothing is changed here: that takes the person's yes. See memory-fact-change.ts.
 */
import type { CoworkerDb, Query } from './db'
import { amountsIn, plainDigits, writtenLike, type Amount } from './memory-amounts'
import { shared } from './memory-near'
import { subjectOf } from './memory-pick'
import { memoryOn, MINE, type NoteDb, type Scope } from './notes'
import type { Person } from './passkeys'

/** One sentence that says the old. `id` has the sort in front: note, skill or repeat. */
export interface Place { id: string; name: string; was: string; now: string }
export interface PlaceFound extends Place { /** About the same thing, as far as code can tell. */ sure: boolean; fromOutside: boolean }
export type Changed = { about: string; old: string; new: string }

/** Everything that can hold a fact, with who it belongs to. */
export interface Holder { id: string; name: string; texts: string[]; scope: Scope; projectId: string | null; fromOutside: boolean; note: NoteDb | null }

const MOST_PLACES = 30
const SENTENCE = 400
const AROUND = 160

const MONEY = /^(?:rs|inr|rupees?|re|रु|रुपये|रुपए|₹)$/iu
/** Behind a number these say that something is counted or measured, not paid. */
const UNITS = new Set('pcs pc pieces piece nos kg kgs ton tons tonnes bags bag mm cm m km ft feet inch inches sqft sqm sq days day weeks week months month years year hours hour people persons workers bricks brick tiles tile sheets sheet pages page litres litre percent'.split(' '))
const PERCENT = '(?:%|per\\s?cent|percent|प्रतिशत)'

/** What says that a letter behind a figure is money: "Fee 1.5 L", not "Tank 1.5 L". */
const MONEY_TALK = /₹|(?<!\p{L})(?:rs|inr|rupees?|fees?|rates?|price|cost|costs|costing|amount|budget|charges?|deposit|salary|pay|paid|payment|bill|value|total|quote|quoted|advance|फीस|फ़ीस|कीमत|रुपये|रकम|kimat|paisa|paise)(?![\p{L}\p{M}])/iu

interface Value { number: string | null; /** The words before and after the number, in small letters. */ before: string[]; after: string[]; /** "12.5.2027", "1.5 to 2 lakh": no single amount, so it is looked for as it is written. */ dotted?: boolean }
/** "Rs. 4,500/-" is 4500, "1.5 lakh" is 150000; "8 weeks" is 8 and weeks; a name is only words. */
export function valueOf(text: string): Value {
  const clean = plainDigits(text.normalize('NFC'))
  const words = (s: string): string[] => (s.toLowerCase().replace(/\/-/g, ' ').match(/%|₹|[\p{L}\p{M}]+(?:\d+)?|\d+/gu) ?? []).filter((w) => !MONEY.test(w)).map((w) => (/^(?:percent|cent|प्रतिशत)$/.test(w) ? '%' : w)).filter((w) => w !== 'per')
  const first = /\d[\d,]*(?:\.\d+)?/.exec(clean)
  if (!first) return { number: null, before: words(clean), after: [] }
  const amount = amountsIn(clean)[0]
  if (amount && amount.key !== null && amount.from === first.index) return { number: amount.key, before: words(clean.slice(0, amount.from)), after: words(clean.slice(amount.to)) }
  return { number: first[0].replace(/,/g, ''), before: words(clean.slice(0, first.index)), after: words(clean.slice(first.index + first[0].length)), dotted: true }
}

/** One digit alone, or nothing that can be looked for: it would stand everywhere. */
export const tooLittle = (v: Value): boolean => [...v.before, ...v.after].filter((w) => w !== '%').join('').length < 2 && (v.number === null || (v.number.replace(/\D/g, '').length < 2 && !v.after.includes('%')))

const quoted = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const JOIN = '[\\s\\-–./&,]*'
const LETTER = '[\\p{L}\\p{M}\\p{N}]'
const wordOf = (w: string): string => (w === '%' ? PERCENT : quoted(w))
/** For words, and for figures that are no amount. */
function patternOf(v: Value): RegExp {
  const inner = [...v.before.map(wordOf), ...(v.number === null ? [] : [[...v.number].map(quoted).join(',?')]), ...v.after.map(wordOf)].join(JOIN)
  return new RegExp(`(?<!${LETTER})${inner}${v.after.at(-1) === '%' ? '' : `(?!${LETTER})`}`, 'giu')
}

interface Hit { from: number; to: number; amount: Amount | null }
/** Every place in the text that says this value, however the amount is written there. */
function hitsOf(text: string, v: Value): Hit[] {
  const plain = plainDigits(text)
  if (v.number === null || v.dotted) return [...plain.matchAll(patternOf(v))].map((m) => ({ from: m.index, to: m.index + m[0].length, amount: null }))
  const before = v.before.length === 0 ? null : new RegExp(`(?<!${LETTER})${v.before.map(wordOf).join(JOIN)}${JOIN}(?:(?:₹|rs|inr)${JOIN})?$`, 'iu')
  const after = v.after.length === 0 ? null : new RegExp(`^${JOIN}${v.after.map(wordOf).join(JOIN)}${v.after.at(-1) === '%' ? '' : `(?!${LETTER})`}`, 'iu')
  return amountsIn(plain).filter((a) => a.key === v.number).flatMap((a): Hit[] => {
    const start = Math.max(0, a.from - AROUND)
    const [b, e] = [before?.exec(plain.slice(start, a.from)), after?.exec(plain.slice(a.to, a.to + AROUND))]
    return b === null || e === null ? [] : [{ from: b ? start + b.index : a.from, to: a.to + (e?.[0].length ?? 0), amount: a }]
  })
}

/** The value stands in this text, however it is written there. */
export const says = (text: string, value: string): boolean => { const v = valueOf(value); return v.number === null && v.before.length === 0 ? false : hitsOf(text.normalize('NFC'), v.number === null || v.dotted ? v : { number: v.number, before: [], after: [] }).length > 0 }

/** The text with the new words where the old ones stood. */
function swap(text: string, old: Value, next: string): string {
  const fresh = valueOf(next)
  const said = next.trim()
  const typed = amountsIn(plainDigits(said))[0]
  // The money sign and the "/-" stand in the text already.
  const bare = fresh.number !== null && !fresh.dotted && fresh.before.length === 0
  let out = ''
  let at = 0
  for (const { from, to, amount } of hitsOf(text, old)) {
    out += text.slice(at, from)
    if (!bare || !typed || !amount) out += said
    else {
      const same = fresh.after.length === 0 || fresh.after.join(' ') === old.after.join(' ') || valueOf(`1 ${text.slice(to, to + 20)}`).after.slice(0, fresh.after.length).join(' ') === fresh.after.join(' ')
      out += text.slice(from, amount.from) + writtenLike(typed, plainDigits(said), amount, text) + (same ? text.slice(amount.to, to) : said.slice(typed.to).replace(/^\/-/, ''))
    }
    at = to
  }
  return out + text.slice(at)
}

/** What stands round the amounts, without the amounts. */
const around = (text: string, hits: readonly Hit[]): string => JSON.stringify([...hits, null].map((h, i) => text.slice(hits[i - 1]?.amount?.to ?? 0, h?.amount?.from ?? text.length)))
/**
 * The change was really made from this sentence: the same code turns `now` into `was` again, or both say the same but for
 * the amount, in whatever way that is written. Else a coworker could write words of its own on a card that says "put back".
 */
export function cameFrom(p: Pick<Place, 'was' | 'now'>, a: Changed): boolean {
  const [old, fresh] = [valueOf(a.old), valueOf(a.new)]
  if (swap(p.now, fresh, a.old) === p.was) return true
  const [was, now] = [hitsOf(p.was, old), hitsOf(p.now, fresh)]
  return was.length > 0 && was.length === now.length && [...was, ...now].every((h) => h.amount !== null && h.from === h.amount.from && h.to === h.amount.to) && around(p.was, was) === around(p.now, now)
}

const END = /\n+|(?<=[!?।])\s+|(?<=[\p{L}\p{M}\p{N}%)"”]\.)\s+(?=[\p{Lu}\p{Script=Devanagari}])/gu
/** Where the lines and sentences stand that hold the old words. "Rs. 4,500" and "No. 12" are no end of one. A very long one is cut to what stands around those words. */
function piecesWith(text: string, old: Value): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let at = 0
  const ends = [...[...text.matchAll(END)].map((m) => [m.index, m.index + m[0].length] as const), [text.length, text.length] as const]
  for (const [end, next] of ends) {
    const s = text.slice(at, end)
    const start = at + (s.length - s.trimStart().length)
    const stop = Math.max(start, at + s.trimEnd().length)
    at = next
    const hits = hitsOf(text.slice(start, stop), old).map((h) => [start + h.from, start + h.to] as const)
    if (hits.length === 0) continue
    if (stop - start <= SENTENCE) { out.push([start, stop]); continue }
    let till = start
    for (const [from, to] of hits) {
      if (to <= till) continue
      const [left, right] = [text.indexOf(' ', Math.max(till, from - AROUND)) + 1, text.lastIndexOf(' ', Math.min(stop, to + AROUND))]
      const piece: [number, number] = [from - AROUND <= till ? till : Math.min(left || from, from), to + AROUND >= stop ? stop : Math.max(right, to)]
      out.push(piece)
      till = piece[1]
    }
  }
  return out
}

/** The text with these sentences changed, and nothing else: the same words in another sentence stay. Null when one of them does not stand there any more. */
export function reworded(text: string, places: ReadonlyArray<Pick<Place, 'was' | 'now'>>, old: string): string | null {
  let out = ''
  let at = 0
  const done = new Set<string>()
  for (const [from, to] of piecesWith(text, valueOf(old))) {
    const p = places.find((x) => x.was === text.slice(from, to))
    if (!p) continue
    done.add(p.was)
    out += text.slice(at, from) + p.now
    at = to
  }
  return places.every((p) => done.has(p.was)) ? out + text.slice(at) : null
}

/** Every sentence that says the old, with the new in its place. */
export function placesIn(holders: readonly Holder[], a: Changed): PlaceFound[] {
  const old = valueOf(a.old)
  if (tooLittle(old)) return []
  const about = subjectOf(a.about).filter((w) => !subjectOf(`${a.old} ${a.new}`).includes(w))
  return holders.flatMap((h) => [...new Set(h.texts.flatMap((t) => piecesWith(t, old).map(([from, to]) => t.slice(from, to))))].flatMap((was): PlaceFound[] => {
    const now = swap(was, old, a.new)
    if (now === was) return []
    const told = subjectOf(`${h.name} ${was}`)
    const hits = hitsOf(was, old)
    const doubt = hits.some((x) => x.amount?.doubt || (x.amount?.letter && !MONEY_TALK.test(`${h.name} ${was}`)))
    const counted = old.number !== null && old.after.length === 0 && hits.every((x) => { const next = /^\s*([\p{L}]+)/u.exec(was.slice(x.to))?.[1]?.toLowerCase(); return next !== undefined && UNITS.has(next) && !about.includes(next) })
    return [{ id: h.id, name: h.name, was, now, fromOutside: h.fromOutside, sure: about.length > 0 && !counted && !doubt && shared(about, told) >= Math.ceil(about.length / 2) }]
  }))
}

/** What this person may read: notes that count now, skills in use, and their own repeating jobs. Never those of anybody else. */
export async function holdersFor(q: Query, who: Person): Promise<Holder[]> {
  const notes = await q<NoteDb>(`SELECT n.* FROM "CoworkerNote" n WHERE ${MINE} AND n."status" = 'kept' AND (n."scope" <> 'me' OR n."kind" = 'skill' OR $3::boolean) ORDER BY n."kind", (n."scope" = 'me'), n."changedAt" DESC, n."id" LIMIT 6000`, who.orgId, who.userId, await memoryOn(q, who))
  const repeats = await q<{ id: string; goal: string; doneWhen: string | null; projectId: string | null }>(`SELECT "id","goal","doneWhen","projectId" FROM "CoworkerSchedule" WHERE "organizationId" = $1 AND "userId" = $2 AND "kind" = 'job' AND "status" <> 'ended' ORDER BY "createdAt", "id" LIMIT 500`, who.orgId, who.userId)
  return [
    ...notes.map((n): Holder => ({ id: `${n.kind === 'skill' ? 'skill' : 'note'}:${n.id}`, name: n.topic, texts: n.useWhen ? [n.text, n.useWhen] : [n.text], scope: n.scope, projectId: n.projectId, fromOutside: n.fromOutside, note: n })),
    ...repeats.map((r): Holder => ({ id: `repeat:${r.id}`, name: r.goal.replace(/\s+/g, ' ').slice(0, 80), texts: r.doneWhen ? [r.goal, r.doneWhen] : [r.goal], scope: 'me', projectId: r.projectId, fromOutside: false, note: null })),
  ]
}

export type Look = { ok: true; change: PlaceFound[]; unsure: PlaceFound[]; more: boolean } | { ok: false; why: string }
export async function lookForOld(db: CoworkerDb, who: Person, a: Changed): Promise<Look> {
  if (tooLittle(valueOf(a.old))) return { ok: false, why: 'say-more-of-the-old: give it with its unit or its whole name, such as "8 weeks"' }
  const found = placesIn(await db.tx((q) => holdersFor(q, who)), a)
  const sure = found.filter((p) => p.sure)
  return { ok: true, change: sure.slice(0, MOST_PLACES), unsure: found.filter((p) => !p.sure).slice(0, MOST_PLACES), more: sure.length > MOST_PLACES || found.length - sure.length > MOST_PLACES }
}
