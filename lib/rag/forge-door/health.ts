/** The two search checks of the monitor, asked of the new library. */
import { RECALL_MIN_HITS, RECALL_PROBES, recallSummary, type ProbeResult } from '@/lib/ops/recall-check'

import { openDoor } from './client'
import type { DoorAccess } from './config'
import { libraryTrouble } from './library'
import { readerFor } from './readers'
import { APP_READER } from './tools'

const PROBE = 'front setback for a 500 sq m residential plot'
const READERS = [readerFor({ id: APP_READER })]

/**
 * What a right passage must speak of. The papers have other names in the new
 * library, so this proves that the rules of the place are found, not that it is
 * one certain paper; the exam of the library measures that.
 */
const SPEAKS_OF: Record<string, RegExp> = {
  'acc-uk01-far-res-plains': /\bF\.?A\.?R\b|floor area ratio/i,
  'acc-uk05-setback-front-res': /set[\s-]?back|front/i,
  'acc-uk07-parking-hospital': /\bE\.?C\.?S\b|parking/i,
  'acc-up01-far-res': /\bF\.?A\.?R\b|floor area ratio/i,
  'acc-up04-setback-rear-res': /set[\s-]?back|rear/i,
  'acc-cen02-metro-kiosk': /kiosk/i,
}

export async function searchHealth(access: DoorAccess): Promise<{ report: Record<string, unknown>; failures: string[] }> {
  const door = openDoor(access)
  const failures: string[] = []
  const states = await door.states(READERS)
  const wrong = states.kind === 'states' ? libraryTrouble(states.library, access.library) : null
  if (states.kind !== 'states') failures.push(`library: ${states.kind}`)
  else if (wrong) failures.push(`library: ${wrong}`)
  else if (!states.states.some((s) => s.papers > 0)) failures.push('library: no state holds a paper')
  const at = Date.now()
  const got = await door.search({ readers: READERS, question: PROBE, how_many: 5 })
  const hits = got.kind === 'got' ? got.passages.length : 0
  if (got.kind !== 'got') failures.push(`search: ${got.kind}`)
  else if (hits === 0) failures.push('search: no results for the probe question')
  return {
    failures,
    report: {
      engine: 'forge-door',
      library: states.kind === 'states' ? { ...states.library, held: states.states.filter((s) => s.papers > 0).length } : { error: states.kind },
      search: got.kind === 'got' ? { searchMs: Date.now() - at, hits } : { error: got.kind },
    },
  }
}

export async function recallHealth(access: DoorAccess): Promise<ReturnType<typeof recallSummary> & { engine: string; proves: string; results: ProbeResult[] }> {
  const door = openDoor(access)
  const results: ProbeResult[] = []
  // One at a time: this shares the machine with real users.
  for (const probe of RECALL_PROBES) {
    const got = await door.search({ readers: READERS, question: probe.question, how_many: 8, place: probe.state ? { name: probe.state } : { country: true } })
    if (got.kind !== 'got') { results.push({ id: probe.id, hit: false, rank: null, error: got.kind }); continue }
    const at = got.passages.findIndex((p) => SPEAKS_OF[probe.id]?.test(`${p.heading} ${p.body}`))
    const wrong = libraryTrouble(got.library, access.library) ?? (got.held ? null : 'this state is not held')
    results.push({ id: probe.id, hit: at >= 0 && !wrong, rank: at >= 0 ? at + 1 : null, ...(wrong ? { error: wrong } : {}) })
  }
  return { engine: 'forge-door', proves: `rules of the place that speak of the subject, ${RECALL_MIN_HITS} of ${RECALL_PROBES.length} needed`, ...recallSummary(results), results }
}
