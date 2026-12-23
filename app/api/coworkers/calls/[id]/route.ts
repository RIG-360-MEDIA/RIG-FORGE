import { takeCall } from '@/lib/coworkers/calls'
import { callRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Another program calls here to start a job. No login: only the signature counts (see call-sign.ts). */
export const POST = callRoute((o, id, head, body) => takeCall(o, id, head, body))
