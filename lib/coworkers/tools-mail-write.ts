/**
 * Writing email (F09, T16): answers in the same talk, drafts in the person's own mailbox, labels, and out of the inbox.
 * Sending always waits for a yes. Nothing here deletes: the bin and the spam folder cannot be reached.
 */
import { z } from 'zod'

import { beforeSending, holds, whoseAccount } from './before-mail'
import type { CoworkerDb } from './db'
import type { GoogleDoor } from './google'
import { SENT_WORDS, type MailWho, type RawMail } from './google-mail'
import { all, list, maybe, N, T } from './gives'
import { appeared, inList, LIST_MAX, sameText, several } from './look-back'
import { addresses } from './mail-address'
import { type MailOut, markOf, NOTE_MARK } from './mail-raw'
import { header, mailText } from './mail-text'
import { subjectOf, wholeText } from './tools-mail-read'
import { attached, done, email, files, id, keptAs, line, MAX_ATTACHED, outside, rows } from './tools-google-kit'
import { type ActionDef, type LookContext, type LookedBack, defineAction, NotDoneError, type ToolContext } from './tools'

const MOST_DRAFTS = 15
const mailRef = z.strictObject({ id, name: z.string().max(1000).describe('Its subject') })
const replyTo = mailRef.nullable().default(null).describe('The email this answers: id and subject, as listed. Null: a new email')
const draftRef = z.strictObject({ id, version: id }).describe('id and version, as mailbox__drafts or mailbox__draft gave them')
const mailRefs = z.array(mailRef).min(1).max(50).describe('id and subject of each, as listed')
const labelNames = z.array(line(200).min(1)).max(10)
/** Gmail's own marks that may be put on and taken off. */
const MARKS: Readonly<Record<string, string>> = { starred: 'STARRED', important: 'IMPORTANT', unread: 'UNREAD' }

/** "Re: Re: Slab" and "Slab" are the same talk. */
export const baseSubject = (s: string): string => s.replace(/^(?:\s*(?:re|fwd?|fw|aw|उत्तर|अग्रे)\s*(?:\[\d+\])?\s*:)+/i, '').replace(/\s+/g, ' ').trim().toLowerCase()
/** What stands before a change must not leave "not sure" behind: nothing was sent yet. */
export async function beforehand<X>(p: Promise<X>): Promise<X> {
  try { return await p } catch (e) { throw e instanceof NotDoneError ? e : new NotDoneError('google-not-answering') }
}
/** The person saw this subject on the card, so it must be this email. A long one may be shown shortened. */
export function sameMail(m: RawMail, name: string): void {
  const [is, said] = [subjectOf(m), name.trim() || '(no subject)'].map((s) => s.replace(/\s+/g, ' ').trim()) as [string, string]
  const short = said.replace(/\s*(?:…|\.\.\.)$/, '')
  if (is !== said && !(short.length >= 20 && is.startsWith(short))) throw new NotDoneError('name-does-not-match: the subject is not that of this email')
}
export async function replyOf(g: GoogleDoor, c: MailWho, ref: { id: string; name: string } | null, subject: string): Promise<MailOut['reply']> {
  // What stands below such a note counts as the person's own words. So no coworker writes there, also not as a draft.
  if (NOTE_MARK.test(subject)) throw new NotDoneError('a-note-from-forge: that email is a note from Forge to the person. Write to them here instead')
  if (!ref) return null
  const m = await beforehand(g.mail.get(c, ref.id, false))
  sameMail(m, ref.name)
  if (baseSubject(subject) !== baseSubject(subjectOf(m))) throw new NotDoneError('another-subject: an answer keeps the subject of the email it answers. Use that, or leave out replyTo')
  return { thread: m.thread, messageId: header(m.payload, 'Message-ID') ?? '', references: header(m.payload, 'References') ?? '' }
}

