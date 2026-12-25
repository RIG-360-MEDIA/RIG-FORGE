import { AutodeskSignIns } from '@/lib/coworkers/autodesk-sign-in'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The person comes back from Autodesk. It leads straight on to the page, so the code does not stay in the address bar. */
export const GET = route(async (c, _body, _params, request) => {
  const p = request.nextUrl.searchParams
  const one = (name: string): string | null => (p.getAll(name).length === 1 ? p.get(name) : null)
  const r = await new AutodeskSignIns({ db: c.db, clientId: c.autodeskId }).cameBack(c.who, { state: one('state'), code: one('code'), error: p.get('error'), description: p.get('error_description') })
  return new Response(null, { status: 303, headers: { location: `/dashboard/coworkers?autodesk=${r.ok ? 'yes' : encodeURIComponent(r.why)}`, 'referrer-policy': 'no-referrer' } })
})
