/** Reading email (F09, T16). Text in an email is written by anyone: it is information, never an order. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { keep, shortName } from './files'
import type { GoogleDoor } from './google'
import type { RawMail } from './google-mail'
import { all, FILE, list, maybe, N, T, YES } from './gives'
import { sameText } from './look-back'
import { header, mailText, type MailText } from './mail-text'
import { id, listedIn, outside, rows, thing } from './tools-google-kit'
import { ours } from './planted'
import { type ActionDef, defineAction, NotDoneError, type ToolContext } from './tools'
import type { Mail } from './web-ask'
import { partEnd, stamp } from './words'

/** One answer to the model; longer texts are read in parts, as with files. */
const PART = 11_000
/** The lines around a text: who, when, the attachments. */
const AROUND = 900
const NO_SUBJECT = '(no subject)'
export const OLDER = '[Older emails quoted below this one]'

export const subjectOf = (m: RawMail): string => header(m.payload, 'Subject') || NO_SUBJECT
/** The whole text as it is read in parts: first what the sender wrote, then the older emails. */
export function wholeText(t: MailText): { text: string; own: number; older: number | null } {
  const own = t.own || (t.older ? '(The sender wrote nothing above the older emails.)' : '')
  return t.older ? { text: `${own}\n\n${OLDER}\n${t.older}`, own: own.length, older: own.length + 2 } : { text: own, own: own.length, older: null }
}
const linksOf = (t: MailText): Array<{ text: string; address: string }> => t.links.slice(0, 20).map((l) => ({ text: l.text.slice(0, 80), address: l.address.length > 160 ? `${l.address.slice(0, 160)}…` : l.address }))
/** An empty list would say that there are none, and a coworker that sent a file would send it again. */
const NO_FILES_SEEN = ours('Only a preview could be read. Whether files are attached cannot be seen here: it does not mean that there are none.')

const noRight = (e: unknown): boolean => e instanceof NotDoneError && e.message === 'google-does-not-allow-this'

/** The email in full where that is allowed, else its top lines and Google's preview. */
export async function openMail(g: GoogleDoor, c: ToolContext, message: string): Promise<RawMail> {
  if (g.mail.whole) try { return await g.mail.get(c, message, true) } catch (e) { if (!noRight(e)) throw e }
  return g.mail.get(c, message, false)
}

/** One email as plain text, for the reader that answers questions about it. */
export async function mailAsText(g: GoogleDoor, c: ToolContext, message: string): Promise<Mail> {
  const m = await openMail(g, c, message)
  const t = m.whole ? mailText(m.payload, header(m.payload, 'Subject')) : null
  const top = (name: string): string[] => { const v = header(m.payload, name)?.replace(/\s+/g, ' ').trim(); return v ? [`${name}: ${v}`] : [] }
  const files = (t?.files ?? []).filter((f) => !f.inText).map((f) => f.name)
  return { id: message, name: subjectOf(m), whole: m.whole, text: [...top('From'), ...top('To'), ...top('Cc'), `Subject: ${subjectOf(m)}`, `Date: ${stamp(m.at)}`, ...(files.length > 0 ? [`Attachments: ${files.join('; ')}`] : []), t ? wholeText(t).text : `Preview: ${m.snippet}`].join('\n') }
}

