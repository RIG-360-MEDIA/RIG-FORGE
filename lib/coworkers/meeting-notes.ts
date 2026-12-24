/** The notes of a meeting as the page shows them: three lists, each line with the exact words it comes from. */
import { z } from 'zod'

const T = z.string()
const said = T.nullish().transform((v) => v?.trim() || null)
const line = z.object({ kind: z.enum(['decision', 'action', 'question']), what: T, who: said, by: said, words: T, doubt: said })
const notes = z.object({ lines: z.array(line), changed: z.array(z.object({ what: T, why: T })) })
export type MeetingNotes = z.output<typeof notes>

export function meetingNotes(result: unknown): MeetingNotes | null {
  const r = notes.safeParse(result)
  return r.success ? r.data : null
}
