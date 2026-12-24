import { z } from 'zod'

import { FIRM_FORM, FirmForm } from '@/lib/coworkers/memory-firm'
import { Notes } from '@/lib/coworkers/notes'
import { noteRefused } from '@/lib/coworkers/note-refused'
import { route, type Coworkers } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'
const form = (c: Coworkers): FirmForm => new FirmForm({ db: c.db, notes: new Notes({ db: c.db }) })

/** "About our firm": seven questions. An admin's answer counts at once, anybody else's is a suggestion. */
export const GET = route(async (c) => form(c).read(c.who))
export const POST = route(async (c, b) => { const r = await form(c).save(c.who, b.id, b.text); return r.ok ? { status: r.status } : noteRefused(r) },
  z.strictObject({ id: z.enum(FIRM_FORM.map((f) => f.id) as [typeof FIRM_FORM[number]['id'], ...Array<typeof FIRM_FORM[number]['id']>]), text: z.string().max(1000) }))
