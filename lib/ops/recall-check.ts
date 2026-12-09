/**
 * Scheduled search-recall check (gap F9): a few client questions from the
 * acceptance set (eval/data/acceptance-latest.jsonl) whose source document is
 * known. Retrieval only, no answer is written, so it costs no provider tokens.
 * A question passes when its source document is among the passages found.
 */

export interface RecallProbe {
  id: string
  question: string
  state?: string
  area?: 'central'
  /** The source document's file name (case-insensitive match on the passage path). */
  file: string
}

export const RECALL_PROBES: RecallProbe[] = [
  { id: 'acc-uk01-far-res-plains', state: 'Uttarakhand', file: 'MDDA Compiled_byelaws_uttarakhand.pdf', question: 'What is the maximum permissible FAR for a 1200 sq m single residential plot in Dehradun (plains), MDDA area?' },
  { id: 'acc-uk05-setback-front-res', state: 'Uttarakhand', file: 'MDDA Compiled_byelaws_uttarakhand.pdf', question: 'Dehradun plains mein 900 sqm residential plot hai, front setback kitna chhodna padega?' },
  { id: 'acc-uk07-parking-hospital', state: 'Uttarakhand', file: 'MDDA Compiled_byelaws_uttarakhand.pdf', question: 'How many ECS per 100 sq m of covered area are required for a nursing home in Dehradun plains?' },
  { id: 'acc-up01-far-res', state: 'Uttar Pradesh', file: 'uttarpradesh bylaws.pdf', question: 'What is the base FAR for a 400 sq m residential plot (single unit) in Lucknow?' },
  { id: 'acc-up04-setback-rear-res', state: 'Uttar Pradesh', file: 'uttarpradesh bylaws.pdf', question: 'Minimum rear setback for a 250 sq m residential plot in Lucknow?' },
  { id: 'acc-cen02-metro-kiosk', area: 'central', file: 'NBC AMENDMENT.pdf', question: 'Under NBC Part 4, above what area must a commercial kiosk inside a metro station be treated as a separate occupancy?' },
]

/** Fewer hits than this fails the check (one miss is tolerated). */
export const RECALL_MIN_HITS = RECALL_PROBES.length - 1

export interface ProbeResult {
  id: string
  hit: boolean
  rank: number | null
  error?: string
}

/** 1-based rank of the first passage from the probe's document, or null. */
export function rankOf(probe: RecallProbe, paths: string[]): number | null {
  const want = probe.file.toLowerCase()
  const i = paths.findIndex((p) => {
    const lower = p.toLowerCase()
    return lower === want || lower.endsWith(`/${want}`)
  })
  return i === -1 ? null : i + 1
}

export function recallSummary(results: ProbeResult[]): { ok: boolean; hits: number; of: number; min: number; missed: string[] } {
  const hits = results.filter((r) => r.hit).length
  return { ok: hits >= RECALL_MIN_HITS, hits, of: results.length, min: RECALL_MIN_HITS, missed: results.filter((r) => !r.hit).map((r) => r.id) }
}
