/** Social media accounts (T31), the sample for tools written by us. Today: Facebook pages, and reading and answering on Instagram. */
import { z } from 'zod'

import { OutboundError } from './outbound'
import type { PluginFetcher } from './plugin-client'
import { PLATFORMS, SOCIAL_ADDRESS, type Platform } from './platforms'
import { keyOf, type Plugin } from './plugins'
import { NotDoneError } from './tools'

export { PLATFORMS }

export interface Post { id: string; text: string; at: string; link: string | null; likes: number | null; comments: number | null; shares: number | null }
export interface Comment { id: string; by: string | null; text: string; at: string }
export interface Picture { name: string; type: 'png' | 'jpg'; bytes: Buffer; describe: string }

const count = z.object({ summary: z.object({ total_count: z.number() }).partial().optional() }).optional()
const fbPosts = z.object({ data: z.array(z.object({ id: z.string(), message: z.string().optional(), created_time: z.string(), permalink_url: z.string().optional(), shares: z.object({ count: z.number() }).optional(), likes: count, comments: count })) })
const igPosts = z.object({ data: z.array(z.object({ id: z.string(), caption: z.string().optional(), timestamp: z.string(), permalink: z.string().optional(), like_count: z.number().optional(), comments_count: z.number().optional() })) })
const fbComments = z.object({ data: z.array(z.object({ id: z.string(), message: z.string().optional(), created_time: z.string(), from: z.object({ name: z.string() }).partial().optional() })) })
const igComments = z.object({ data: z.array(z.object({ id: z.string(), text: z.string().optional(), timestamp: z.string(), username: z.string().optional() })) })
const made = z.object({ id: z.string(), post_id: z.string().optional() })
const ID = /^[0-9]+(_[0-9]+)?$/
const ADDRESS_MS = 8000

export const platformOf = (p: Plugin): Platform => (p.settings.platform === 'instagram' ? 'instagram' : 'facebook')

