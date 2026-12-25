/** Builds an email the way mail programs send it. The same content always gives the same bytes, so a second try is the same email. */
import { createHash } from 'node:crypto'

export interface MailOut {
  to: string[]
  cc: string[]
  bcc?: string[]
  subject: string
  text: string
  attachments: Array<{ filename: string; mimeType: string; content: Buffer }>
  /** An answer in the same talk. */
  reply?: { thread: string; messageId: string; references: string } | null
  /** Our own mark: by this the email is found again when Google's answer gets lost. */
  mark?: string | null
}
export const MARK_HEADER = 'X-Forge-Mail'
/** Stands in the subject of a note that Forge sends to its own person (see mail-notes.ts). No coworker may write below one. */
export const NOTE_MARK = /\[forge ([a-z2-9]{26})\]/
/** From the number of the step, but it does not give that number away. */
export const markOf = (actionId: string): string => createHash('sha256').update(`mail\n${actionId}`).digest('hex').slice(0, 32)
export const messageIdOf = (mark: string, own: string): string => `<forge-${mark}@${own.slice(own.lastIndexOf('@') + 1) || 'localhost'}>`

/** A line break inside a top line would start a new one, such as a hidden Bcc. */
const oneLine = (v: string): string => v.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim()
const ascii = (v: string): boolean => /^[\x20-\x7e]*$/.test(v)
/** Other letters than English, in pieces of at most 75 characters, never cut inside a letter. */
function words(text: string): string {
  if (ascii(text) && !text.includes('=?')) return text
  const out: string[] = []
  let now = ''
  for (const c of text) {
    if (Buffer.byteLength(now + c, 'utf8') > 42) { out.push(now); now = '' }
    now += c
  }
  return [...out, now].map((p) => `=?UTF-8?B?${Buffer.from(p, 'utf8').toString('base64')}?=`).join('\r\n ')
}
/** Long lists of people go over several lines. */
const people = (all: readonly string[]): string => all.map(oneLine).join(',\r\n ')
/** `name` for old mail programs, `name*` with the true letters for all others. */
function called(kind: 'name' | 'filename', name: string): string {
  const safe = oneLine(name).replace(/["\\]/g, '')
  if (ascii(safe)) return `${kind}="${safe}"`
  const star = encodeURIComponent(safe).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${kind}="${safe.replace(/[^\x20-\x7e]/g, '_')}";\r\n ${kind}*=UTF-8''${star}`
}
const packed = (b: Buffer): string => b.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')

export function rawMail(m: MailOut, own: string): Buffer {
  const top = [
    ...(m.to.length > 0 ? [`To: ${people(m.to)}`] : []), ...(m.cc.length > 0 ? [`Cc: ${people(m.cc)}`] : []), ...(m.bcc?.length ? [`Bcc: ${people(m.bcc)}`] : []),
    `Subject: ${words(oneLine(m.subject))}`,
    ...(m.mark ? [`Message-ID: ${messageIdOf(m.mark, own)}`, `${MARK_HEADER}: ${m.mark}`] : []),
    ...(m.reply?.messageId ? [`In-Reply-To: ${oneLine(m.reply.messageId)}`, `References: ${[...new Set(`${m.reply.references} ${m.reply.messageId}`.split(/\s+/).map(oneLine).filter(Boolean))].slice(-20).join('\r\n ')}`] : []),
    'MIME-Version: 1.0',
  ]
  const text = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', packed(Buffer.from(m.text.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n'), 'utf8'))]
  if (m.attachments.length === 0) return Buffer.from([...top, ...text].join('\r\n'), 'utf8')
  const line = `forge_${createHash('sha256').update(JSON.stringify([m.mark ?? '', m.subject, m.text, m.attachments.map((a) => [a.filename, a.content.length])])).digest('hex').slice(0, 40)}`
  const files = m.attachments.flatMap((a) => [`--${line}`, `Content-Type: ${a.mimeType};\r\n ${called('name', a.filename)}`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment;\r\n ${called('filename', a.filename)}`, '', packed(a.content)])
  return Buffer.from([...top, `Content-Type: multipart/mixed; boundary="${line}"`, '', `--${line}`, ...text, ...files, `--${line}--`, ''].join('\r\n'), 'utf8')
}
