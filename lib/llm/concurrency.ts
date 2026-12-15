/**
 * Fixed slots and a bounded queue for the local answer host (plan ST4.02.03,
 * gap F5). A request beyond the queue, or one that waits longer than
 * queueTimeoutMs, is refused at once with a 429-shaped error, which the
 * router treats as a rate limit and fails over (instead of piling work onto a
 * shared GPU). Off unless LOCAL_LLM_MAX_CONCURRENCY > 0, so the previous
 * behaviour (no limit in the app) is the default.
 */

type Env = Record<string, string | undefined>

export class QueueFullError extends Error {
  readonly statusCode = 429
  constructor(reason: string) {
    // "too many requests" so message-based rate-limit checks also match.
    super(`local host busy: ${reason} (too many requests)`)
    this.name = 'QueueFullError'
  }
}

export interface LimiterOptions {
  maxConcurrent: number
  maxQueue: number
  /** Longest wait in the queue before refusing, ms; unset = wait for a slot. */
  queueTimeoutMs?: number
}

interface Waiter {
  grant: () => void
  timer: ReturnType<typeof setTimeout> | null
}

export class ConcurrencyLimiter {
  private active = 0
  private rejected = 0
  private readonly queue: Waiter[] = []

  constructor(private readonly opts: LimiterOptions) {
    if (!Number.isInteger(opts.maxConcurrent) || opts.maxConcurrent < 1) throw new Error('maxConcurrent must be a whole number >= 1')
    if (!Number.isInteger(opts.maxQueue) || opts.maxQueue < 0) throw new Error('maxQueue must be a whole number >= 0')
  }

  /** LOCAL_LLM_MAX_CONCURRENCY (0 or unset = no limiter), LOCAL_LLM_MAX_QUEUE, LOCAL_LLM_QUEUE_TIMEOUT_MS. */
  static fromEnv(env: Env = process.env): ConcurrencyLimiter | null {
    const num = (name: string, fallback: number): number => {
      const raw = env[name]?.trim()
      if (!raw) return fallback
      const n = Number(raw)
      if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number >= 0, got ${JSON.stringify(raw)}`)
      return n
    }
    const maxConcurrent = num('LOCAL_LLM_MAX_CONCURRENCY', 0)
    if (maxConcurrent === 0) return null
    const queueTimeoutMs = num('LOCAL_LLM_QUEUE_TIMEOUT_MS', 0)
    return new ConcurrencyLimiter({
      maxConcurrent,
      maxQueue: num('LOCAL_LLM_MAX_QUEUE', maxConcurrent * 2),
      ...(queueTimeoutMs > 0 ? { queueTimeoutMs } : {}),
    })
  }

  /** Waits for a slot; resolves with its release function (call it exactly once). */
  acquire(): Promise<() => void> {
    if (this.active < this.opts.maxConcurrent) {
      this.active++
      return Promise.resolve(this.releaser())
    }
    if (this.queue.length >= this.opts.maxQueue) {
      this.rejected++
      return Promise.reject(new QueueFullError(`${this.active} running, ${this.queue.length} queued`))
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { grant: () => resolve(this.releaser()), timer: null }
      if (this.opts.queueTimeoutMs) {
        waiter.timer = setTimeout(() => {
          const i = this.queue.indexOf(waiter)
          if (i >= 0) this.queue.splice(i, 1)
          this.rejected++
          reject(new QueueFullError(`waited ${this.opts.queueTimeoutMs} ms for a slot`))
        }, this.opts.queueTimeoutMs)
      }
      this.queue.push(waiter)
    })
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire()
    try {
      return await fn()
    } finally {
      release()
    }
  }

  stats() {
    return {
      active: this.active,
      queued: this.queue.length,
      rejected: this.rejected,
      maxConcurrent: this.opts.maxConcurrent,
      maxQueue: this.opts.maxQueue,
      queueTimeoutMs: this.opts.queueTimeoutMs ?? null,
    }
  }

  private releaser(): () => void {
    let released = false
    return () => {
      if (released) return
      released = true
      const next = this.queue.shift()
      if (next) {
        if (next.timer) clearTimeout(next.timer)
        next.grant() // the slot passes straight to the next waiter
      } else {
        this.active--
      }
    }
  }
}

/**
 * Wraps fetch so each request holds a slot until its response body has been
 * read to the end, errored or been cancelled (a streamed answer keeps the GPU
 * slot busy for its whole length, not just until the headers arrive).
 */
export function limitedFetch(base: typeof fetch, limiter: ConcurrencyLimiter): typeof fetch {
  return async (input, init) => {
    const release = await limiter.acquire()
    let res: Response
    try {
      res = await base(input, init)
    } catch (e) {
      release()
      throw e
    }
    if (!res.body) {
      release()
      return res
    }
    const reader = res.body.getReader()
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await reader.read()
          if (done) {
            release()
            controller.close()
          } else {
            controller.enqueue(value)
          }
        } catch (e) {
          release()
          controller.error(e)
        }
      },
      cancel(reason) {
        release()
        return reader.cancel(reason)
      },
    })
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
}