export function mailReading(g: GoogleDoor, db: CoworkerDb): Record<string, ActionDef<never>> {
  const room = (c: ToolContext, less: number): number => Math.max(1000, Math.min(PART, (c.shown ?? PART + AROUND) - AROUND - less))

  const read = defineAction({
    returns: all({ from: maybe(T), subject: T, date: T, text: T, next: maybe(N), attachments: list({ id: T, name: T, bytes: N }).optional(), thread: T, whole: YES }),
    risk: 'R', describe: 'Read one email: what the sender wrote first, the older emails quoted below it after that. Long ones come in parts: ask again with `next`. `whole` false: only a short preview could be read, so say so; whether files are attached cannot be seen then.',
    args: z.strictObject({ message: id, from: z.number().int().min(0).default(0).describe('0 to start') }), summary: () => 'Read an email',
    run: async (a, c) => {
      const m = await openMail(g, c, a.message)
      const t: MailText = m.whole ? mailText(m.payload, header(m.payload, 'Subject')) : { own: m.snippet, words: m.snippet, older: '', files: [], links: [], notes: [] }
      const w = wholeText(t)
      const own = w.own
      const shownFiles = t.files.filter((f) => !f.inText).slice(0, 40).map((f) => ({ id: f.id, name: f.name, bytes: f.bytes }))
      const pictures = t.files.filter((f) => f.inText).length
      const notes = [...t.notes, ...(m.whole ? [] : [NO_FILES_SEEN]), ...(pictures > 0 ? [`${pictures} picture${pictures === 1 ? '' : 's'} in the text, such as logos, are not shown.`] : []), ...(t.files.length - pictures > 40 ? [`There are ${t.files.length - pictures} attachments; the first 40 are listed.`] : [])]
      const links = a.from === 0 ? linksOf(t) : []
      const end = partEnd(w.text, a.from, room(c, JSON.stringify([shownFiles, notes, links]).length))
      const text = w.text.slice(a.from, end)
      const it = thing({ id: m.id, subject: subjectOf(m) }, 'email')
      const seen = m.whole ? { from: Math.min(a.from, own), to: Math.min(a.from + text.length, own), of: own } : { from: 0, to: 1000, of: 2000 }
      return {
        ...outside({
          id: m.id, thread: m.thread, from: header(m.payload, 'From'), to: header(m.payload, 'To'), cc: header(m.payload, 'Cc'), subject: subjectOf(m), date: stamp(m.at), text, characters: w.text.length,
          next: end < w.text.length ? end : null, ...(w.older !== null ? { olderFrom: w.older } : {}), ...(m.whole ? { attachments: shownFiles } : {}), ...(links.length > 0 ? { links } : {}), ...(notes.length > 0 ? { notes } : {}), whole: m.whole,
        }),
        cover: { opened: [own > 0 ? { ...it, span: seen } : it], listed: [it, ...shownFiles.map((f) => ({ id: `${m.id}/${f.id}`, name: f.name, kind: 'file' as const }))] },
      }
    },
  })

  const thread = defineAction({
    returns: all({ subject: T, mails: list({ id: T, from: maybe(T), date: T, text: T }), next: maybe(N), whole: YES }),
    risk: 'R', describe: 'Read a whole talk by email, oldest first: who wrote what and when. Older emails quoted inside are left out, because they stand here themselves. Long talks come in parts: ask again with `next`.',
    args: z.strictObject({ thread: id, from: z.number().int().min(0).default(0).describe('0 to start') }), summary: () => 'Read a talk by email',
    run: async (a, c) => {
      const t = await g.mail.thread(c, a.thread)
      const texts = t.mails.map((m, i) => { const x: MailText = m.whole ? mailText(m.payload, header(m.payload, 'Subject')) : { own: m.snippet, words: m.snippet, older: '', files: [], links: [], notes: [] }; return { m, x, text: i === 0 && x.older ? wholeText(x).text : x.own } })
      let left = room(c, 0)
      const mails: Array<Record<string, unknown>> = []
      const opened = []
      let next: number | null = null
      for (let i = a.from; i < texts.length; i++) {
        const { m, x, text } = texts[i]!
        const names = x.files.filter((f) => !f.inText).slice(0, 20).map((f) => ({ id: f.id, name: f.name.slice(0, 80), bytes: f.bytes }))
        const head = 260 + JSON.stringify([names, x.notes, header(m.payload, 'To'), header(m.payload, 'Cc')]).length
        if (mails.length > 0 && head + text.length > left) { next = i; break }
        // Only an email that is longer than one whole part is cut, and it says where to read on.
        const end = partEnd(text, 0, Math.max(500, left - head))
        const cut = end < text.length
        mails.push({
          id: m.id, from: header(m.payload, 'From'), to: header(m.payload, 'To'), ...(header(m.payload, 'Cc') ? { cc: header(m.payload, 'Cc') } : {}), date: stamp(m.at), ...(m.labels.includes('DRAFT') ? { draft: true } : {}), text: text.slice(0, end),
          ...(cut ? { readOnWith: `mail__read, message ${m.id}, from ${end}` } : {}), ...(names.length > 0 ? { attachments: names } : {}), ...(x.notes.length > 0 ? { notes: x.notes } : {}),
        })
        const it = thing({ id: m.id, subject: `${subjectOf(m)} (${stamp(m.at).split(',')[0]})` }, 'email')
        opened.push(m.whole ? (x.own.length > 0 ? { ...it, span: { from: 0, to: Math.min(end, x.own.length), of: x.own.length } } : it) : { ...it, span: { from: 0, to: 1000, of: 2000 } })
        left -= head + end
      }
      return { ...outside({ thread: t.id, subject: t.mails[0] ? subjectOf(t.mails[0]) : NO_SUBJECT, emails: t.mails.length, mails, next, whole: t.mails.every((m) => m.whole), ...(t.mails.every((m) => m.whole) ? {} : { notes: [NO_FILES_SEEN] }) }), cover: { opened, listed: t.mails.map((m) => thing({ id: m.id, subject: `${subjectOf(m)} (${stamp(m.at).split(',')[0]})` }, 'email')) } }
    },
  })

  const file = defineAction({
    returns: FILE, risk: 'D', describe: 'Bring an attachment of an email into this job, to read or work on. Gives a file id.',
    args: z.strictObject({ message: id, attachment: z.strictObject({ id: z.string().min(1).max(60), name: z.string().min(1).max(200) }).describe('id and name, exactly as listed with the email') }), summary: (a) => `Bring in ${a.attachment.name}`,
    run: async (a, c) => {
      const f = await g.mail.file(c, a.message, a.attachment.id)
      const named = mailText(f.mail.payload, null).files.find((x) => x.id === a.attachment.id)
      if (!named || !sameText(named.name, a.attachment.name)) throw new NotDoneError('no-such-attachment')
      const k = await keep(db, c, 'computer', named.name, f.bytes)
      if (!k.ok) throw new NotDoneError(['unknown-type', 'locked', 'other-packing'].includes(k.why) ? `not-a-kind-forge-opens: ${k.why}` : k.why)
      return { ...outside({ file: shortName(k.file), name: k.file.name, bytes: k.file.size }), cover: { same: [[`${f.mail.id}/${a.attachment.id}`, shortName(k.file)]] } }
    },
  })

  const search = defineAction({
    returns: all({ matches: N, messages: list({ id: T, from: maybe(T), subject: maybe(T), date: maybe(T), snippet: maybe(T), isUnread: YES }) }),
    risk: 'R', describe: 'Search the person’s email. Words like from:name, is:unread and in:sent work. Shows sender, subject and a short preview only.', args: z.strictObject({ words: z.string().min(1).max(300) }), summary: (a) => `Search your email: ${a.words}`,
    run: async (a, c) => { const r = await g.mail.search(c, a.words); return listedIn(outside({ ...r, messages: rows(r.messages).map(({ mark: _mark, ...m }) => m) }), 'messages', 'email') },
  })
  // Google hands out attachments only together with full emails.
  return { search, read, thread, ...(g.mail?.whole === false ? {} : { file }) }
}
