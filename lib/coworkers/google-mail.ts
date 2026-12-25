/**
 * One person's Gmail, as the tools need it. `whole` says whether this Forge may read full emails and change the mailbox:
 * that needs a wider permission from Google than Forge asks for today. Without it only the top lines and Google's short
 * preview come back. Nothing here deletes for good.
 */
import type { gmail_v1 } from 'googleapis'
import { z } from 'zod'

import { header, type MailPart } from './mail-text'
import { MARK_HEADER, rawMail, type MailOut } from './mail-raw'
import { LIST_MAX } from './look-back'
import { senderOf } from './mail-proof'
import { NotDoneError } from './tools'

export interface MailWho { orgId: string; userId: string }
/** Runs inside the person's firm, with their own connection. */
export type Within = <T>(who: MailWho, fn: (g: gmail_v1.Gmail) => Promise<T>) => Promise<T>

/** A clear no from Google means nothing happened. Anything else stays as it is: then nobody can say. */
export function plainFault(e: unknown): unknown {
  if (e instanceof NotDoneError) return e
  const x = e as { code?: unknown; status?: unknown; errors?: unknown; response?: { data?: { error?: unknown } } }
  const code = Number(x.code ?? x.status)
  if (code >= 400 && code < 500 && code !== 408) {
    if (code === 429 || /rateLimit/i.test(JSON.stringify([x.errors ?? null, x.response?.data?.error ?? null]))) return new NotDoneError('google-is-busy: not-answering')
    return new NotDoneError(code === 401 || code === 403 ? 'google-does-not-allow-this' : code === 404 ? 'not-found' : `google-said-no-${code}`)
  }
  return e instanceof Error && /connected Google|REAUTH|reconnect/i.test(e.message) ? new NotDoneError('google-connect-again') : e
}

const part: z.ZodType<MailPart> = z.lazy(() => z.looseObject({
  partId: z.string().nullish(), mimeType: z.string().nullish(), filename: z.string().nullish(), headers: z.array(z.looseObject({ name: z.string().nullish(), value: z.string().nullish() })).nullish(),
  body: z.looseObject({ attachmentId: z.string().nullish(), size: z.number().nullish(), data: z.string().nullish() }).nullish(), parts: z.array(part).nullish(),
}))
const message = z.looseObject({ id: z.string().min(1), threadId: z.string().nullish(), labelIds: z.array(z.string()).nullish(), snippet: z.string().nullish(), internalDate: z.string().nullish(), payload: part.nullish() })

export interface RawMail {
  id: string
  thread: string
  labels: string[]
  /** Google's own short preview, with its signs turned back into letters. */
  snippet: string
  /** When Google got it. The date inside an email can be anything. */
  at: Date
  payload: MailPart
  /** The text and the attachments came along. */
  whole: boolean
}
const SIGNS: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }
const signs = (s: string): string => s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (x) => SIGNS[x]!)
function rawOf(v: unknown, whole: boolean): RawMail {
  const m = message.parse(v)
  return { id: m.id, thread: m.threadId ?? m.id, labels: m.labelIds ?? [], snippet: signs(m.snippet ?? ''), at: new Date(Number(m.internalDate ?? NaN) || Date.parse(header(m.payload, 'Date') ?? '') || 0), payload: m.payload ?? {}, whole }
}

/** One line of a list. */
export interface MailLine { id: string; threadId: string; from: string | null; to: string | null; cc: string | null; subject: string | null; date: string | null; snippet: string; labels: string[]; isUnread: boolean; mark: string | null }
const lineOf = (m: RawMail): MailLine => ({ id: m.id, threadId: m.thread, from: header(m.payload, 'From'), to: header(m.payload, 'To'), cc: header(m.payload, 'Cc'), subject: header(m.payload, 'Subject'), date: m.at.getTime() > 0 ? m.at.toISOString() : null, snippet: m.snippet, labels: m.labels, isUnread: m.labels.includes('UNREAD'), mark: header(m.payload, MARK_HEADER) })
export interface Found { matches: number; messages: MailLine[]; more: boolean }
export interface DraftKept { id: string; /** Google gives a draft a new number each time it is changed. */ version: string; thread: string }
export interface Label { id: string; name: string; own: boolean }

/** Words that ask for the newest sent emails. They work with either permission. */
export const SENT_WORDS = 'in:sent newer_than:2d'
/** Above this an email goes up as a file: the short way takes no more than about 5 MB. */
const SHORT_WAY = 3 * 1024 * 1024
/** A few at a time, or Google asks to slow down. */
async function each<A, B>(all: readonly A[], fn: (a: A) => Promise<B>, atOnce = 10): Promise<B[]> {
  const out: B[] = []
  for (let i = 0; i < all.length; i += atOnce) out.push(...await Promise.all(all.slice(i, i + atOnce).map(fn)))
  return out
}
const draftOf = (v: unknown): DraftKept => { const d = z.looseObject({ id: z.string().min(1), message: z.looseObject({ id: z.string().min(1), threadId: z.string().nullish() }) }).parse(v); return { id: d.id, version: d.message.id, thread: d.message.threadId ?? '' } }
const user = { userId: 'me' } as const

