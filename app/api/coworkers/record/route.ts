import { recordOf } from '@/lib/coworkers/record-view'
import { recordAsk } from '@/lib/coworkers/record-ask'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const GET = route(async (c, _body, _params, request) => {
  const ask = recordAsk.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  return ask.success ? recordOf(c.db, c.who, ask.data) : refused('Something is missing or wrong in this request.', 400)
})
