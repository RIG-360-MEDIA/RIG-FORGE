/**
 * What a person showed on a website, as the steps a coworker would have done for it: from these the same program writes ready
 * steps as from a coworker's own work. Nothing is guessed; what cannot be repeated one way is refused there.
 */
import { siteOf, type DoneStep } from './browser-steps'
import type { ShownStep } from './step-words'

/** Boxes without a name cannot be found again. */
const NAMELESS = 'a box'

const row = (action: string, args: Record<string, unknown>, address: string): DoneStep => ({ action, args, result: { address } })

export function doneFromShown(shown: readonly ShownStep[]): DoneStep[] {
  const out: DoneStep[] = []
  let here = ''
  for (const s of shown) {
    if (s.how === 'said') continue
    // An older add-on does not tell where a step was done.
    if (!s.address) return []
    const last = out.at(-1), moved = here !== '' && siteOf(s.address) !== siteOf(here)
    // Where the step before it led.
    if (last && !moved) last.result = { address: s.address }
    here = s.address
    if (out.length === 0 || moved || (s.how === 'open' && s.came === 'typed')) out.push(row('open', { address: s.address }, s.address))
    else if (s.how === 'open' && s.came === 'back') out.push(row('back', {}, s.address))
    else if (s.how === 'open' && s.came === 'tab') out.push(row('here', {}, s.address))
    // Words that were filled in and then sent as a question: one step, a search.
    else if (s.how === 'open' && s.came === 'asked' && last?.action === 'press' && out.at(-2)?.action === 'type') out.splice(-2, 2, { action: 'search', args: { ...out.at(-2)!.args, ...last.args }, result: last.result })
    if (s.how === 'open') continue
    if (s.what === NAMELESS) return []
    if (s.how === 'press') { out.push(row('press', { name: s.what }, s.address)); continue }
    const now = out.at(-1)!
    if (now.action === 'type') now.args = { values: { ...(now.args.values as object), [s.what]: '' } }
    else out.push(row('type', { values: { [s.what]: '' } }, s.address))
  }
  return out
}
