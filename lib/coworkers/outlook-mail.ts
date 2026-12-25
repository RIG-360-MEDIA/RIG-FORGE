/**
 * One person's Outlook mailbox, with the same handles as the Gmail door (google-mail.ts), so that every mail tool works with
 * either. An email is always laid down as a draft first and then sent: whatever goes wrong before the sending is certain not
 * to have been sent, and afterwards our own mark on it finds it exactly. Nothing here deletes, but for a draft Forge itself
 * has just made and could not finish.
 */
import { type DraftKept, type Found, type Label, type MailDoor, type MailLine, type RawMail, SENT_WORDS } from './google-mail'
import { MAX_FILE } from './file-kinds'
import { type Graph, type GraphAnswer, type GraphAsk, GraphNo, type GraphWho, records, seg, text } from './graph'
import { LIST_MAX } from './look-back'
import type { MailOut } from './mail-raw'
import { filesOf, lineOf, MARK_ASK, MARK_ID, type OutlookFile, placeOf, type Places, rawOf, TOP, WHOLE } from './outlook-shape'
import { searchValue, toOutlook } from './outlook-words'
import { NotDoneError } from './tools'

const PART = 'mail'
/** An id stays the same when the email is moved or sent: learn.microsoft.com/graph/outlook-immutable-id */
const HEADERS = { prefer: 'IdType="ImmutableId"' }
/** Outlook lets one program ask four things at a time of one mailbox: learn.microsoft.com/graph/throttling-limits */
const AT_ONCE = 4
/** Above this a file goes up in pieces: learn.microsoft.com/graph/outlook-large-attachments */
const DIRECT = 2_900_000
const UNFINISHED = 'unfinished'
/** With a search only so many are looked at one by one for a mark such as "unread". */
const LOOKED_THROUGH = 200

async function each<A, B>(all: readonly A[], fn: (a: A) => Promise<B>): Promise<B[]> {
  const out: B[] = []
  for (let i = 0; i < all.length; i += AT_ONCE) out.push(...await Promise.all(all.slice(i, i + AT_ONCE).map(fn)))
  return out
}
const path = (id: string): string => `/me/messages/${seg(id)}`
/** A draft is named with the version that was read, so that nobody sends or changes another one. */
const cut = (id: string): { id: string; key: string | null } => { const i = id.lastIndexOf('~'); return i < 0 ? { id, key: null } : { id: id.slice(0, i), key: id.slice(i + 1) } }
const keptOf = (m: Record<string, unknown>): DraftKept => {
  const id = text(m.id)
  if (!id) throw new Error('microsoft-not-answering: no number for the draft')
  return { id, version: `${id}~${text(m.changeKey)}`, thread: text(m.conversationId) }
}
const quote = (v: string): string => `'${v.replaceAll("'", "''")}'`
const addressed = (all: readonly string[]): Array<{ emailAddress: { address: string } }> => all.map((address) => ({ emailAddress: { address } }))
const marked = (mark: string): Array<{ id: string; value: string }> => [{ id: MARK_ID, value: mark }]
const isGone = (e: unknown): boolean => e instanceof GraphNo && e.status === 404

