/**
 * What was really opened, counted by the program. Models leave files out and do not say so; our own model hid it in most
 * of the runs where it happened. So the record is counted here: what lay within reach (attached, listed, typed by the
 * person), what was opened, and how far it was read.
 */
export interface Thing {
  id: string
  name: string
  kind?: 'file' | 'email' | 'page'
  /** The part that was read, in characters. Missing: all of it. */
  span?: { from: number; to: number; of: number }
}
/** A tool says with its result what it opened or listed. `same`: a file that got a second name, such as its place on the PC and its number in the job. */
export interface Cover { opened?: readonly Thing[]; listed?: readonly Thing[]; same?: ReadonlyArray<readonly [string, string]>; /** The list was longer than what is shown. */ more?: boolean; /** Used without being read, by a helper. */ used?: readonly string[]; /** Files that were made, and out of which others. */ made?: ReadonlyArray<{ id: string; name: string; outOf?: readonly string[] }>; /** Made files that were gone through by code, point by point. */ checked?: readonly string[]; /** Read again from earlier: all of it, or which of the places, came from reading and not from what a coworker wrote itself. */ again?: 'all' | readonly number[] }

/** How much of one list is kept. */
export const MOST_THINGS = 1000
const NAMES = 8
/** Page numbers, blanks and the lines around a text make small differences at the end of a part. */
const SLACK = 40

