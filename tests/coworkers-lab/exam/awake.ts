// The exam with the owner's own model runs on his computer, and that may go to sleep. A job it slept through has lost an hour
// in the middle of a question: its time is wrong and its calls are cut off, so it says nothing about the model.

/** Watches the clock while a job is sat. `end` gives the longest time in which nothing at all ran here. */
export function watchClock(everyMs = 5_000, now: () => number = Date.now): { end: () => number } {
  let last = now()
  let most = 0
  const look = (): void => { const t = now(); most = Math.max(most, t - last - everyMs); last = t }
  const timer = setInterval(look, everyMs)
  timer.unref()
  return { end: () => { clearInterval(timer); look(); return Math.max(0, most) } }
}
/** Longer than any pause of a busy computer. */
export const SLEPT_MS = 120_000
