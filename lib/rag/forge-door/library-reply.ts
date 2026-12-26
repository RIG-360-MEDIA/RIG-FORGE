/** What the door says about its library: passages, papers and office files. Checked at the boundary, like ./reply. */
import { z } from 'zod'

import { SOURCE } from './reply'

/** A place on the office drive. The app checks its own folder rules on it once more. */
const FILE = z.object({ server: z.string().min(1), path: z.string().startsWith('/') })

const PASSAGE = SOURCE.extend({
  heading: z.string().nullish().transform((v) => v ?? ''),
  body: z.string(),
  /** latest, change, draft, replaced, stopped, not_sure; office for a file of the firm. */
  code: z.string().default(''),
  /** How the paper stands, in words. */
  standing: z.string().nullish().transform((v) => v ?? ''),
  /** Whose rule it is. */
  place: z.string().nullish().transform((v) => v ?? ''),
  /** It counts only in this town or state inside the asked place. */
  only_in: z.string().nullish(),
  /** A table: how far it was held against its page. Empty for plain text. */
  table: z.enum(['', 'sure', 'partly', 'unchecked']).default(''),
  /** A later paper changes it, or may change it. */
  changed: z.boolean().default(false),
  file: FILE.nullish(),
})
export type Passage = z.infer<typeof PASSAGE>

const PAPER = z.object({
  paper: z.number().int(),
  title: z.string(),
  of_place: z.string(),
  place: z.number().int(),
  state: z.string(),
  role: z.string(),
  code: z.string(),
  standing: z.string().nullish().transform((v) => v ?? ''),
  dated: z.string().nullish().transform((v) => v ?? null),
  first: z.number().int(),
  last: z.number().int(),
})
export type Paper = z.infer<typeof PAPER>

const LIBRARY = z.object({ name: z.string(), states: z.number().int().nonnegative() })
export type LibraryIs = z.infer<typeof LIBRARY>

export const FOUND = z.object({ library: LIBRARY, place: z.string(), held: z.boolean(), passages: z.array(PASSAGE) })
export const PAPERS = z.object({ library: LIBRARY, place: z.string(), papers: z.array(PAPER) })
export const PAGES = z.object({ first: z.number().int(), last: z.number().int(), cut: z.boolean(), passages: z.array(PASSAGE) })
export const FILES = z.object({ files: z.array(PASSAGE.extend({ file: FILE })) })
export type OfficeFile = z.infer<typeof FILES>['files'][number]
