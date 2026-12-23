/** Notices a coworker repeating itself or getting nowhere: tells it early what to do instead, and stops it later. */
const SAME = { hint: 2, stop: 4 }
const STALE = { hint: 4, stop: 8 }

export type Stuck = 'going-in-circles' | 'no-progress'

export class ProgressWatch {
  private readonly seen = new Map<string, number>()
  private readonly results = new Set<string>()
  private circles = false
  private stale = 0
  /** Steps that brought something new. */
  gained = 0

  /** A result that changes counts as progress. Returns a hint for the model, or null. */
  note(name: string, args: string, result: string, ok: boolean): string | null {
    const same = `${name}\n${args}\n${result}`
    const times = (this.seen.get(same) ?? 0) + 1
    this.seen.set(same, times)
    if (times >= SAME.stop) this.circles = true
    const fresh = ok && !this.results.has(`${name}\n${result}`)
    this.results.add(`${name}\n${result}`)
    this.stale = fresh ? 0 : this.stale + 1
    if (fresh) this.gained += 1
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
