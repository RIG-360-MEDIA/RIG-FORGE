/**
 * One line for each machine that runs a model. Bylaw answers go first; after that firms take turns, and people
 * inside a firm take turns, so one busy person cannot hold everybody up.
 */
export type QueueClass = 'bylaw' | 'coworker'
export interface QueueSeat {
  kind: QueueClass
  orgId: string
  userId: string
}

interface Waiting extends QueueSeat {
  start: () => void
}

export class QueueFullError extends Error {}

export class FairQueue {
  private running = 0
  private waiting: Waiting[] = []
  private turn = 0
  private readonly lastTurn = new Map<string, number>()

  constructor(private readonly places: number, private readonly maxWaiting = 500) {
    if (!Number.isInteger(places) || places < 1) throw new Error('a queue needs at least one place')
  }

  /** Runs `work` when its turn comes. Leaving early (signal) gives the place in line back. */
  async run<T>(seat: QueueSeat, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    await this.enter(seat, signal)
    try {
      return await work()
    } finally {
      this.running -= 1
      this.next()
    }
  }

  get size(): { running: number; waiting: number } {
    return { running: this.running, waiting: this.waiting.length }
  }

  private enter(seat: QueueSeat, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason as Error)
    if (this.waiting.length >= this.maxWaiting) return Promise.reject(new QueueFullError('too many are waiting'))
    return new Promise((resolve, reject) => {
      const leave = (): void => {
        this.waiting = this.waiting.filter((w) => w !== entry)
        reject(signal.reason as Error)
      }
      const entry: Waiting = {
        ...seat,
        start: () => {
          signal.removeEventListener('abort', leave)
          resolve()
        },
      }
      signal.addEventListener('abort', leave, { once: true })
      this.waiting = [...this.waiting, entry]
      this.next()
    })
  }

  private next(): void {
    while (this.running < this.places && this.waiting.length > 0) {
      const chosen = this.waiting.reduce((best, w) => (this.before(w, best) ? w : best))
      this.waiting = this.waiting.filter((w) => w !== chosen)
      this.turn += 1
      this.lastTurn.set(`f:${chosen.orgId}`, this.turn)
      this.lastTurn.set(`u:${chosen.orgId}:${chosen.userId}`, this.turn)
      if (this.waiting.length === 0) this.forgetOld()
      this.running += 1
      chosen.start()
    }
  }

  /** Strictly earlier only, so equal seats keep the order they came in. */
  private before(a: Waiting, b: Waiting): boolean {
    if (a.kind !== b.kind) return a.kind === 'bylaw'
    const firm = this.last(`f:${a.orgId}`) - this.last(`f:${b.orgId}`)
    if (firm !== 0) return firm < 0
    return this.last(`u:${a.orgId}:${a.userId}`) < this.last(`u:${b.orgId}:${b.userId}`)
  }

  private last(key: string): number {
    return this.lastTurn.get(key) ?? 0
  }

  private forgetOld(): void {
    if (this.lastTurn.size > 10_000) this.lastTurn.clear()
  }
}

/** The line of each machine of our own. Two models on one machine share it. Outside services have none: they keep their own. */
export function machineLines(places: number): (m: { isPrivate: boolean; address: string; settings: { atOnce?: number } }) => FairQueue | null {
  const lines = new Map<string, FairQueue>()
  return (m) => {
    if (!m.isPrivate) return null
    const machine = new URL(m.address).host
    const line = lines.get(machine) ?? new FairQueue(m.settings.atOnce ?? places)
    lines.set(machine, line)
    return line
  }
}