export function socialDoor(fetcher: PluginFetcher) {
  const call = async <T>(p: Plugin, shape: z.ZodType<T>, path: string, o: { method?: 'GET' | 'POST' | 'DELETE'; query?: Record<string, string>; body?: Record<string, string>; picture?: Picture; signal: AbortSignal }): Promise<T> => {
    const key = keyOf(p)
    if (!key) throw new NotDoneError('key-cannot-be-opened')
    const u = new URL(path, SOCIAL_ADDRESS)
    for (const [k, v] of Object.entries(o.query ?? {})) u.searchParams.set(k, v)
    const { body, type } = o.picture ? withPicture(o.body ?? {}, o.picture) : { body: o.body && new URLSearchParams(o.body).toString(), type: 'application/x-www-form-urlencoded' }
    let res
    try {
      res = await fetcher(u.href, { method: o.method ?? 'GET', signal: o.signal, httpsOnly: true, maxRedirects: 0, timeoutMs: 60_000, headers: { authorization: `Bearer ${key}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': type }) }, body })
    } catch (e) {
      if (e instanceof OutboundError && ['bad-address', 'not-secure', 'inside-address', 'not-found'].includes(e.why)) throw new NotDoneError(e.why)
      throw e
    }
    // The platform says no with a 4xx: nothing was published. Anything else may have gone halfway.
    if (res.status >= 400 && res.status < 500) throw new NotDoneError(res.status === 401 || /OAuthException/.test(res.body.toString('utf8').slice(0, 2000)) ? 'account-needs-connecting-again' : `platform-said-no-${res.status}`)
    if (res.status !== 200) throw new Error(`answered-${res.status}`)
    const r = shape.safeParse(JSON.parse(res.body.toString('utf8')))
    if (!r.success) throw new Error('unexpected-answer')
    return r.data
  }
  const account = (p: Plugin): string => { const id = p.settings.account ?? ''; if (!ID.test(id)) throw new NotDoneError('account-not-set'); return id }
  const known = (id: string): string => { if (!ID.test(id)) throw new NotDoneError('not-found'); return id }
  return {
    async posts(p: Plugin, limit: number, signal: AbortSignal): Promise<Post[]> {
      if (platformOf(p) === 'instagram') return (await call(p, igPosts, `${account(p)}/media`, { query: { fields: 'id,caption,timestamp,permalink,like_count,comments_count', limit: String(limit) }, signal })).data.map((x) => ({ id: x.id, text: x.caption ?? '', at: x.timestamp, link: x.permalink ?? null, likes: x.like_count ?? null, comments: x.comments_count ?? null, shares: null }))
      return (await call(p, fbPosts, `${account(p)}/posts`, { query: { fields: 'id,message,created_time,permalink_url,shares,likes.summary(true).limit(0),comments.summary(true).limit(0)', limit: String(limit) }, signal })).data.map((x) => ({ id: x.id, text: x.message ?? '', at: x.created_time, link: x.permalink_url ?? null, likes: x.likes?.summary?.total_count ?? null, comments: x.comments?.summary?.total_count ?? null, shares: x.shares?.count ?? 0 }))
    },
    async comments(p: Plugin, post: string, signal: AbortSignal): Promise<Comment[]> {
      if (platformOf(p) === 'instagram') return (await call(p, igComments, `${known(post)}/comments`, { query: { fields: 'id,text,username,timestamp', limit: '50' }, signal })).data.map((x) => ({ id: x.id, by: x.username ?? null, text: x.text ?? '', at: x.timestamp }))
      return (await call(p, fbComments, `${known(post)}/comments`, { query: { fields: 'id,message,created_time,from', limit: '50' }, signal })).data.map((x) => ({ id: x.id, by: x.from?.name ?? null, text: x.message ?? '', at: x.created_time }))
    },
    async publish(p: Plugin, a: { text: string; link: string | null; picture: Picture | null }, signal: AbortSignal): Promise<string> {
      if (!PLATFORMS[platformOf(p)].publish) throw new NotDoneError('drafts-only-here')
      if (a.picture) { const r = await call(p, made, `${account(p)}/photos`, { method: 'POST', body: { caption: a.text, alt_text_custom: a.picture.describe }, picture: a.picture, signal }); return r.post_id ?? r.id }
      return (await call(p, made, `${account(p)}/feed`, { method: 'POST', body: { message: a.text, ...(a.link ? { link: a.link } : {}) }, signal })).id
    },
    async reply(p: Plugin, comment: string, text: string, signal: AbortSignal): Promise<string> {
      return (await call(p, made, platformOf(p) === 'instagram' ? `${known(comment)}/replies` : `${known(comment)}/comments`, { method: 'POST', body: { message: text }, signal })).id
    },
    /** Where everyone can see it. Asked after publishing, so a no here never makes a published post look as if it failed. */
    async addressOf(p: Plugin, id: string, signal: AbortSignal): Promise<string | null> {
      if (!ID.test(id)) return null
      const field = platformOf(p) === 'instagram' ? 'permalink' : 'permalink_url'
      // The post is out already: waiting long here would only make it look unsure.
      const at = await call(p, z.record(z.string(), z.unknown()), id, { query: { fields: field }, signal: AbortSignal.any([signal, AbortSignal.timeout(ADDRESS_MS)]) }).then((r) => r[field], () => null)
      return typeof at === 'string' && /^https:\/\/(www\.)?(facebook|instagram)\.com\/[\w./?=&%:-]{1,120}$/.test(at) ? at : null
    },
    async remove(p: Plugin, post: string, signal: AbortSignal): Promise<void> {
      if (platformOf(p) === 'instagram') throw new NotDoneError('cannot-be-deleted-from-here')
      await call(p, z.object({ success: z.literal(true) }), known(post), { method: 'DELETE', signal })
    },
  }
}
export type SocialDoor = ReturnType<typeof socialDoor>

function withPicture(fields: Record<string, string>, pic: Picture): { body: Buffer; type: string } {
  const edge = `forge${Buffer.from(pic.bytes.subarray(-12)).toString('hex')}${pic.bytes.length}`
  const part = (head: string, body: Buffer | string): Buffer => Buffer.concat([Buffer.from(`--${edge}\r\nContent-Disposition: form-data; ${head}\r\n\r\n`), Buffer.from(body), Buffer.from('\r\n')])
  const all = [...Object.entries(fields).map(([k, v]) => part(`name="${k}"`, v)), part(`name="source"; filename="picture.${pic.type}"\r\nContent-Type: image/${pic.type === 'jpg' ? 'jpeg' : 'png'}`, pic.bytes), Buffer.from(`--${edge}--\r\n`)]
  return { body: Buffer.concat(all), type: `multipart/form-data; boundary=${edge}` }
}
