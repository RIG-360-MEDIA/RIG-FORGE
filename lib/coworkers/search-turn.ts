/** Two search services, one after the other: when the first does not work, the second is asked, and the first is left alone for a while. */
import type { SearchService } from './tools-web'
import { NotDoneError } from './tools'

const REST_MS = 2 * 60_000

/** The first that answers counts, also when it found nothing. `onFail`: so that a service that is always down is noticed. */
export function searchInTurn(services: readonly SearchService[], o: { now?: () => number; onFail?: (which: number, error: unknown) => void } = {}): SearchService {
  const now = o.now ?? Date.now
  const rests = services.map(() => 0)
  return async (words, kind, signal) => {
    let last: unknown = new NotDoneError('search-not-set-up')
    const at = now()
    const order = services.map((_, i) => i).sort((a, b) => Number(rests[a]! > at) - Number(rests[b]! > at) || a - b)
    for (const i of order) {
      try {
        const found = await services[i]!(words, kind, signal)
        rests[i] = 0
        return found
      } catch (e) {
        if (signal.aborted) throw e
        last = e
        rests[i] = now() + REST_MS
        o.onFail?.(i + 1, e)
      }
    }
    throw last
  }
}