export function outlookMail(g: Graph, now: () => number = Date.now) {
  const ask = (w: GraphWho, a: GraphAsk): Promise<GraphAnswer> => g.ask(w, PART, { ...a, headers: { ...HEADERS, ...a.headers } })
  const places = async (w: GraphWho): Promise<Places> => {
    const [inbox, sent] = await Promise.all(['inbox', 'sentitems'].map(async (f) => text((await ask(w, { path: `/me/mailFolders/${f}`, query: { $select: 'id' } })).body.id)))
    return { inbox: inbox!, sent: sent! }
  }
  const filesAt = async (w: GraphWho, id: string): Promise<OutlookFile[]> => filesOf((await g.pages(w, PART, { path: `${path(id)}/attachments`, query: { $select: 'id,name,contentType,size,isInline' }, headers: HEADERS }, 200)).value)
  /** Pictures in the text are not counted by Outlook as attachments. */
  const filesWith = async (w: GraphWho, m: Record<string, unknown>): Promise<OutlookFile[]> => (m.hasAttachments === true || /cid:/i.test(JSON.stringify(m.body ?? '')) ? filesAt(w, text(m.id)) : [])
  const get = async (w: GraphWho, named: string, whole: boolean, at?: Places): Promise<{ raw: RawMail; m: Record<string, unknown> }> => {
    const { id, key } = cut(named)
    const { body: m } = await ask(w, { path: path(id), query: { $select: whole ? WHOLE : TOP, $expand: MARK_ASK } })
    if (key !== null && text(m.changeKey) !== key) throw new NotDoneError('changed-meanwhile')
    return { raw: rawOf(m, at ?? await places(w), whole ? await filesWith(w, m) : null), m }
  }
  const list = async (w: GraphWho, folder: string | null, query: Record<string, string>, most: number, keep: (r: RawMail) => boolean = () => true, look = most): Promise<Found> => {
    const [at, r] = await Promise.all([places(w), g.pages(w, PART, { path: folder ? `/me/mailFolders/${folder}/messages` : '/me/messages', query: { $select: TOP, $top: String(Math.min(look, 100)), ...query }, headers: HEADERS }, look)])
    const all = r.value.map((m) => rawOf(m, at, null)).filter(keep)
    return { matches: Math.min(all.length, most), messages: all.slice(0, most).map(lineOf), more: r.more || all.length > most }
  }
  const NEWEST = { $orderby: 'receivedDateTime desc' }

  const files = async (w: GraphWho, id: string, all: MailOut['attachments']): Promise<void> => {
    // One after the other: Outlook changes the draft each time.
    for (const f of all) {
      if (f.content.length <= DIRECT) { await ask(w, { method: 'POST', path: `${path(id)}/attachments`, body: { '@odata.type': '#microsoft.graph.fileAttachment', name: f.filename, contentType: f.mimeType, contentBytes: f.content.toString('base64') } }); continue }
      const s = await ask(w, { method: 'POST', path: `${path(id)}/attachments/createUploadSession`, body: { AttachmentItem: { attachmentType: 'file', name: f.filename, contentType: f.mimeType, size: f.content.length } }, onlyAsks: true })
      await g.put(w, s.body.uploadUrl, f.content, 'mail')
    }
  }
  const content = (m: MailOut): Record<string, unknown> => ({ subject: m.subject, body: { contentType: 'text', content: m.text }, toRecipients: addressed(m.to), ccRecipients: addressed(m.cc), bccRecipients: addressed(m.bcc ?? []) })
  /** An empty draft, in the talk it answers if there is one. */
  const begin = async (w: GraphWho, m: MailOut): Promise<string> => {
    if (!m.reply) return keptOf((await ask(w, { method: 'POST', path: '/me/messages', body: { ...content(m), singleValueExtendedProperties: marked(UNFINISHED) } })).body).id
    const [to] = records((await ask(w, { path: '/me/messages', query: { $filter: `internetMessageId eq ${quote(m.reply.messageId)}`, $select: 'id', $top: '1' } })).body.value)
    if (!to || !m.reply.messageId) throw new NotDoneError('not-found')
    // learn.microsoft.com/graph/api/message-createreply
    return keptOf((await ask(w, { method: 'POST', path: `${path(text(to.id))}/createReply`, body: {} })).body).id
  }
  /** Lays the email down whole, or leaves nothing behind. It gets its mark last, so a marked draft is a finished one. */
  const lay = async (w: GraphWho, m: MailOut): Promise<DraftKept> => {
    const id = await begin(w, m)
    try {
      await files(w, id, m.attachments)
      return keptOf((await ask(w, { method: 'PATCH', path: path(id), body: { ...content(m), singleValueExtendedProperties: marked(m.mark ?? '') } })).body)
    } catch (e) {
      // Could it not be taken away again, then something is left, and that is not "nothing happened".
      await ask(w, { method: 'DELETE', path: path(id) }).catch((x: unknown) => { throw new Error(`a draft was left unfinished: ${x instanceof Error ? x.message : ''}`) })
      throw e instanceof NotDoneError ? e : new NotDoneError('microsoft-not-answering')
    }
  }
  const sendIt = (w: GraphWho, id: string): Promise<GraphAnswer> => ask(w, { method: 'POST', path: `${path(id)}/send` })

  const door = {
    whole: true,
    me: async (w: GraphWho): Promise<string> => { const { body: b } = await ask(w, { path: '/me', query: { $select: 'mail,userPrincipalName' } }); return (text(b.mail) || text(b.userPrincipalName)).toLowerCase() },
    search: async (w: GraphWho, words: string, most: number = LIST_MAX.mail): Promise<Found> => {
      if (words === SENT_WORDS) return door.sent(w)
      const s = toOutlook(words, now())
      const looks = s.has.length + s.hasNot.length > 0
      // A search comes with the newest first already and takes no order: learn.microsoft.com/graph/search-query-parameter
      return list(w, s.folder, s.kql ? { $search: searchValue(s.kql) } : NEWEST, most, (r) => s.has.every((l) => r.labels.includes(l)) && s.hasNot.every((l) => !r.labels.includes(l)), looks ? LOOKED_THROUGH : most)
    },
    sent: (w: GraphWho): Promise<Found> => list(w, 'sentitems', { $orderby: 'sentDateTime desc', $expand: MARK_ASK }, LIST_MAX.mail),
    newest: (w: GraphWho, labelIds: string[], most: number): Promise<Found> => {
      const folder = labelIds.includes('INBOX') ? 'inbox' : labelIds.includes('SENT') ? 'sentitems' : labelIds.includes('DRAFT') ? 'drafts' : null
      return list(w, folder, NEWEST, most, (r) => labelIds.every((l) => r.labels.includes(l)), labelIds.length > 1 ? LOOKED_THROUGH : most)
    },
    fresh: async (w: GraphWho, since: Date, most: number, full: boolean): Promise<{ total: number; orMore: boolean; mails: RawMail[] }> => {
      const at = await places(w)
      const r = await g.pages(w, PART, { path: '/me/mailFolders/inbox/messages', query: { $filter: `receivedDateTime ge ${since.toISOString()}`, $orderby: 'receivedDateTime desc', $select: TOP, $top: '100' }, headers: HEADERS }, 500)
      const mails = full ? await each(r.value.slice(0, most), async (m) => (await get(w, text(m.id), true, at)).raw) : r.value.slice(0, most).map((m) => rawOf(m, at, null))
      return { total: r.value.length, orMore: r.more, mails }
    },
    from: async (w: GraphWho, address: string, since: Date, most: number): Promise<RawMail[]> => {
      const at = await places(w)
      const r = await g.pages(w, PART, { path: '/me/messages', query: { $filter: `receivedDateTime ge ${since.toISOString()} and from/emailAddress/address eq ${quote(address)}`, $orderby: 'receivedDateTime desc', $select: TOP, $top: String(Math.min(most, 100)) }, headers: HEADERS }, most)
      return r.value.map((m) => rawOf(m, at, null)).filter((m) => m.at > since)
    },
    get: async (w: GraphWho, id: string, full: boolean): Promise<RawMail> => (await get(w, id, full)).raw,
    thread: async (w: GraphWho, id: string): Promise<{ id: string; mails: RawMail[] }> => {
      const at = await places(w)
      const r = await g.pages(w, PART, { path: '/me/messages', query: { $filter: `conversationId eq ${quote(id)}`, $select: WHOLE, $top: '10' }, headers: HEADERS }, 100)
      if (r.value.length === 0) throw new NotDoneError('not-found')
      const mails = await each(r.value, async (m) => rawOf(m, at, await filesWith(w, m)))
      return { id, mails: mails.sort((a, b) => a.at.getTime() - b.at.getTime()) }
    },
    file: async (w: GraphWho, named: string, place: string): ReturnType<MailDoor['file']> => {
      const { raw } = await get(w, named, true)
      const { id } = cut(named)
      const f = (await filesAt(w, id)).find((x) => placeOf(x.id) === place)
      const part = raw.payload.parts?.find((p) => p.partId === place)
      if (!f || !part || f.kind === 'link') throw new NotDoneError('no-such-attachment')
      // The plain bytes, also of an email that is attached: learn.microsoft.com/graph/api/attachment-get
      return { part, bytes: (await ask(w, { path: `${path(id)}/attachments/${seg(f.id)}/$value`, maxBytes: MAX_FILE })).raw, mail: raw }
    },
    send: async (w: GraphWho, m: MailOut): ReturnType<MailDoor['send']> => {
      // Laying it down sends nothing, so whatever goes wrong there is a plain no.
      const d = await lay(w, m).catch((e: unknown) => { throw e instanceof NotDoneError ? e : new NotDoneError('microsoft-not-answering') })
      try { await sendIt(w, d.id) } catch (e) {
        // A plain no: the email must not lie there half done, or somebody sends it later.
        if (e instanceof NotDoneError) await ask(w, { method: 'DELETE', path: path(d.id) }).catch(() => undefined)
        throw e
      }
      return { id: d.id, threadId: d.thread, to: m.to.join(', '), subject: m.subject, keptBy: 'Outlook' }
    },
    drafts: async (w: GraphWho, words: string | null, most = 15): Promise<{ drafts: Array<DraftKept & { line: MailLine }>; more: boolean }> => {
      const at = await places(w)
      const s = words ? toOutlook(words, now()) : null
      const r = await g.pages(w, PART, { path: '/me/mailFolders/drafts/messages', query: { $select: TOP, $top: String(most), ...(s?.kql ? { $search: searchValue(s.kql) } : { $orderby: 'lastModifiedDateTime desc', $expand: MARK_ASK }) }, headers: HEADERS }, most)
      return { drafts: r.value.map((m) => ({ ...keptOf(m), line: lineOf(rawOf(m, at, null)) })), more: r.more }
    },
    draft: async (w: GraphWho, id: string): Promise<DraftKept & { mail: RawMail }> => {
      const { raw, m } = await get(w, id, true)
      // Once sent it keeps its number, but it is no draft any more.
      if (m.isDraft !== true) throw new NotDoneError('not-found')
      return { ...keptOf(m), mail: raw }
    },
    makeDraft: lay,
    changeDraft: async (w: GraphWho, id: string, m: MailOut): Promise<DraftKept> => {
      const is = await door.draft(w, id)
      if (m.reply && m.reply.thread !== is.thread) throw new NotDoneError('draft-of-another-talk')
      const had = (await filesAt(w, id)).filter((f) => !f.inText && f.kind === 'file')
      const old: string[] = []
      const fresh: MailOut['attachments'] = []
      for (const f of m.attachments) {
        const same = had.find((h) => h.name === f.filename)
        if (same && (await ask(w, { path: `${path(id)}/attachments/${seg(same.id)}/$value`, maxBytes: MAX_FILE })).raw.equals(f.content)) continue
        if (same) old.push(same.id)
        fresh.push(f)
      }
      await files(w, id, fresh)
      for (const x of old) await ask(w, { method: 'DELETE', path: `${path(id)}/attachments/${seg(x)}` })
      return keptOf((await ask(w, { method: 'PATCH', path: path(id), body: { ...content(m), singleValueExtendedProperties: marked(m.mark ?? '') } })).body)
    },
    sendDraft: async (w: GraphWho, id: string): ReturnType<MailDoor['sendDraft']> => { await sendIt(w, id); return { id, threadId: null, keptBy: 'Outlook' } },
    /** learn.microsoft.com/graph/api/outlookuser-list-mastercategories */
    labels: async (w: GraphWho): Promise<Label[]> => (await g.pages(w, PART, { path: '/me/outlook/masterCategories', headers: HEADERS }, 200)).value.flatMap((c) => { const name = text(c.displayName); return name ? [{ id: `cat:${name.toLowerCase()}`, name, own: true }] : [] }),
    /** A label needs no making: Outlook takes any name on an email. */
    makeLabel: async (_w: GraphWho, name: string): Promise<Label> => ({ id: `cat:${name.trim().toLowerCase()}`, name: name.trim(), own: true }),
    mark: async (w: GraphWho, ids: readonly string[], put: readonly string[], off: readonly string[]): Promise<void> => {
      let begun = false
      try {
        for (const id of ids) { await markOne(w, id, put, off); begun = true }
      } catch (e) {
        // Some are changed and some are not: that is not "nothing happened".
        throw begun && e instanceof NotDoneError ? new Error(e.message) : e
      }
    },
    tops: async (w: GraphWho, ids: readonly string[]): Promise<RawMail[]> => { const at = await places(w); return each(ids, async (id) => (await get(w, id, false, at)).raw) },
  }

  const markOne = async (w: GraphWho, id: string, put: readonly string[], off: readonly string[]): Promise<void> => {
    const { body: m } = await ask(w, { path: path(id), query: { $select: 'id,categories,parentFolderId' } })
    const names = (Array.isArray(m.categories) ? m.categories : []).filter((c): c is string => typeof c === 'string')
    const has = (l: string): boolean => names.some((n) => `cat:${n.toLowerCase()}` === l)
    const add = put.filter((l) => l.startsWith('cat:') && !has(l))
    const known = add.length > 0 ? await door.labels(w) : []
    const body = {
      ...(add.length > 0 || off.some(has) ? { categories: [...names.filter((n) => !off.includes(`cat:${n.toLowerCase()}`)), ...add.map((l) => known.find((k) => k.id === l)?.name ?? l.slice(4))] } : {}),
      ...(put.includes('UNREAD') ? { isRead: false } : off.includes('UNREAD') ? { isRead: true } : {}),
      ...(put.includes('STARRED') ? { flag: { flagStatus: 'flagged' } } : off.includes('STARRED') ? { flag: { flagStatus: 'notFlagged' } } : {}),
      ...(put.includes('IMPORTANT') ? { importance: 'high' } : off.includes('IMPORTANT') ? { importance: 'normal' } : {}),
    }
    if (Object.keys(body).length > 0) await ask(w, { method: 'PATCH', path: path(id), body })
    const to = put.includes('INBOX') ? 'inbox' : off.includes('INBOX') ? 'archive' : null
    if (to) await ask(w, { method: 'POST', path: `${path(id)}/move`, body: { destinationId: to } }).catch((e: unknown) => { throw isGone(e) && to === 'archive' ? new NotDoneError('outlook-no-archive') : e })
  }
  return door
}
export type OutlookMail = ReturnType<typeof outlookMail>
/** Kept in step with the Gmail door by the type checker: whatever a mail tool asks for, both must have. */
export const asMailDoor = (o: OutlookMail): MailDoor => o
