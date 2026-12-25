import { helloSchema } from '@/lib/coworkers/computers'
import { linkRoute } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

export const POST = linkRoute(helloSchema, (link, signed) => link.hello(signed('hello')))
