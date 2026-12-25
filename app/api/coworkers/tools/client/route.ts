import type { NextRequest } from 'next/server'

import { clientDocument } from '@/lib/coworkers/oauth'
import { aboutForge } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Read by the sign-in servers of other services, without a login: who Forge is and where people are sent back to. Nothing else is in it. */
export const GET = (request: NextRequest) => aboutForge(request, clientDocument)
