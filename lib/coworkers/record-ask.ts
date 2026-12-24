/** What the page may ask of the record. Words from the address line are checked here before they come near a query. */
import { z } from 'zod'

const flag = z.enum(['yes', 'no']).default('no').transform((v) => v === 'yes')
export const recordAsk = z.object({
  firm: flag, alone: flag, reads: flag,
  outcome: z.enum(['done', 'blocked', 'not-done', 'open', 'unsure', 'unknown']).nullable().default(null),
  /** Whole days, in Indian time. */
  from: z.iso.date().nullable().default(null), to: z.iso.date().nullable().default(null),
  /** One person counts only for an admin who looks at the whole firm. */
  userId: z.string().min(1).max(60).nullable().default(null), projectId: z.string().min(1).max(60).nullable().default(null),
  /** Where the last page ended: a time and an id. */
  before: z.string().max(120).regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\|[\w:-]{1,80}$/).nullable().default(null),
}).strict()
