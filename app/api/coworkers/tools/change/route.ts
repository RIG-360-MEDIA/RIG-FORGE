import { z } from 'zod'

import { Plugins, type PluginResult } from '@/lib/coworkers/plugins'
import { RISKS } from '@/lib/coworkers/tools'
import { refused, route } from '@/lib/coworkers/web'

const id = z.string().max(60)
const test = z.object({ action: z.string().min(1).max(80), details: z.record(z.string().max(100), z.unknown()) }).strict().optional()
const change = z.discriminatedUnion('what', [
  z.object({ what: z.enum(['on', 'off', 'back', 'again', 'remove']), id }).strict(),
  z.object({ what: z.literal('accept'), id, fingerprint: z.string().length(64), choices: z.array(z.object({ name: z.string().max(80), risk: z.enum(RISKS), on: z.boolean() }).strict()).max(100), test }).strict(),
  z.object({ what: z.literal('try'), id, test }).strict(),
  z.object({ what: z.literal('try-all') }).strict(),
  z.object({ what: z.literal('key'), id, secret: z.string().min(1).max(4000), secretHeader: z.string().max(50).optional() }).strict(),
  z.object({ what: z.literal('edit'), id, actions: z.array(z.unknown()).min(1).max(100) }).strict(),
])
export const POST = route(async (c, b) => {
  const p = new Plugins({ db: c.db })
  if (b.what === 'try-all') { const all = await p.tryAll(c.who); return all.ok ? { asked: all.asked, without: all.without } : refused(all.why) }
  const doIt = (): Promise<PluginResult> => {
    switch (b.what) {
      case 'accept': return p.review(c.who, b.id, b)
      case 'edit': return p.edit(c.who, b.id, b.actions)
      case 'back': return p.back(c.who, b.id)
      case 'again': return p.again(c.who, b.id)
      case 'try': return p.tryOut(c.who, b.id, b.test ?? null)
      case 'key': return p.newKey(c.who, b.id, b)
      case 'remove': return p.remove(c.who, b.id)
      default: return p.turn(c.who, b.id, b.what === 'on')
    }
  }
  const r = await doIt()
  return r.ok ? { ok: true } : refused(r.why === 'not-found' ? 'content-changed' : r.why)
}, change)