type Actions = Record<string, ActionDef<never>>
/** `send` stands with the reading tools, because it is used most. The rest has its own drawer, which not every job opens. */
export function mailWriting(g: GoogleDoor, db: CoworkerDb): { send: Actions; box: Actions | null } {
  /** In "Sent": our own mark, or an unmarked email with the same subject to the same people, after we began. */
  const wasSent = async (a: { to: readonly string[]; subject: string }, c: LookContext, marked = true): Promise<LookedBack> => {
    const ours = markOf(c.actionId)
    return inList(rows((await g.mail.search(c, SENT_WORDS)).messages), LIST_MAX.mail, (m) => String(m.date), (m) => {
      if (marked && typeof m.mark === 'string' && m.mark !== '') return m.mark === ours
      const to = new Set(String(m.to ?? '').toLowerCase().split(/[\s<>,;"]+/))
      return sameText(String(m.subject ?? ''), a.subject) && a.to.every((t) => to.has(t.toLowerCase()))
    }, c)
  }
  const send = defineAction({
    returns: all({ id: maybe(T), to: T, subject: T, files: z.array(T).describe('What went along') }),
    risk: 'S', once: true, describe: 'Send an email from the person’s own mailbox. To answer an email, give it as `replyTo` and keep its subject. Files are files of this job.',
    args: z.strictObject({ to: z.array(email).min(1).max(20), cc: z.array(email).max(20), subject: line(300).min(1), text: z.string().min(1).max(50_000), files, replyTo }),
    summary: (a) => `Send an email to ${a.to.join(', ')}`, outsideFirm: () => true, outgoing: (a) => [...a.to, ...a.cc].map((value) => ({ kind: 'address' as const, value })),
    before: async (a, c) => {
      const stop = await holds(() => replyOf(g, c, a.replyTo, a.subject))
      return stop ? { stop, notes: [] } : beforeSending(g, db, c, { to: [...a.to, ...a.cc], text: a.text, subject: a.subject }, a.replyTo?.id ?? null)
    },
    check: (a, c) => wasSent(a, c),
    run: async (a, c) => {
      const reply = await replyOf(g, c, a.replyTo, a.subject)
      const sent = await g.mail.send(c, { to: a.to, cc: a.cc, subject: a.subject, text: a.text, attachments: await beforehand(attached(db, c, a.files)), reply, mark: markOf(c.actionId) })
      return { ...done({ ...sent, files: a.files.map((f) => f.name) }), ...keptAs(sent.keptBy ?? 'Gmail', sent.id) }
    },
  })
  // Google allows drafts and labels only together with full emails.
  if (g.mail?.whole === false) return { send: { send }, box: null }

  const drafts = defineAction({
    returns: all({ drafts: list({ id: T, version: T, to: maybe(T), subject: maybe(T), date: maybe(T), snippet: T }) }),
    risk: 'R', describe: 'Drafts in the person’s mailbox, newest first. To read one in full, use mail__read with its `version` as the message.', args: z.strictObject({ words: z.string().max(200).nullable().describe('Search words, or null for the newest') }), summary: () => 'Look through your draft emails',
    run: async (a, c) => { const r = await g.mail.drafts(c, a.words, MOST_DRAFTS); return outside({ drafts: r.drafts.map((d) => ({ id: d.id, version: d.version, to: d.line.to, ...(d.line.cc ? { cc: d.line.cc } : {}), subject: d.line.subject, date: d.line.date, snippet: d.line.snippet })), more: r.more }) },
  })

  /** What the person put into the draft and this change says nothing about stays: attachments, Bcc, the talk it belongs to. */
  const kept = async (c: ToolContext, ref: { id: string; version: string }, fresh: MailOut['attachments']): Promise<Pick<MailOut, 'attachments' | 'bcc' | 'reply'>> => {
    const d = await g.mail.draft(c, ref.id)
    if (d.version !== ref.version) throw new NotDoneError('changed-meanwhile')
    const had = mailText(d.mail.payload, null).files.filter((f) => !f.inText && !fresh.some((n) => n.filename === f.name))
    if (had.reduce((n, f) => n + f.bytes, 0) + fresh.reduce((n, f) => n + f.content.length, 0) > MAX_ATTACHED) throw new NotDoneError('files-too-big-for-email')
    const attachments = [...fresh]
    for (const f of had) attachments.push({ filename: f.name, mimeType: f.type, content: (await g.mail.file(c, d.version, f.id)).bytes })
    const answers = header(d.mail.payload, 'In-Reply-To')
    return { attachments, bcc: addresses(header(d.mail.payload, 'Bcc')).map((x) => x.address), reply: answers ? { thread: d.thread, messageId: answers, references: header(d.mail.payload, 'References') ?? '' } : null }
  }
  const draft = defineAction({
    returns: all({ id: T, version: T, to: z.array(T), subject: T }),
    risk: 'C', describe: 'Write a draft into the person’s mailbox, or change one: then give `draft`. Nothing is sent. A changed draft keeps its attachments and becomes plain text.',
    args: z.strictObject({ draft: draftRef.nullable().describe('The draft to change, or null for a new one'), to: z.array(email).max(20), cc: z.array(email).max(20), subject: line(300), text: z.string().min(1).max(50_000), files, replyTo }),
    before: async (a, c) => {
      const stop = await holds(() => replyOf(g, c, a.replyTo, a.subject), async () => { if (a.draft && (await g.mail.draft(c, a.draft.id)).version !== a.draft.version) throw new NotDoneError('changed-meanwhile') })
      return stop ? { stop, notes: [] } : { notes: await whoseAccount(g, c, 'mail') }
    },
    summary: (a) => `${a.draft ? 'Change the draft' : 'Write the draft'} "${a.subject || '(no subject)'}"`,
    run: async (a, c) => {
      const reply = await replyOf(g, c, a.replyTo, a.subject)
      const fresh = await beforehand(attached(db, c, a.files))
      const m = { to: a.to, cc: a.cc, subject: a.subject, text: a.text, mark: markOf(c.actionId) }
      const old = a.draft && await beforehand(kept(c, a.draft, fresh))
      const all = old ? { ...m, ...old, reply: reply ?? old.reply } : { ...m, attachments: fresh, reply }
      const d = a.draft ? await g.mail.changeDraft(c, a.draft.id, all) : await g.mail.makeDraft(c, all)
      return done({ id: d.id, version: d.version, to: a.to, ...(all.bcc?.length ? { bcc: all.bcc } : {}), subject: a.subject, files: all.attachments.map((f) => f.filename), sent: false })
    },
    check: async (a, c) => {
      const ours = markOf(c.actionId)
      if (a.draft) return appeared(header((await g.mail.draft(c, a.draft.id)).mail.payload, 'X-Forge-Mail') === ours, c)
      const r = await g.mail.drafts(c, null, MOST_DRAFTS)
      return inList(r.drafts, r.more ? r.drafts.length : r.drafts.length + 1, (d) => String(d.line.date), (d) => (d.line.mark ? d.line.mark === ours : sameText(d.line.subject, a.subject)), c)
    },
  })

  const people = (m: RawMail, name: string): string[] => addresses(header(m.payload, name)).map((x) => x.address).sort()
  const sameList = (x: readonly string[], y: readonly string[]): boolean => JSON.stringify([...x].map((s) => s.toLowerCase()).sort()) === JSON.stringify([...y].map((s) => s.toLowerCase()).sort())
  interface DraftShown { draft: { id: string; version: string }; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; files: string[] }
  /** The card must show the draft exactly. */
  const sameDraft = async (c: MailWho, a: DraftShown): Promise<RawMail> => {
    const d = await beforehand(g.mail.draft(c, a.draft.id))
    if (d.version !== a.draft.version) throw new NotDoneError('changed-meanwhile')
    const t = mailText(d.mail.payload, null)
    const other = [
      ...(['to', 'cc', 'bcc'] as const).filter((k) => !sameList(people(d.mail, k), a[k])),
      ...(sameText(header(d.mail.payload, 'Subject'), a.subject) ? [] : ['subject']), ...(sameText(wholeText(t).text, a.text) ? [] : ['text']), ...(sameList(t.files.filter((f) => !f.inText).map((f) => f.name), a.files) ? [] : ['files']),
    ]
    if (other.length > 0) throw new NotDoneError(`different-in-the-draft: ${other.join(', ')}. Read it again with mail__read and give it exactly`)
    return d.mail
  }
  const sendDraft = defineAction({
    returns: all({ id: maybe(T), to: T, subject: T }), longText: true,
    risk: 'S', once: true, describe: 'Send a draft that stands in the person’s mailbox. The person must see all of it: read it first with mail__read, then give every address, the subject, the whole text and the names of its files exactly as they are.',
    args: z.strictObject({ draft: draftRef, to: z.array(email).max(50), cc: z.array(email).max(50), bcc: z.array(email).max(50), subject: line(300), text: z.string().max(100_000), files: z.array(z.string().max(200)).max(20).describe('Names of its attachments') }).refine((a) => a.to.length + a.cc.length + a.bcc.length > 0, 'a draft without an address cannot be sent'),
    summary: (a) => `Send the draft "${a.subject || '(no subject)'}" to ${[...a.to, ...a.cc, ...a.bcc].join(', ')}`, outsideFirm: () => true, outgoing: (a) => [...a.to, ...a.cc, ...a.bcc].map((value) => ({ kind: 'address' as const, value })),
    run: async (a, c) => {
      await sameDraft(c, a)
      const r = await g.mail.sendDraft(c, a.draft.id)
      return { ...done({ ...r, to: [...a.to, ...a.cc, ...a.bcc].join(', '), subject: a.subject, files: a.files }), ...keptAs(r.keptBy ?? 'Gmail', r.id) }
    },
    before: async (a, c) => {
      let answers: string | null = null
      const stop = await holds(async () => { const m = await sameDraft(c, a); if (header(m.payload, 'In-Reply-To')) answers = m.id })
      return stop ? { stop, notes: [] } : beforeSending(g, db, c, { to: [...a.to, ...a.cc, ...a.bcc], text: a.text, subject: a.subject }, answers)
    },
    // Gmail takes a draft away the moment it is sent. Gone and not in "Sent": the person may have deleted it.
    check: async (a, c) => {
      const there = await g.mail.draft(c, a.draft.id).then(() => true, (e: unknown) => { if (e instanceof NotDoneError && e.message === 'not-found') return false; throw e })
      if (there) return appeared(false, c)
      return (await wasSent(a, c, false)).happened === 'yes' ? { happened: 'yes' } : { happened: 'unknown' }
    },
  })

  const allThere = async (c: MailWho, mails: ReadonlyArray<{ id: string; name: string }>): Promise<void> => { (await g.mail.tops(c, mails.map((m) => m.id))).forEach((m, i) => sameMail(m, mails[i]!.name)) }
  /** Names to Gmail's own ids. The bin, spam and the inbox are not labels to play with. */
  const labelIds = async (c: MailWho, names: readonly string[]): Promise<Array<{ name: string; id: string | null }>> => {
    const have = names.length > 0 ? await g.mail.labels(c) : []
    return names.map((name) => {
      const low = name.trim().toLowerCase()
      if (MARKS[low]) return { name, id: MARKS[low]! }
      if (['inbox', 'trash', 'bin', 'spam', 'sent', 'draft', 'drafts', 'chat', 'chats'].includes(low) || /^category_/.test(low)) throw new NotDoneError(`label-not-allowed: ${low}`)
      return { name, id: have.find((l) => l.own && l.name.toLowerCase() === low)?.id ?? null }
    })
  }
  const check = async (mails: ReadonlyArray<{ id: string; name: string }>, put: readonly string[], off: readonly string[], c: LookContext): Promise<LookedBack> => {
    const now = await g.mail.tops(c, mails.map((m) => m.id))
    return several(mails.map((m) => m.name), now.map((m) => put.every((l) => m.labels.includes(l)) && off.every((l) => !m.labels.includes(l))), c)
  }
  const mark = async (c: ToolContext, mails: ReadonlyArray<{ id: string; name: string }>, put: readonly string[], off: readonly string[]): Promise<{ changed: Array<{ id: string; name: string }>; already: number }> => {
    const now = await beforehand(g.mail.tops(c, mails.map((m) => m.id)))
    now.forEach((m, i) => sameMail(m, mails[i]!.name))
    // Only these are said to be changed, so that taking it back later touches no other email.
    const changed = mails.filter((_, i) => put.some((l) => !now[i]!.labels.includes(l)) || off.some((l) => now[i]!.labels.includes(l)))
    if (changed.length > 0) await g.mail.mark(c, changed.map((m) => m.id), put, off)
    return { changed, already: mails.length - changed.length }
  }
  const label = defineAction({
    returns: all({ changed: list({ id: T, name: T }), already: N }),
    risk: 'C', describe: 'Put labels on emails or take them off. `starred`, `important` and `unread` work too. `make`: a label that is not there yet is made. Can be taken back.',
    args: z.strictObject({ mails: mailRefs, put: labelNames, off: labelNames, make: z.boolean().default(false) }).refine((a) => a.put.length + a.off.length > 0, 'no label was named').refine((a) => !a.put.some((p) => a.off.some((o) => o.toLowerCase() === p.toLowerCase())), 'the same label cannot be put on and taken off'),
    summary: (a) => [...(a.put.length > 0 ? [`Put ${a.put.join(', ')} on`] : []), ...(a.off.length > 0 ? [`${a.put.length > 0 ? 'and take' : 'Take'} ${a.off.join(', ')} off`] : [])].join(' ') + ` ${a.mails.length} email${a.mails.length === 1 ? '' : 's'}`,
    before: async (a, c) => { const stop = await holds(() => allThere(c, a.mails), () => labelIds(c, [...a.put, ...a.off])); return stop ? { stop, notes: [] } : { notes: await whoseAccount(g, c, 'mail') } },
    run: async (a, c) => {
      const [put, off] = [await beforehand(labelIds(c, a.put)), await beforehand(labelIds(c, a.off))]
      const missing = [...(a.make ? [] : put), ...off].filter((l) => l.id === null).map((l) => l.name)
      if (missing.length > 0) throw new NotDoneError(`no-such-label: ${missing.join(', ')}. Look at the labels of the person: ${(await beforehand(g.mail.labels(c))).filter((l) => l.own).slice(0, 30).map((l) => l.name).join(', ') || 'there are none'}`)
      const ids: string[] = []
      for (const l of put) ids.push(l.id ?? (await g.mail.makeLabel(c, l.name)).id)
      return done(await mark(c, a.mails, ids, off.map((l) => l.id!)))
    },
    check: async (a, c) => {
      const [put, off] = [await labelIds(c, a.put), await labelIds(c, a.off)]
      // A label that is not there cannot stand on an email: '' is found on none.
      return check(a.mails, put.map((l) => l.id ?? ''), off.flatMap((l) => (l.id ? [l.id] : [])), c)
    },
  })
  const archive = defineAction({
    returns: all({ changed: list({ id: T, name: T }), already: N }),
    risk: 'C', describe: 'Take emails out of the inbox. They stay in "All mail" and can be found. `back` true puts them back.', args: z.strictObject({ mails: mailRefs, back: z.boolean().default(false) }),
    summary: (a) => `${a.back ? 'Put' : 'Take'} ${a.mails.length} email${a.mails.length === 1 ? '' : 's'} ${a.back ? 'back into' : 'out of'} the inbox`,
    before: async (a, c) => { const stop = await holds(() => allThere(c, a.mails)); return stop ? { stop, notes: [] } : { notes: await whoseAccount(g, c, 'mail') } },
    run: async (a, c) => done(await mark(c, a.mails, a.back ? ['INBOX'] : [], a.back ? [] : ['INBOX'])),
    check: (a, c) => check(a.mails, a.back ? ['INBOX'] : [], a.back ? [] : ['INBOX'], c),
  })
  return { send: { send }, box: { drafts, draft, send: sendDraft, label, archive } }
}
