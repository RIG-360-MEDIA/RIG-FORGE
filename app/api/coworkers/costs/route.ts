import { z } from 'zod'

import { firmCosts } from '@/lib/coworkers/costs'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00+05:30`)))
const DAY = 86_400_000

/** What the models cost the firm, by model, person and job. `from` and `to` are whole days in Indian time; without them, the last 30 days. */
export const GET = route(async (c, _body, _params, request) => {
  const ask = z.object({ from: day.optional(), to: day.optional() }).strict().safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!ask.success) return refused('Something is missing or wrong in this request.', 400)
  const to = ask.data.to ? new Date(Date.parse(`${ask.data.to}T00:00:00+05:30`) + DAY) : new Date()
  const from = ask.data.from ? new Date(`${ask.data.from}T00:00:00+05:30`) : new Date(to.getTime() - 30 * DAY)
  if (from >= to || to.getTime() - from.getTime() > 400 * DAY) return refused('bad-days', 400)
  return (await firmCosts(c.db, c.who, { from, to })) ?? refused('not-allowed', 403)
})
