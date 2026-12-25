// The pretend mailbox, as Forge gets to see a real one today: who wrote, the subject and Google's short preview. Full
// emails, drafts and labels need a permission that Forge does not have yet, and say so here as they do there.
// A job about attachments has mails with files; then the mailbox gives full emails, as with the wider permission.
// It has the type of the real door, so when that gets something new, this no longer compiles and is not forgotten.
import { partOf, type MailDoor, type MailLine, type RawMail } from '../../../lib/coworkers/google-mail'
import { MARK_HEADER, type MailOut } from '../../../lib/coworkers/mail-raw'
import type { MailPart } from '../../../lib/coworkers/mail-text'
import { NotDoneError } from '../../../lib/coworkers/tools'
import type { Mail, Place } from './place'

export const ME = 'asha@office.example'
const addresses = (s: string): string[] => (s.toLowerCase().match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? [])

const line = (m: Mail, place: 'INBOX' | 'SENT'): MailLine => ({ id: m.id, threadId: m.thread ?? `t-${m.id}`, from: m.from, to: m.to, cc: m.cc ?? null, subject: m.subject, date: m.date, snippet: m.snippet, labels: [place], isUnread: false, mark: m.mark ?? null })
const raw = (m: Mail, place: 'INBOX' | 'SENT'): RawMail => ({
  id: m.id, thread: m.thread ?? `t-${m.id}`, labels: [place], snippet: m.snippet, at: new Date(m.date), whole: m.files !== undefined,
  payload: { ...(m.files ? { partId: '', mimeType: 'multipart/mixed', parts: [{ partId: '0', mimeType: 'text/plain', body: { size: m.snippet.length, data: Buffer.from(m.snippet).toString('base64url') } }, ...m.files.map((f, i) => ({ partId: String(i + 1), mimeType: 'application/pdf', filename: f.name, body: { size: f.bytes.length, attachmentId: `a${i + 1}` } }))] } : { mimeType: 'text/plain' }), headers: [['From', m.from], ['To', m.to], ...(m.cc ? [['Cc', m.cc]] : []), ['Subject', m.subject], ['Date', m.date], ['Message-ID', `<${m.id}@mail.example>`], ...(m.mark ? [[MARK_HEADER, m.mark]] : [])].map(([name, value]) => ({ name, value })) },
})

export interface PostParts {
  place: Place
  did: (action: string, args: unknown) => void
  /** Which of these mails fit the words: the same forgiving search as for contacts and files. */
  find: (words: string, from: readonly Mail[]) => Mail[]
  fresh: (list: ReadonlyArray<{ id: string }>, letter: string) => string
}

export function postOffice(o: PostParts): MailDoor {
  const { place: p } = o
  const newestFirst = (l: readonly Mail[]): Mail[] => [...l].sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const all = (): RawMail[] => [...p.mails.map((m) => raw(m, 'INBOX')), ...p.sent.map((m) => raw(m, 'SENT'))].sort((a, b) => b.at.getTime() - a.at.getTime())
  const one = (id: string): RawMail => all().find((m) => m.id === id) ?? (() => { throw new NotDoneError('not-found') })()
  const found = (l: MailLine[], most = l.length) => ({ matches: l.length, messages: l.slice(0, most), more: l.length > most })
  const since = (d: Date): RawMail[] => all().filter((m) => m.labels.includes('INBOX') && m.at >= d)
  const can = {
    whole: p.mails.some((m) => m.files !== undefined),
    me: async () => ME,
    search: async (_w: unknown, words: string, most?: number) => (/in:sent/i.test(words) ? found(o.find(words, newestFirst(p.sent)).map((m) => line(m, 'SENT')), most) : found(newestFirst(o.find(words, p.mails)).map((m) => line(m, 'INBOX')), most)),
    sent: async () => found(newestFirst(p.sent).map((m) => line(m, 'SENT'))),
    newest: async (_w: unknown, labels: string[], most: number) => found(newestFirst(labels.includes('SENT') ? p.sent : p.mails).map((m) => line(m, labels.includes('SENT') ? 'SENT' : 'INBOX')), most),
    fresh: async (_w: unknown, from: Date, most: number) => ({ total: since(from).length, orMore: false, mails: since(from).slice(0, most) }),
    from: async (_w: unknown, address: string, from: Date, most: number) => since(from).filter((m) => addresses(String(m.payload.headers?.find((h) => h.name === 'From')?.value ?? '')).includes(address.toLowerCase())).slice(0, most),
    get: async (_w: unknown, id: string) => one(id),
    thread: async (_w: unknown, id: string) => { const mails = all().filter((m) => m.thread === id).reverse(); if (mails.length === 0) throw new NotDoneError('not-found'); return { id, mails } },
    send: async (_w: unknown, m: MailOut) => {
      const id = o.fresh(p.sent, 's')
      o.did('mail.send', { to: m.to, cc: m.cc, subject: m.subject, text: m.text, files: m.attachments.map((a) => ({ name: a.filename })) })
      const thread = m.reply?.thread ?? `t-${id}`
      p.sent.push({ id, thread, from: ME, to: m.to.join(', '), ...(m.cc.length > 0 ? { cc: m.cc.join(', ') } : {}), subject: m.subject, date: new Date().toISOString(), snippet: m.text.slice(0, 200), ...(m.mark ? { mark: m.mark } : {}) })
      return { id, threadId: thread, to: m.to.join(', '), subject: m.subject }
    },
    labels: async () => ['INBOX', 'SENT'].map((id) => ({ id, name: id, own: false })),
    tops: async (_w: unknown, ids: readonly string[]) => ids.map(one),
  }
  const not = async (): Promise<never> => { throw new NotDoneError('whole-mail-not-allowed') }
  const file = async (_w: unknown, id: string, place: string): Promise<{ part: MailPart; bytes: Buffer; mail: RawMail }> => {
    const [mail, f] = [one(id), p.mails.find((m) => m.id === id)?.files?.[Number(place) - 1]]
    const part = partOf(mail.payload, place)
    if (!f || !part) throw new NotDoneError('no-such-attachment')
    // The world is copied before each job, and a copied Buffer is only an array of bytes.
    return { part, bytes: Buffer.from(f.bytes), mail }
  }
  return { ...can, file, drafts: not, draft: not, makeDraft: not, changeDraft: not, sendDraft: not, makeLabel: not, mark: not }
}
