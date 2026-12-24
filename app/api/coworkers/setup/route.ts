import { firmSetup } from '@/lib/coworkers/firm-setup'
import { refused, route } from '@/lib/coworkers/web'
import { isNasEnabled, nasOrgId } from '@/lib/nas/client'

export const dynamic = 'force-dynamic'

/** What is ready and what is missing in this firm, worked out now. Admins only. */
export const GET = route(async (c) => (await firmSetup(c.db, c.who, { companyFiles: isNasEnabled() && nasOrgId() === c.who.orgId })) ?? refused('not-allowed', 403))
