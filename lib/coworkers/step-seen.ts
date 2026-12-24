/** What a step found that the person should see without opening it: what is in a file it made, and what looks wrong there. */
import { z } from 'zod'

import { PLANTED_NOTE } from './planted'

export interface Seen {
  /** A file this step made, read back. No faults: Forge found nothing. */
  made: { name: string; holds: string; faults: string[] } | null
  /** A few words behind the step. */
  words: string | null
  /** Somebody tried to give the coworker orders through a page, a file or an email. */
  planted: boolean
  /** The notes of a meeting are whole: they can be opened. */
  meeting: boolean
}

/** Only small parts of a result: it may be long, and the page asks every two seconds. `a` is the action. */
export const SEEN = `jsonb_build_object('name', a."result"->'name', 'holds', a."result"->'holds', 'faults', a."result"->'faults', 'notes', a."result"->'notes', 'next', a."result"->'next',
  'found', CASE WHEN a."tool" = 'web' AND jsonb_typeof(a."result"->'found') = 'array' THEN jsonb_array_length(a."result"->'found') END,
  'open', CASE WHEN a."tool" = 'web' AND jsonb_typeof(a."result"->'open') = 'array' THEN jsonb_array_length(a."result"->'open') END,
  'kind', CASE WHEN a."tool" IN ('web','page','site') THEN a."result"->'kind' END)`

/** What the site really showed. Only "no records" means that there is nothing. */
const SITE: Readonly<Record<string, string>> = {
  'no-records': 'nothing found there', 'session-expired': 'the site had signed you out', 'sign-in': 'the site wants a sign-in', 'robot-check': 'the site asks whether a person is there', 'not-working': 'the site did not work', blank: 'the page was empty',
}
const text = z.string().max(4000)
const made = z.object({ name: text, holds: text, faults: z.array(text).max(200) })
const counted = z.object({ found: z.number(), open: z.number() })
const kind = z.object({ kind: z.string() })
const notes = z.object({ notes: z.array(z.unknown()) })
/** Some tools say it in their words about what to do next. */
const said = z.object({ next: z.string() })
const last = z.object({ next: z.null() })

export function seenOf(s: { tool: string; action: string; status: string; seen: unknown }): Seen | null {
  if (s.status !== 'done') return null
  const [m, c, k, n] = [made.safeParse(s.seen), counted.safeParse(s.seen), kind.safeParse(s.seen), notes.safeParse(s.seen)]
  const more = said.safeParse(s.seen)
  const words = c.success ? `${c.data.found} found${c.data.open > 0 ? `, ${c.data.open} still open` : ''}` : k.success && Object.hasOwn(SITE, k.data.kind) ? SITE[k.data.kind]! : null
  const out: Seen = { made: m.success ? m.data : null, words, planted: (n.success && n.data.notes.includes(PLANTED_NOTE)) || (more.success && more.data.next.includes(PLANTED_NOTE)), meeting: s.tool === 'files' && s.action === 'meeting' && last.safeParse(s.seen).success }
  return out.made || out.words || out.planted || out.meeting ? out : null
}
