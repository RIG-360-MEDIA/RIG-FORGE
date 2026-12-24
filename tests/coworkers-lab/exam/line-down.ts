// Did the machine of the model go away while this one task was at work? Then the task says nothing about the model: it is
// dropped and sat again. Each task has its own answer, also when several run in one program.
import { AsyncLocalStorage } from 'node:async_hooks'

const tasks = new AsyncLocalStorage<{ why: string | null }>()

export const isDown = (): boolean => (tasks.getStore()?.why ?? null) !== null
export function markDown(why: string): void { const t = tasks.getStore(); if (t) t.why ??= why }
export async function watched<T>(run: () => Promise<T>): Promise<{ got: T | null; error: unknown; down: string | null }> {
  const t: { why: string | null } = { why: null }
  try { return { got: await tasks.run(t, run), error: null, down: t.why } } catch (error) { return { got: null, error, down: t.why } }
}

/** So many at the same moment, in the whole program. Who is stopped while waiting takes no place. */
export function places(most: number): <T>(signal: AbortSignal, run: () => Promise<T>) => Promise<T> {
  let free = most
  const line: Array<() => void> = []
  const enter = (signal: AbortSignal): Promise<void> => {
    signal.throwIfAborted()
    if (free > 0) { free--; return Promise.resolve() }
    return new Promise((ok, no) => {
      const mine = (): void => { signal.removeEventListener('abort', gone); ok() }
      const gone = (): void => { line.splice(line.indexOf(mine), 1); no(signal.reason as Error) }
      line.push(mine)
      signal.addEventListener('abort', gone, { once: true })
    })
  }
  return async (signal, run) => {
    await enter(signal)
    try { return await run() } finally { const next = line.shift(); if (next) next(); else free++ }
  }
}
