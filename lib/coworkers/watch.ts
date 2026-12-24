/** Notices a coworker repeating itself or getting nowhere: tells it early what to do instead, and stops it later. */
const SAME = { hint: 2, stop: 4 }
const STALE = { hint: 4, stop: 8 }
const LATELY = 5
const ONLY_FINDS = /__(?:search|find|list)$/

export type Stuck = 'going-in-circles' | 'no-progress'

export class ProgressWatch {
  private readonly seen = new Map<string, number>()
  /** The same, but counted only since something new was last found: a rate list read again after thirty good rounds is no circle. */
  private readonly row = new Map<string, number>()
  private readonly results = new Set<string>()
  private circles = false
  private stale = 0
  /** Steps that brought something new. Another list of finds is not that by itself: new words always find something. */
  gained = 0
  /** The last few steps: did each bring something new? */
  private readonly lately: boolean[] = []
  /** Two of the last five did: it is worth going on. */
  get gettingOn(): boolean { return this.lately.filter(Boolean).length >= 2 }

  /** A result that changes counts as progress. Returns a hint for the model, or null. */
  note(name: string, args: string, result: string, ok: boolean): string | null {
    const same = `${name}\n${args}\n${result}`
    const times = (this.seen.get(same) ?? 0) + 1
    this.seen.set(same, times)
    const fresh = ok && !this.results.has(`${name}\n${result}`)
    this.results.add(`${name}\n${result}`)
    if (fresh) this.row.clear()
    this.row.set(same, (this.row.get(same) ?? 0) + 1)
    if (this.row.get(same)! >= SAME.stop) this.circles = true
    this.stale = fresh ? 0 : this.stale + 1
    const found = fresh && !ONLY_FINDS.test(name)
    if (found) this.gained += 1
    this.lately.push(found)
    if (this.lately.length > LATELY) this.lately.shift()
    if (times >= SAME.hint) {
      return ok
        ? `You already did exactly this ${times - 1} time${times > 2 ? 's' : ''} and got the same. Use what you have, take another step, or finish.`
        : `You already tried exactly this ${times - 1} time${times > 2 ? 's' : ''} and it failed the same way. Change the details, use another tool, or say what blocks you.`
    }
    return this.stale === STALE.hint || this.stale === STALE.stop - 1 ? `The last ${this.stale} steps brought nothing new. Stop and think what is really missing. Take a different way, or finish and say what blocks you.` : null
  }

  verdict(): Stuck | null {
    if (this.circles) return 'going-in-circles'
    return this.stale >= STALE.stop ? 'no-progress' : null
  }
}
