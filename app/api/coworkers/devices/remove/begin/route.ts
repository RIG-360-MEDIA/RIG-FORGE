import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** The question one of the person's devices has to answer before a device can be taken off. */
export const POST = route((c) => c.passkeys.beginRemove(c.who))
