import { RegisterPage } from '@/lib/coworkers/register-page'
import { refused, route, saved } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The whole register as an Excel file. */
export const GET = route(async (c, _body, { id = '' }) => { const r = await new RegisterPage({ db: c.db }).download(c.who, id); return r.ok ? saved(r.value.name, r.value.bytes) : refused(r.say, 404) })
