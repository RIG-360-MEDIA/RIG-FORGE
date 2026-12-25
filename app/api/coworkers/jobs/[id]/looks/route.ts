import { FirmChecks } from '@/lib/coworkers/firm-checks'
import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** What the reader with the firm's checks said about the finished files and the answer of this job. Quotes come from the work: show them as text. */
export const GET = route(async (c, _body, params) => ({ looks: await new FirmChecks({ db: c.db }).looks(c.who, params.id ?? '') }))
