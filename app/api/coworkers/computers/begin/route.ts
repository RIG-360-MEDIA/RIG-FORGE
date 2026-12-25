import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** A code for the add-on. A computer can act for this person, so an old or borrowed sign-in is not enough. */
export const POST = route((c) => (!c.canConnect ? Promise.resolve(refused('not-set-up')) : !c.fresh ? Promise.resolve(refused('sign-in-again')) : c.link.beginPairing(c.who)))
