/**
 * The live picture as one long answer: each new picture goes to the page the moment it is there, so nobody has to ask again
 * and again. It ends by itself after a while and the page begins the next one; every picture is asked for with the same
 * checks as a single one, so a job that was taken away from the person ends it too.
 */
const LONGEST_MS = 55_000
const WAIT_MS = 6_000

/** `next`: the picture after number `since`, or null when it is no longer the person's. */
export async function pictureStream<P extends { open: boolean; no: number }>(next: (since: number | undefined, waitMs: number) => Promise<P | null>, since: number | undefined, gone: AbortSignal, o: { longestMs?: number; waitMs?: number; whyOf?: (e: unknown) => string } = {}): Promise<Response | null> {
  // The first one before anything is answered: a refusal is then an ordinary refusal.
  const first = await next(since, 0)
  if (!first) return null
  const end = Date.now() + (o.longestMs ?? LONGEST_MS)
  const words = new TextEncoder()
  let over = false
  let last: P = first
  let told = false
  const line = (v: unknown): Uint8Array => words.encode(`data: ${JSON.stringify(v)}\n\n`)
  const body = new ReadableStream<Uint8Array>({
    // Asked only when the page took the one before, so a slow network gets fewer pictures and never a queue of old ones.
    async pull(to) {
      if (!told) { told = true; to.enqueue(line(first)); if (first.open) return }
      if (over || gone.aborted || !last.open || Date.now() >= end) { over = true; to.close(); return }
      try {
        const p = await next(last.no, o.waitMs ?? WAIT_MS)
        if (over) return
        if (!p) { over = true; to.close(); return }
        last = p
        // Also without a new picture: the page sees that the line lives, and how long the browser stays open.
        to.enqueue(line(p))
      } catch (e) {
        if (over) return
        over = true
        to.enqueue(line({ why: o.whyOf?.(e) ?? 'own-browser-broken' }))
        to.close()
      }
    },
    cancel() { over = true },
  }, { highWaterMark: 0 })
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } })
}
