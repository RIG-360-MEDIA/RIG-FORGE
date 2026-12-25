/** An email as Microsoft Graph gives it, in the shape the mail tools already read. learn.microsoft.com/graph/api/resources/message */
import { createHash } from 'node:crypto'

import type { MailLine, RawMail } from './google-mail'
import { records, text, within } from './graph'
import { MARK_HEADER } from './mail-raw'
import type { MailPart } from './mail-text'

/** Our own mark on an email, kept by Outlook beside it and never sent along: learn.microsoft.com/graph/api/resources/extended-properties-overview */
export const MARK_ID = 'String {7c0d5f0e-3b52-4c7e-9a14-5d1f6f0e8a21} Name ForgeMail'
export const MARK_ASK = `singleValueExtendedProperties($filter=id eq '${MARK_ID}')`
export const TOP = 'id,changeKey,conversationId,conversationIndex,parentFolderId,subject,bodyPreview,from,toRecipients,ccRecipients,bccRecipients,receivedDateTime,sentDateTime,isRead,isDraft,hasAttachments,flag,importance,categories,internetMessageId'
export const WHOLE = `${TOP},body`

/** Folders have numbers of their own in every mailbox. */
export interface Places { inbox: string; sent: string }
/** A name is anything the sender wrote: without the signs that could make a second address of it. */
const person = (v: unknown): string => {
  const e = within(within(v).emailAddress)
  const address = text(e.address).replace(/[\s<>,;"]/g, '')
  const name = text(e.name).replace(/["\\<>\p{Cc}\u2028\u2029]|=\?/gu, ' ').replace(/\s+/g, ' ').trim()
  return address === '' ? (name === '' ? '' : `"${name}"`) : name === '' || name === address ? address : `"${name}" <${address}>`
}
const people = (v: unknown): string => records(v).map(person).filter(Boolean).join(', ')

export function labelsOf(m: Record<string, unknown>, at: Places): string[] {
  const folder = text(m.parentFolderId)
  return [
    ...(folder !== '' && folder === at.inbox ? ['INBOX'] : []), ...(folder !== '' && folder === at.sent ? ['SENT'] : []), ...(m.isDraft === true ? ['DRAFT'] : []), ...(m.isRead === false ? ['UNREAD'] : []),
    ...(text(within(m.flag).flagStatus) === 'flagged' ? ['STARRED'] : []), ...(text(m.importance).toLowerCase() === 'high' ? ['IMPORTANT'] : []),
    ...(Array.isArray(m.categories) ? m.categories.filter((c): c is string => typeof c === 'string').map((c) => `cat:${c.toLowerCase()}`) : []),
  ]
}
/** The first one of a talk has 22 bytes here, every answer five more: learn.microsoft.com/office/client-developer/outlook/mapi/tracking-conversations */
const answers = (m: Record<string, unknown>): boolean => Buffer.from(text(m.conversationIndex), 'base64').length > 22

function topOf(m: Record<string, unknown>): Array<{ name: string; value: string }> {
  const mark = text(records(m.singleValueExtendedProperties).find((p) => text(p.id).toLowerCase() === MARK_ID.toLowerCase())?.value)
  const all: Array<[string, string]> = [
    ['From', person(m.from)], ['To', people(m.toRecipients)], ['Cc', people(m.ccRecipients)], ['Bcc', people(m.bccRecipients)], ['Subject', text(m.subject)], ['Message-ID', text(m.internetMessageId)],
    ['In-Reply-To', m.isDraft === true && answers(m) ? `<${text(m.conversationId)}>` : ''], [MARK_HEADER, mark],
  ]
  return all.filter(([, v]) => v !== '').map(([name, value]) => ({ name, value }))
}

export interface OutlookFile { id: string; name: string; type: string; bytes: number; inText: boolean; kind: 'file' | 'item' | 'link' }
export const filesOf = (rows: ReadonlyArray<Record<string, unknown>>): OutlookFile[] => rows.map((a) => {
  const kind = /itemAttachment$/.test(text(a['@odata.type'])) ? 'item' : /referenceAttachment$/.test(text(a['@odata.type'])) ? 'link' : 'file'
  const name = text(a.name)
  return { id: text(a.id), name: kind === 'item' && !/\.eml$/i.test(name) ? `${name || 'email'}.eml` : name, type: kind === 'item' ? 'message/rfc822' : text(a.contentType) || 'application/octet-stream', bytes: typeof a.size === 'number' ? a.size : 0, inText: a.isInline === true, kind }
})
/** Outlook's own numbers for attachments are too long to copy without a mistake. */
export const placeOf = (id: string): string => `a${createHash('sha256').update(id).digest('hex').slice(0, 12)}`

const filePart = (f: OutlookFile): MailPart => ({
  partId: placeOf(f.id), mimeType: f.kind === 'item' ? 'application/octet-stream' : f.type, filename: f.name, body: { size: f.bytes },
  headers: [{ name: 'Content-Disposition', value: f.inText ? 'inline' : 'attachment' }, ...(f.inText ? [{ name: 'Content-ID', value: `<${placeOf(f.id)}>` }] : [])],
})
/** A file that only lies in the cloud has no bytes here. The reader is told that it is there. */
const linked = (files: readonly OutlookFile[]): MailPart[] => files.filter((f) => f.kind === 'link').map((f) => ({ partId: placeOf(f.id), mimeType: 'text/plain', filename: '', headers: [], body: { data: Buffer.from(`(A file in the cloud goes with this email, not as an attachment: ${f.name})`).toString('base64url') } }))

export function rawOf(m: Record<string, unknown>, at: Places, files: readonly OutlookFile[] | null): RawMail {
  const body = within(m.body)
  const words: MailPart = { partId: 'text', mimeType: text(body.contentType).toLowerCase() === 'html' ? 'text/html' : 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset=utf-8' }], body: { data: Buffer.from(text(body.content), 'utf8').toString('base64url') } }
  const whole = files !== null
  const payload: MailPart = { mimeType: 'multipart/mixed', headers: topOf(m), ...(whole ? { parts: [words, ...linked(files), ...files.filter((f) => f.kind !== 'link').map(filePart)] } : {}) }
  const when = Date.parse(text(m.isDraft === true ? m.sentDateTime || m.receivedDateTime : m.receivedDateTime || m.sentDateTime))
  return { id: text(m.id), thread: text(m.conversationId) || text(m.id), labels: labelsOf(m, at), snippet: text(m.bodyPreview).replace(/\s+/g, ' ').trim(), at: new Date(Number.isFinite(when) ? when : 0), payload, whole }
}
export function lineOf(r: RawMail): MailLine {
  const get = (name: string): string | null => r.payload.headers?.find((h) => h.name === name)?.value ?? null
  return { id: r.id, threadId: r.thread, from: get('From'), to: get('To'), cc: get('Cc'), subject: get('Subject'), date: r.at.getTime() > 0 ? r.at.toISOString() : null, snippet: r.snippet, labels: r.labels, isUnread: r.labels.includes('UNREAD'), mark: get(MARK_HEADER) }
}
