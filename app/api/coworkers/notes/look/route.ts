import { z } from 'zod'

import { Notes } from '@/lib/coworkers/notes'
import { refused, route } from '@/lib/coworkers/web'

/** Before something is forgotten: where else it stands. Or what was true when, all of it or on one day. */
export const POST = route(async (c, b) => {
  const notes = new Notes({ db: c.db })
  if (b.what === 'history') { const versions = await notes.history(c.who, b.id); return versions.length > 0 ? { versions } : refused('not-allowed', 404) }
  if (b.what === 'day') { if (!(await notes.history(c.who, b.id))[0]) return refused('not-allowed', 404); return { version: await notes.asOf(c.who, b.id, b.day) } }
  const places = await notes.places(c.who, b.id)
  return places ? { places } : refused('not-allowed', 404)
}, z.discriminatedUnion('what', [z.strictObject({ id: z.string().max(60), what: z.enum(['places', 'history']) }), z.strictObject({ id: z.string().max(60), what: z.literal('day'), day: z.iso.date() })]))