const edge = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${words})(?![\\p{L}\\p{M}\\p{N}])`, 'iu')
const ALL = edge('all|every|each|everything|whole|entire|complete|full|both|सभी|सारे|सारी|सारा|सब|हर|पूरा|पूरी|पूरे|दोनों|sabhi|saare|sare|saari|sari|sab|har|poora|poori|pura|puri|pure|dono')
const READ = edge('read|reads|reading|check|checks|review|summar\\p{L}*|sum up|compare|go through|look (?:through|into|at)|analy\\p{L}*|extract|collect|list the|find the|take out|note|cover|पढ़\\p{L}*|पढ़\\p{M}*\\p{L}*|देख\\p{M}*\\p{L}*|जाँच\\p{M}*\\p{L}*|जांच\\p{M}*\\p{L}*|सारांश|तुलना|padh\\w*|dekh\\w*|jaanch\\w*|janch\\w*')
const THINGS = edge('files?|documents?|docs?|pdfs?|drawings?|sheets?|e-?mails?|mails?|messages?|pages?|links?|sites?|tenders?|attachments?|folders?|फ़?ाइल\\p{M}*\\p{L}*|फ़ाइल\\p{M}*\\p{L}*|फाइल\\p{M}*\\p{L}*|दस्तावेज़?\\p{M}*\\p{L}*|ईमेल|मेल|पेज')
/** "I have read all 40 files", in the coworker's own answer. */
const SAID_ALL = /\b(?:read|checked|reviewed|opened|compared|went through|gone through|looked (?:at|through|into)|covered|analy[sz]ed|based on)\b[^.!?\n]{0,50}\b(?:all|every|each|whole|entire|both|complete|full)\b|(?:सभी|सारे|सारी|सब|पूरी|पूरा|पूरे)[^।.!?\n]{0,60}(?:पढ़|पढ़|देख|जाँच|जांच)|\b(?:sabhi|saare|sare|saari|sab|poor[aie]|pur[aie])\b[^.!?\n]{0,60}\b(?:padh|dekh|check|jaanch)/iu

/** Did the person ask for everything to be read? Said in one sentence, or it means something else. */
export const asksAll = (texts: readonly string[]): boolean => texts.some((t) => t.split(/(?<=[.!?।])\s+|\n+/).some((s) => s.length < 600 && ALL.test(s) && READ.test(s) && (THINGS.test(s) || s.length < 80)))
export const saysAll = (answer: string): boolean => answer.split(/(?<=[.!?।])\s+|\n+/).some((s) => SAID_ALL.test(s) && !/\b(?:not|except|only|could ?n[o'’]t|unable)\b|नहीं|सिवाय/iu.test(s))

export interface Gap { closed: Thing[]; partly: Thing[]; whole: number; total: number }

interface Known { thing: Thing; spans: Array<[number, number]>; of: number | null; all: boolean; used: boolean }

export class Coverage {
  private readonly things = new Map<string, Known>()
  private readonly also = new Map<string, string>()
  /** What each step opened, so that reading on in that step counts for the same thing. */
  private readonly steps = new Map<string, Array<{ id: string; at: number; shown: number }>>()
  private readonly given = new Set<string>()
  private readonly listed = new Set<string>()
  private more = false
  /** Files made in this job, and whether anybody looked at them since. */
  private readonly made = new Map<string, { thing: Thing; looked: boolean }>()

  private key = (id: string): string => { const k = keyOf(id); return this.also.get(k) ?? k }
  private know(t: Thing): Known {
    const k = this.key(t.id)
    const had = this.things.get(k)
    if (had) return had
    const fresh: Known = { thing: { id: t.id, name: t.name.slice(0, 200), ...(t.kind ? { kind: t.kind } : {}) }, spans: [], of: null, all: false, used: false }
    this.things.set(k, fresh)
    return fresh
  }

  /** The person gave these: attached, or typed as an address. */
  give(things: readonly Thing[]): void {
    for (const t of things) { this.know(t); this.given.add(this.key(t.id)) }
  }

  /** `seen`: the length of the whole result, up to where the model was shown it, and from where on again its end. */
  take(cover: Cover | undefined, step: string, seen: { size: number; to: number; tail?: number } = { size: 0, to: 0 }): void {
    const lost = seen.size - seen.to
    if (!cover) return
    for (const [a, b] of cover.same ?? []) this.join(a, b)
    for (const t of (cover.listed ?? []).slice(0, MOST_THINGS)) { this.know(t); this.listed.add(this.key(t.id)) }
    if (cover.more || (cover.listed?.length ?? 0) > MOST_THINGS) this.more = true
    for (const id of cover.used ?? []) this.use(id)
    for (const m of cover.made ?? []) this.make(m)
    for (const id of [...(cover.checked ?? []), ...(cover.opened ?? []).map((t) => t.id)]) { const m = this.made.get(this.key(id)); if (m) m.looked = true }
    for (const t of cover.opened ?? []) {
      const k = this.know(t)
      const span = t.span ?? { from: 0, to: 1, of: 1 }
      const to = Math.max(span.from, span.to - (t.span ? lost : 0))
      this.add(k, span.from, to, span.of)
      if (t.span && lost > 0 && seen.tail !== undefined && seen.tail < seen.size) this.add(k, Math.max(span.from, span.to - (seen.size - seen.tail)), span.to, span.of)
      if (!t.span && lost > SLACK) k.all = false
      if (t.span) this.steps.set(step, [...(this.steps.get(step) ?? []), { id: k.thing.id, at: span.to - lost, shown: seen.to }])
    }
  }

  /** A file never changes: a new one of the same name takes the place of the old one, and one that went into another is only a part. */
  private make(m: { id: string; name: string; outOf?: readonly string[] }): void {
    for (const [k, had] of this.made) if (had.thing.name.toLowerCase() === m.name.toLowerCase() || (m.outOf ?? []).some((id) => this.key(id) === k)) this.made.delete(k)
    this.made.set(this.key(m.id), { thing: { id: m.id, name: m.name.slice(0, 200) }, looked: false })
  }

  /** Was this made file looked at after it was last made? */
  lookedAt(id: string): boolean { return this.made.get(this.key(id))?.looked ?? false }

  /** For the last check of a job. Null when every made file was looked at. */
  unseen(): string | null {
    const left = [...this.made.values()].filter((m) => !m.looked).map((m) => ({ ...m.thing, name: `${m.thing.id} ${m.thing.name}` }))
    return left.length > 0 ? `Made and never looked at since: ${names(left)}.` : null
  }

  /** The rest of a cut result was read later with results.read: `from` and `to` count in the whole result, `size` is its length. */
  readOn(step: string, from: number, to: number, size: number): void {
    for (const s of this.steps.get(step) ?? []) {
      const k = this.things.get(this.key(s.id))
      if (k?.of) this.add(k, s.at + (from - s.shown), s.at + (to - s.shown) + (to >= size ? SLACK : 0), k.of)
    }
  }

  /** Something may be used without being read: a letterhead put into a file, a picture that was sent. */
  use(args: unknown): void {
    const walk = (v: unknown): void => {
      if (typeof v === 'string') {
        const k = v.length < 2000 ? this.things.get(this.key(v)) : undefined
        if (k) k.used = true
        // A page the person typed may stand in the middle of a message that was written.
        for (const t of this.things.values()) if (t.thing.kind === 'page' && !t.used && v.includes(t.thing.id)) t.used = true
      } else if (v !== null && typeof v === 'object') Object.values(v).forEach(walk)
    }
    walk(args)
  }

  /** Everything this job knows by name: given, listed or opened. */
  get known(): Thing[] { return [...this.things.values()].map((t) => t.thing) }

  /** `all`: everything within reach was asked for. Otherwise only what the person gave counts. */
  gap(all: boolean): Gap {
    const ids = [...this.things].filter(([k]) => this.given.has(k) || (all && this.listed.has(k)))
    const closed: Thing[] = []
    const partly: Thing[] = []
    let whole = 0
    for (const [k, t] of ids) {
      const how = state(t)
      if (how === 'all' || (how === 'no' && t.used && !(all && this.listed.has(k)))) whole++
      else if (how === 'part') partly.push(t.thing)
      else closed.push(t.thing)
    }
    return { closed, partly, whole, total: ids.length }
  }

  /** The line under the answer, written by the program. Nothing when there is nothing to say. */
  line(all: boolean): string | null {
    const g = this.gap(all)
    if (g.total === 0 || (!all && g.closed.length === 0 && g.partly.length === 0)) return null
    if (all && g.total < 2 && g.closed.length + g.partly.length === 0) return null
    const kinds = new Set([...this.things].filter(([k]) => this.given.has(k) || this.listed.has(k)).map(([, t]) => t.thing.kind ?? 'file'))
    const kind = kinds.size === 1 ? [...kinds][0]! : 'item'
    const head = g.whole === g.total ? `read all ${g.total} ${kind}s` : `read ${g.whole} of ${g.total} ${kind}${g.total === 1 ? '' : 's'} in full`
    return [`Forge's count: ${head}.`, ...(g.partly.length > 0 ? [`Only in part: ${names(g.partly)}.`] : []), ...(g.closed.length > 0 ? [`Not opened: ${names(g.closed)}.`] : []), ...(all && this.more ? ['There are more than the list showed.'] : [])].join(' ')
  }

  /** For the coworker that asked: what this one opened, and how far. */
  opened(): Thing[] {
    return [...this.things.values()].filter((t) => state(t) !== 'no').map((t) => ({ ...t.thing, ...(state(t) === 'part' && t.of ? { span: { from: 0, to: reach(t), of: t.of } } : {}) }))
  }

  /** Used without being read: for the coworker that asked, that is not "left out". */
  usedOnly(): string[] {
    return [...this.things.values()].filter((t) => t.used && state(t) === 'no').map((t) => t.thing.id)
  }

  private add(k: Known, from: number, to: number, of: number): void {
    k.of = of
    k.spans.push([from, to])
    if (reach(k) >= of - SLACK) k.all = true
  }

  private join(a: string, b: string): void {
    const [first, second] = [this.key(a), this.key(b)]
    if (first === second) return
    const [x, y] = [this.things.get(first), this.things.get(second)]
    if (y) { this.things.set(first, x ? { ...x, spans: [...x.spans, ...y.spans], of: x.of ?? y.of, all: x.all || y.all, used: x.used || y.used } : y); this.things.delete(second) }
    for (const set of [this.given, this.listed]) if (set.delete(second)) set.add(first)
    this.also.set(second, first)
    for (const [k, v] of this.also) if (v === second) this.also.set(k, first)
  }
}

/** Two ways to write one address or place are one thing. */
function keyOf(id: string): string {
  if (/^https?:/i.test(id) && URL.canParse(id)) { const u = new URL(id); return `${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`.toLowerCase() }
  return id.trim().toLowerCase()
}
/** How far it was read without a hole from the start. */
function reach(k: Known): number {
  let to = 0
  for (const [a, b] of [...k.spans].sort((x, y) => x[0] - y[0])) { if (a > to + SLACK) break; to = Math.max(to, b) }
  return to
}
const state = (k: Known): 'no' | 'part' | 'all' => (k.all ? 'all' : k.spans.some(([a, b]) => b > a) ? 'part' : 'no')
export const names = (things: readonly Thing[], most = NAMES): string => `${things.slice(0, most).map((t) => t.name).join(', ')}${things.length > most ? ` and ${things.length - most} more` : ''}`

/** Web addresses in what a person typed: a coworker may open exactly these without asking again. */
export function typedAddresses(text: string): string[] {
  const found = [...text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)].map((m) => m[0].replace(/[.,;:!?)\]}।]+$/u, ''))
  return [...new Set(found.filter((a) => URL.canParse(a)))].slice(0, 100)
}
