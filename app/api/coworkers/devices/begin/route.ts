import { route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = route((c) => c.passkeys.beginAdd(c.who, c.email))
