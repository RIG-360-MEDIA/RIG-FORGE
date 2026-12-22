import { z } from 'zod'

import { Plugins } from '@/lib/coworkers/plugins'
import { PLATFORMS, SOCIAL_ADDRESS } from '@/lib/coworkers/platforms'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Added tools. Empty for anyone who is not an admin. */
export const GET = route(async (c) => ({ tools: await new Plugins({ db: c.db }).list(c.who) }))

const secret = z.string().min(1).max(4000).nullable()
const add = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mcp'), name: z.string().min(1).max(60), address: z.string().max(500), secret, secretHeader: z.string().max(50) }).strict(),
  z.object({ kind: z.literal('service'), name: z.string().min(1).max(60), address: z.string().max(500), secret, secretHeader: z.string().max(50), actions: z.array(z.unknown()).min(1).max(100) }).strict(),
  z.object({ kind: z.literal('social'), name: z.string().min(1).max(60), secret: z.string().min(1).max(4000), platform: z.enum(Object.keys(PLATFORMS) as [keyof typeof PLATFORMS, ...Array<keyof typeof PLATFORMS>]), account: z.string().regex(/^[0-9]{3,40}$/) }).strict(),
])
export const POST = route(async (c, b) => {
  const r = await new Plugins({ db: c.db }).add(c.who, b.kind === 'social'
    ? { kind: 'social', name: b.name, address: SOCIAL_ADDRESS, secret: b.secret, secretHeader: 'authorization', settings: { platform: b.platform, account: b.account }, actions: [] }
    : { kind: b.kind, name: b.name, address: b.address, secret: b.secret, secretHeader: b.secretHeader, settings: {}, actions: b.kind === 'service' ? b.actions : [] })
  return r.ok ? { id: r.id } : refused(r.why)
}, add)