export const partOf = (p: MailPart, id: string): MailPart | null => {
  if ((p.partId || '0') === id && !(p.parts?.length && !p.partId)) return p
  for (const c of p.parts ?? []) { const f = partOf(c, id); if (f) return f }
  return null
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the type below is made from it
export function mailDoor(within: Within, whole: boolean) {
  const get = async (g: gmail_v1.Gmail, id: string, full: boolean): Promise<RawMail> => rawOf((await g.users.messages.get({ ...user, id, format: full ? 'full' : 'metadata' })).data, full)
  const list = async (g: gmail_v1.Gmail, ask: { q?: string; labelIds?: string[] }, most: number): Promise<Found> => {
    const r = (await g.users.messages.list({ ...user, ...ask, maxResults: most })).data
    const ids = (r.messages ?? []).flatMap((m) => (m.id ? [m.id] : []))
    const messages = (await each(ids, (id) => get(g, id, false))).map(lineOf)
    return { matches: messages.length, messages, more: Boolean(r.nextPageToken) }
  }
  const me = async (g: gmail_v1.Gmail): Promise<string> => ((await g.users.getProfile(user)).data.emailAddress ?? '').toLowerCase()
  /** Short emails go inside the request, long ones as a file next to it. */
  const packed = async (g: gmail_v1.Gmail, m: MailOut): Promise<{ message: { raw?: string; threadId?: string }; media?: { mimeType: string; body: Buffer } }> => {
    // Only a look so far: if this gets lost, nothing was sent.
    const own = await me(g).catch((e: unknown) => { const f = plainFault(e); throw f instanceof NotDoneError ? f : new NotDoneError('google-not-answering') })
    const raw = rawMail(m, own)
    const threadId = m.reply?.thread ? { threadId: m.reply.thread } : {}
    return raw.length > SHORT_WAY ? { message: threadId, media: { mimeType: 'message/rfc822', body: raw } } : { message: { ...threadId, raw: raw.toString('base64url') } }
  }
  const media = (m: { mimeType: string; body: Buffer } | undefined): { media?: { mimeType: string; body: string } } => (m ? { media: { mimeType: m.mimeType, body: m.body.toString('latin1') } } : {})
  const needsWhole = (): void => { if (!whole) throw new NotDoneError('whole-mail-not-allowed') }

  return {
    whole,
    /** The person's own address. */
    me: (w: MailWho) => within(w, me),
    search: (w: MailWho, words: string, most: number = LIST_MAX.mail) => within(w, (g) => list(g, { q: words }, most)),
    sent: (w: MailWho) => within(w, (g) => list(g, { labelIds: ['SENT'] }, LIST_MAX.mail)),
    /** The newest in one place, by its label. Works with either permission. */
    newest: (w: MailWho, labelIds: string[], most: number) => within(w, (g) => list(g, { labelIds }, most)),
    /** What came into the inbox since then, newest first. All of it is counted; only the newest `most` come along. */
    fresh: (w: MailWho, since: Date, most: number, full: boolean) => within(w, async (g): Promise<{ total: number; orMore: boolean; mails: RawMail[] }> => {
      const search = full && whole
      const r = (await g.users.messages.list({ ...user, labelIds: ['INBOX'], ...(search ? { q: `after:${Math.floor(since.getTime() / 1000)}` } : {}), maxResults: search ? 500 : 100 })).data
      const ids = (r.messages ?? []).flatMap((m) => (m.id ? [m.id] : []))
      if (search) return { total: ids.length, orMore: Boolean(r.nextPageToken), mails: (await each(ids.slice(0, most), (id) => get(g, id, true))).filter((m) => m.at >= since) }
      // Without a search the newest are looked at until one is too old.
      const mails: RawMail[] = []
      for (let i = 0; i < ids.length && mails.length === i; i += 10) mails.push(...(await each(ids.slice(i, i + 10), (id) => get(g, id, false))).filter((m) => m.at >= since))
      return { total: mails.length, orMore: mails.length === ids.length && Boolean(r.nextPageToken), mails: mails.slice(0, most) }
    }),
    /** Emails from one address since then, top lines only. With a search also those that were put away already. */
    from: (w: MailWho, address: string, since: Date, most: number) => within(w, async (g): Promise<RawMail[]> => {
      const r = (await g.users.messages.list({ ...user, ...(whole ? { q: `from:${address} after:${Math.floor(since.getTime() / 1000)}` } : { labelIds: ['INBOX'] }), maxResults: whole ? most : 100 })).data
      const mails = await each((r.messages ?? []).flatMap((m) => (m.id ? [m.id] : [])), (id) => get(g, id, false))
      return mails.filter((m) => m.at > since && senderOf(m.payload).said.includes(address)).slice(0, most)
    }),
    get: (w: MailWho, id: string, full: boolean) => within(w, (g) => get(g, id, full && whole)),
    /** Oldest first, by the time Google got them. */
    thread: (w: MailWho, id: string) => within(w, async (g) => {
      const r = z.looseObject({ id: z.string(), messages: z.array(z.unknown()).nullish() }).parse((await g.users.threads.get({ ...user, id, format: whole ? 'full' : 'metadata' })).data)
      return { id: r.id, mails: (r.messages ?? []).map((m) => rawOf(m, whole)).sort((a, b) => a.at.getTime() - b.at.getTime()) }
    }),
    /** The bytes of one attachment. Google's own names for them change each time, so ours is its place in the email. */
    file: (w: MailWho, id: string, place: string) => within(w, async (g) => {
      needsWhole()
      const mail = await get(g, id, true)
      const p = partOf(mail.payload, place)
      if (!p?.body) throw new NotDoneError('no-such-attachment')
      const data = p.body.data ?? (p.body.attachmentId ? (await g.users.messages.attachments.get({ ...user, messageId: id, id: p.body.attachmentId })).data.data : null)
      if (!data) throw new NotDoneError('no-such-attachment')
      return { part: p, bytes: Buffer.from(data, 'base64url'), mail }
    }),
    send: (w: MailWho, m: MailOut) => within(w, async (g): Promise<{ id: string | null; threadId: string | null; to: string; subject: string; /** When it is not Gmail. */ keptBy?: string }> => {
      const p = await packed(g, m)
      const r = (await g.users.messages.send({ ...user, requestBody: p.message, ...media(p.media) })).data
      return { id: r.id ?? null, threadId: r.threadId ?? null, to: m.to.join(', '), subject: m.subject }
    }),
    drafts: (w: MailWho, words: string | null, most = 15) => within(w, async (g) => {
      needsWhole()
      const r = (await g.users.drafts.list({ ...user, maxResults: most, ...(words ? { q: words } : {}) })).data
      const all = await each(r.drafts ?? [], async (d) => { const x = (await g.users.drafts.get({ ...user, id: d.id!, format: 'metadata' })).data; return { ...draftOf(x), line: lineOf(rawOf(x.message, false)) } })
      return { drafts: all, more: Boolean(r.nextPageToken) }
    }),
    draft: (w: MailWho, id: string) => within(w, async (g) => { needsWhole(); const x = (await g.users.drafts.get({ ...user, id, format: 'full' })).data; return { ...draftOf(x), mail: rawOf(x.message, true) } }),
    makeDraft: (w: MailWho, m: MailOut) => within(w, async (g) => { needsWhole(); const p = await packed(g, m); return draftOf((await g.users.drafts.create({ ...user, requestBody: { message: p.message }, ...media(p.media) })).data) }),
    changeDraft: (w: MailWho, id: string, m: MailOut) => within(w, async (g) => { needsWhole(); const p = await packed(g, m); return draftOf((await g.users.drafts.update({ ...user, id, requestBody: { id, message: p.message }, ...media(p.media) })).data) }),
    sendDraft: (w: MailWho, id: string) => within(w, async (g): Promise<{ id: string | null; threadId: string | null; keptBy?: string }> => { needsWhole(); const r = (await g.users.drafts.send({ ...user, requestBody: { id } })).data; return { id: r.id ?? null, threadId: r.threadId ?? null } }),
    labels: (w: MailWho) => within(w, async (g): Promise<Label[]> => ((await g.users.labels.list(user)).data.labels ?? []).flatMap((l) => (l.id && l.name ? [{ id: l.id, name: l.name, own: l.type === 'user' }] : []))),
    makeLabel: (w: MailWho, name: string) => within(w, async (g): Promise<Label> => { needsWhole(); const l = (await g.users.labels.create({ ...user, requestBody: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' } })).data; return { id: l.id ?? '', name: l.name ?? name, own: true } }),
    mark: (w: MailWho, ids: readonly string[], put: readonly string[], off: readonly string[]) => within(w, async (g) => { needsWhole(); await g.users.messages.batchModify({ ...user, requestBody: { ids: [...ids], addLabelIds: [...put], removeLabelIds: [...off] } }) }),
    tops: (w: MailWho, ids: readonly string[]) => within(w, (g) => each(ids, (id) => get(g, id, false))),
  }
}
export type MailDoor = ReturnType<typeof mailDoor>
