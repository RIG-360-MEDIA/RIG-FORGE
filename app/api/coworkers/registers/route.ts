import { z } from 'zod'

import { RegisterPage, type PageAnswer, type PageWhy } from '@/lib/coworkers/register-page'
import { KINDS } from '@/lib/coworkers/register-values'
import { refused, route, type Coworkers } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'
const page = (c: Coworkers): RegisterPage => new RegisterPage({ db: c.db })
const STATUS: Readonly<Record<PageWhy, number>> = { 'not-possible': 422, 'changed-meanwhile': 409, 'needs-senior': 409, 'on-hold': 409, 'not-found': 404, 'not-allowed': 404 }
/** The words for a no are written for the person, so they go out as they are. */
const said = <X>(r: PageAnswer<X>) => (r.ok ? { value: r.value } : refused(r.say, STATUS[r.why]))

/** All registers of this person. */
export const GET = route(async (c) => ({ registers: await page(c).list(c.who) }))

const id = z.string().min(1).max(60)
const cell = z.union([z.string().max(5000), z.number(), z.boolean(), z.null()])
const state = z.enum(['open', 'closed'])
const body = z.discriminatedUnion('what', [
  z.strictObject({ what: z.literal('open'), id, state: z.enum(['open', 'closed', 'all']), words: z.string().max(200), sort: z.strictObject({ column: z.string().max(200), down: z.boolean() }).nullable(), page: z.int().min(0).max(1000) }),
  z.strictObject({ what: z.literal('story'), id, rowId: id }),
  z.strictObject({ what: z.literal('make'), name: z.string().trim().min(1).max(200), columns: z.array(z.strictObject({ name: z.string().trim().min(1).max(200), kind: z.enum(KINDS), key: z.boolean() })).min(1).max(60), scope: z.enum(['me', 'project', 'firm']), projectId: id.nullable() }),
  /** `press`: a new word for each press, so a second try puts nothing in twice. */
  z.strictObject({ what: z.literal('add'), id, columns: z.array(z.string().max(200)).min(1).max(60), rows: z.array(z.array(cell).max(60)).min(1).max(500), press: z.string().min(8).max(80) }),
  z.strictObject({ what: z.literal('change'), id, rowId: id, ver: z.int().min(1), cells: z.array(cell).max(60), state }),
  z.strictObject({ what: z.literal('delete-row'), id, rowId: id, ver: z.int().min(1) }),
  z.strictObject({ what: z.enum(['agree', 'delete']), id }),
])
/** Looking into one, and changing it by hand. The rights are the same as for a coworker. */
export const POST = route(async (c, b) => {
  const p = page(c)
  switch (b.what) {
    case 'open': return said(await p.open(c.who, b.id, { state: b.state, words: b.words, where: [], sort: b.sort, page: b.page }))
    case 'story': return said(await p.story(c.who, b.id, b.rowId))
    case 'make': return said(await p.make(c.who, b))
    case 'add': return said(await p.put(c.who, b.id, { how: 'add', columns: b.columns, rows: b.rows, press: b.press }))
    case 'change': return said(await p.change(c.who, b.id, b))
    case 'delete-row': return said(await p.deleteRow(c.who, b.id, b))
    case 'agree': return said(await p.agree(c.who, b.id))
    case 'delete': return said(await p.delete(c.who, b.id))
  }
}, body)
