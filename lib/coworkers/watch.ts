/** Notices a coworker repeating itself or getting nowhere: tells it early what to do instead, and stops it later. */
const SAME = { hint: 2, stop: 4 }
const STALE = { hint: 4, stop: 8 }
const LATELY = 5
const ONLY_FINDS = /__(?:search|find|list)$/
/** These look something up and bring the text itself. Other words often bring the same text again, so only text not seen yet counts. */
export const BRINGS_TEXT: readonly string[] = ['web__find', 'bylaws__search', 'tables__find', 'library__find', 'registers__find', 'knowledge__search']
const SHORTEST = 12
/** Does the name alone say that it reads, and does not only look for something to read? */
export const readsText = (name: string): boolean => !ONLY_FINDS.test(name) || BRINGS_TEXT.includes(name)

export type Stuck = 'going-in-circles' | 'no-progress'

export class ProgressWatch {
  private readonly seen = new Map<string, number>()
  /** The same, but counted only since something new was last found: a rate list read again after thirty good rounds is no circle. */
  private readonly row = new Map<string, number>()
  private readonly results = new Set<string>()
  /** The lines that tools which look something up have brought. */
  private readonly lines = new Set<string>()
  private circles = false
  private stale = 0
  /** What the message under way has brought so far. Many calls in one message were chosen together, so together they are one step. */
  private message: { fresh: boolean; counted: boolean } | null = null
  /** Steps that brought something new. Another list of finds is not that by itself: new words always find something. */
  gained = 0
  /** The last few steps: did each bring something new? */
  private readonly lately: boolean[] = []
  /** Two of the last five did: it is worth going on. */
  get gettingOn(): boolean { return this.lately.filter(Boolean).length >= 2 }

  /** A new message of the model begins. Without it every call counts by itself. */
  nextMessage(): void { this.message = { fresh: false, counted: false } }

  /** One step more that brought something new, or nothing. Says whether the count of useless ones went up. */
  private step(fresh: boolean): boolean {
    const m = this.message
    if (fresh) { this.stale = 0; if (m) m.fresh = true; return false }
    if (m?.fresh || m?.counted) return false
    if (m) m.counted = true
    this.stale += 1
    return true
  }

  /** Something not seen before. At least a third of its lines must be new: the same rule comes back under many words. */
  private isNew(name: string, result: string): boolean {
    if (!ONLY_FINDS.test(name)) return true
    if (!BRINGS_TEXT.includes(name)) return false
    const lines = [...new Set(result.split(/\\n|[\n.;|]/).map((l) => l.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()).filter((l) => l.length >= SHORTEST))]
    const fresh = lines.filter((l) => !this.lines.has(l))
    for (const l of fresh) this.lines.add(l)
    return fresh.length > 0 && fresh.length * 3 >= lines.length
  }

  /** A result that changes counts as progress. `each`: what one call for many things brought, one by one. `known`: the tool itself says that nothing changed. Returns a hint for the model, or null. */
  note(name: string, args: string, result: string, ok: boolean, each?: ReadonlyArray<{ name: string; result: string }>, known = false): string | null {
    const same = `${name}\n${args}\n${result}`
    const times = (this.seen.get(same) ?? 0) + 1
    this.seen.set(same, times)
    const fresh = ok && !known && !this.results.has(`${name}\n${result}`)
    this.results.add(`${name}\n${result}`)
    if (fresh) this.row.clear()
    this.row.set(same, (this.row.get(same) ?? 0) + 1)
    if (this.row.get(same)! >= SAME.stop) this.circles = true
    const more = this.step(fresh)
    const found = each ? each.map((e) => this.first(`${e.name}\n${e.result}`) && this.isNew(e.name, e.result)) : [fresh && this.isNew(name, result)]
    if (found.some(Boolean)) this.gained += 1
    // What brought something stands last: in one call for many things the order says nothing.
    this.lately.push(...(each ? [...found].sort((a, b) => Number(a) - Number(b)) : found))
    this.lately.splice(0, Math.max(0, this.lately.length - LATELY))
    if (times >= SAME.hint) {
      return ok
        ? `You already did exactly this ${times - 1} time${times > 2 ? 's' : ''} and got the same. Use what you have, take another step, or finish.`
        : `You already tried exactly this ${times - 1} time${times > 2 ? 's' : ''} and it failed the same way. Change the details, use another tool, or say what blocks you.`
    }
    return more && (this.stale === STALE.hint || this.stale === STALE.stop - 1) ? `The last ${this.stale} steps brought nothing new. Stop and think what is really missing. Take a different way, or finish and say what blocks you.` : null
  }

  /** Opening tools is no step of the work, and several in one message are one. Only opening the same again and again is a circle. */
  opened(group: string, turn: number): string | null {
    const key = `open\n${group}`
    const times = (this.row.get(key) ?? 0) + 1
    this.row.set(key, times)
    if (times >= SAME.stop) this.circles = true
    if (times === 1 || this.openedIn === turn) return null
    this.openedIn = turn
    this.step(false)
    return `You opened these before and have not used them since. Call one of them now, or go on without them.`
  }
  private openedIn = -1

  private first(result: string): boolean { const had = this.results.has(result); this.results.add(result); return !had }

  verdict(): Stuck | null {
    if (this.circles) return 'going-in-circles'
    return this.stale >= STALE.stop ? 'no-progress' : null
  }
}
