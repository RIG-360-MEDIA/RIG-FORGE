import { z } from 'zod'

import { Plugins, SOCIAL_TEST } from '@/lib/coworkers/plugins'
import { PLATFORMS, SOCIAL_ADDRESS } from '@/lib/coworkers/platforms'
import { READY_MADE } from '@/lib/coworkers/ready-made'
import { refused, route } from '@/lib/coworkers/web'

export const dynamic = 'force-dynamic'

/** Added tools, empty for anyone who is not an admin, and the services an admin can add with only a key. */
export const GET = route(async (c) => ({
  tools: await new Plugins({ db: c.db }).list(c.who),
  ready: Object.values(READY_MADE).map((r) => ({ id: r.id, name: r.name, about: r.about, key: r.key, actions: r.actions.map((a) => ({ name: a.name, describe: a.describe, risk: a.risk })) })),
}))

const secret = z.string().min(1).max(4000).nullable()
/** "Test with this": one reading action with its details. Without it the tool is on at once and counts as not tried. */
const test = z.object({ action: z.string().min(1).max(80), details: z.record(z.string().max(100), z.unknown()) }).strict().optional()
const add = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mcp'), name: z.string().min(1).max(60), address: z.string().max(500), secret, secretHeader: z.string().max(50) }).strict(),
  z.object({ kind: z.literal('service'), name: z.string().min(1).max(60), address: z.string().max(500), secret, secretHeader: z.string().max(50), actions: z.array(z.unknown()).min(1).max(100), test }).strict(),
  z.object({ kind: z.literal('social'), name: z.string().min(1).max(60), secret: z.string().min(1).max(4000), platform: z.enum(Object.keys(PLATFORMS) as [keyof typeof PLATFORMS, ...Array<keyof typeof PLATFORMS>]), account: z.string().regex(/^[0-9]{3,40}$/) }).strict(),
  z.object({ kind: z.literal('ready'), ready: z.enum(Object.keys(READY_MADE) as [keyof typeof READY_MADE, ...Array<keyof typeof READY_MADE>]), name: z.string().min(1).max(60).optional(), secret: z.string().min(1).max(4000) }).strict(),
])
export const POST = route(async (c, b) => {
  const made = b.kind === 'ready' ? READY_MADE[b.ready] : null
  if (b.kind === 'ready' && made) {
    const r = await new Plugins({ db: c.db }).add(c.who, { kind: 'service', name: b.name ?? made.name, address: made.address, secret: b.secret, secretHeader: made.secretHeader, settings: { ready: made.id }, actions: made.actions, test: made.test, staysOff: true })
    return r.ok ? { id: r.id } : refused(r.why)
  }
  if (b.kind === 'ready') return refused('not-found', 404)
  const r = await new Plugins({ db: c.db }).add(c.who, b.kind === 'social'
    ? { kind: 'social', name: b.name, address: SOCIAL_ADDRESS, secret: b.secret, secretHeader: 'authorization', settings: { platform: b.platform, account: b.account }, actions: [], test: SOCIAL_TEST }
    : { kind: b.kind, name: b.name, address: b.address, secret: b.secret, secretHeader: b.secretHeader, settings: {}, actions: b.kind === 'service' ? b.actions : [], test: b.kind === 'service' ? b.test : null })
  return r.ok ? { id: r.id } : refused(r.why)
}, add)
