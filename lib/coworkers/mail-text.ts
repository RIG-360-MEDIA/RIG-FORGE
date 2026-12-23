/**
 * An email as text a coworker can read: what the sender wrote, the older emails quoted below it kept apart, and the list
 * of attachments. Nothing is dropped without a word: what cannot be read is named in the notes. Nothing here is run.
 */
import { Parser } from 'htmlparser2'

import { decodeWords } from './mail-address'
import { pageText } from './page-text'

/** One part of an email, as Google gives it. */
export interface MailPart {
  partId?: string | null
  mimeType?: string | null
  filename?: string | null
  headers?: ReadonlyArray<{ name?: string | null; value?: string | null }> | null
  body?: { attachmentId?: string | null; size?: number | null; data?: string | null } | null
  parts?: readonly MailPart[] | null
}
export interface MailFile { id: string; name: string; bytes: number; type: string; /** A picture that stands in the text, such as a logo. */ inText: boolean }
export interface MailText {
  /** What the sender wrote in this email. When there is nothing but an older one, that stands here, so that a reader sees it. */
  own: string
  /** Only what the sender wrote, never an older email. For everything that counts as somebody's word. */
  words: string
  /** Older emails quoted below it. */
  older: string
  files: MailFile[]
  links: Array<{ text: string; address: string }>
  notes: string[]
}

const MOST = 2_000_000
const MOST_PARTS = 500
const MOST_DEEP = 2000
const clean = (s: string | null | undefined): string => decodeWords(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim()
export const header = (p: MailPart | null | undefined, name: string): string | null => headers(p, name)[0] ?? null
export const headers = (p: MailPart | null | undefined, name: string): string[] => (p?.headers ?? []).filter((h) => h.name?.toLowerCase() === name.toLowerCase()).map((h) => decodeWords(h.value ?? '').split(/[\r\n]+/).map((l) => l.trim()).join(' ').trim())
const option = (p: MailPart, name: string): string | null => new RegExp(`;\\s*${name}\\s*=\\s*"?([^";\\s]+)`, 'i').exec(header(p, 'Content-Type') ?? '')?.[1]?.toLowerCase() ?? null

/** Old Windows letters: the curly quotes, dashes and the euro sign. Not every Node knows them by name. */
const WINDOWS = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
const windows = (b: Buffer): string => b.toString('latin1').replace(/[\u0080-\u009f]/g, (c) => WINDOWS[c.charCodeAt(0) - 0x80]!)
const WEST = new Set(['utf-8', 'utf8', 'us-ascii', 'iso-8859-1', 'latin1', 'windows-1252', 'cp1252'])
/** Google says nearly everything in UTF-8, whatever the email itself claims, so that is tried first. */
export function decodeText(data: string, charset: string | null): string {
  const bytes = Buffer.from(data, 'base64url')
  const other = (name: string): string | null => { try { return new TextDecoder(name).decode(bytes) } catch { return null } }
  if (charset && /^(utf-?16|iso-2022)/.test(charset) && (bytes.includes(0) || bytes.includes(0x1b))) return other(charset) ?? bytes.toString('utf8')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return (charset && !WEST.has(charset) ? other(charset) : null) ?? windows(bytes) }
}

/** Marks put into the page's own text, so that they come out in the right place. Whatever the email brings itself is taken out first. */
const [OPEN, CLOSE, REST] = ['\uE000', '\uE001', '\uE002'] as const
const MARKS = /[\uE000-\uE002]|&#(?:x0*e00[0-2]|0*5734[4-6]);?/gi
const QUOTE_CLASS = /(?:^|\s)(?:gmail_quote|gmail_attr|moz-cite-prefix|yahoo_quoted|protonmail_quote|tutanota_quote|zmail_extra|cite)(?:\s|$)/i

/** Mail programs put quoted emails into known boxes. Answers written between two quotes stand outside those boxes. */
function markQuotes(html: string): string {
  const puts: Array<[number, string]> = []
  const stack: Array<{ name: string; quote: boolean }> = []
  let ending = false
  const parser = new Parser({
    onopentag(name, a) {
      // Gmail's outer box also holds the answers written between the quotes: only the quotes inside it count.
      const quote = (name === 'blockquote' && (a.type?.toLowerCase() === 'cite' || QUOTE_CLASS.test(a.class ?? ''))) || (name === 'div' && QUOTE_CLASS.test(a.class ?? '') && !/(?:^|\s)gmail_quote(?:\s|$)/.test(a.class ?? ''))
      if (a.id === 'divRplyFwdMsg' || a.id === 'appendonsend') puts.push([parser.startIndex, REST])
      if (quote) puts.push([parser.endIndex + 1, OPEN])
      if (stack.length >= MOST_DEEP) throw new Error('email-too-deep')
      stack.push({ name, quote })
    },
    onclosetag(name) {
      const at = stack.findLastIndex((s) => s.name === name)
      if (at < 0) return
      for (const s of stack.splice(at)) if (s.quote && !ending) puts.push([parser.startIndex, CLOSE])
    },
  }, { decodeEntities: false, lowerCaseTags: true })
  parser.write(html)
  ending = true
  parser.end()
  let out = ''
  let from = 0
  for (const [at, mark] of puts) { out += html.slice(from, at) + mark; from = Math.max(from, at) }
  return out + html.slice(from)
}

interface Gathered { texts: Array<{ text: string; rich: boolean }>; files: MailFile[]; links: Array<{ text: string; address: string }>; notes: Set<string>; parts: number }
const fresh = (): Gathered => ({ texts: [], files: [], links: [], notes: new Set(), parts: 0 })
const EXT: Record<string, string> = { 'text/calendar': 'invitation.ics', 'message/rfc822': 'attached email.eml', 'message/delivery-status': 'delivery report.txt', 'application/pdf': 'document.pdf' }

function fileOf(p: MailPart): MailFile {
  const type = (p.mimeType ?? 'application/octet-stream').toLowerCase()
  const name = clean(p.filename) || (type === 'message/rfc822' && clean(header(p.parts?.[0], 'Subject')) ? `${clean(header(p.parts?.[0], 'Subject'))}.eml` : EXT[type] ?? `${type.split('/')[0]} ${p.partId || '0'}`)
  const inText = type.startsWith('image/') && header(p, 'Content-ID') !== null && !/^\s*attachment/i.test(header(p, 'Content-Disposition') ?? '')
  return { id: p.partId || '0', name: name.slice(0, 200), bytes: p.body?.size ?? 0, type, inText }
}

function gather(p: MailPart, out: Gathered, depth: number): void {
  if (++out.parts > MOST_PARTS || depth > 30) { out.notes.add('This email has too many parts: not all of them were looked at.'); return }
  const type = (p.mimeType ?? '').toLowerCase()
  if (type.startsWith('multipart/')) {
    if (type === 'multipart/encrypted') out.notes.add(LOCKED)
    if (type !== 'multipart/alternative') { for (const c of p.parts ?? []) gather(c, out, depth + 1); return }
    // The same email written several ways: the one the person sees is taken, the plain one only if that is empty.
    const ways = (p.parts ?? []).map((c) => { const g = fresh(); g.parts = out.parts; gather(c, g, depth + 1); out.parts = g.parts; return g })
    const says = ways.filter((w) => w.texts.some((t) => bare(t.text) !== ''))
    const best = says.filter((w) => w.texts.some((t) => t.rich)).at(-1) ?? says[0] ?? ways[0]
    for (const w of ways) { out.files.push(...w.files); for (const n of w.notes) out.notes.add(n) }
    if (best) { out.texts.push(...best.texts); out.links.push(...best.links) }
    return
  }
  if (/^application\/(?:x-)?pkcs7-mime$/.test(type)) out.notes.add(LOCKED)
  const isText = type === 'text/plain' || type === 'text/html' || type === ''
  if (!isText || clean(p.filename) !== '' || /^\s*attachment/i.test(header(p, 'Content-Disposition') ?? '')) { if ((p.body?.size ?? 0) > 0 || p.body?.attachmentId || p.parts?.length) out.files.push(fileOf(p)); return }
  if (!p.body?.data) { if (p.body?.attachmentId) { out.files.push(fileOf(p)); out.notes.add('A long part of the text came as an attachment: open it to read it.') } return }
  let raw = decodeText(p.body.data, option(p, 'charset'))
  if (raw.length > MOST) { raw = raw.slice(0, MOST); out.notes.add('This email is extremely long: its end was left out.') }
  if (type !== 'text/html') { out.texts.push({ text: flowed(p, raw.replace(MARKS, '').replace(/\r\n?/g, '\n')), rich: false }); return }
  try {
    const page = pageText(markQuotes(raw.replace(MARKS, '')), 'https://mail.invalid/')
    out.texts.push({ text: page.text, rich: true })
    out.links.push(...page.links.filter((l) => !l.address.startsWith('https://mail.invalid/')))
    if (page.hiddenText) out.notes.add('This email holds text that is kept out of sight. It was left out.')
  } catch { out.notes.add('A part of this email could not be read.') }
}
const LOCKED = 'This email is locked: its text can only be read in the person’s own mail program.'
const bare = (s: string): string => s.replace(MARKS, '').replace(/[\s\u200b-\u200f\u2060\ufeff]+/g, '')
/** Long lines that were broken for old mail programs are put together again. */
function flowed(p: MailPart, text: string): string {
  if (option(p, 'format') !== 'flowed') return text
  const del = option(p, 'delsp') === 'yes'
  return text.replace(/^((?!--)(?!>).*) \n(?!>|\n|$)/gm, del ? '$1' : '$1 ')
}

interface Line { text: string; level: number }
/** Below such a line stands an email of somebody else that was passed on. */
export const FORWARDED = /^\s*(?:-{3,}\s*(?:forwarded message|अग्रेषित\s+संदेश|फ़ॉरवर्ड\s+किया\s+गया\s+संदेश)\s*-{3,}|begin forwarded message:)\s*$/i
const ORIGINAL = /^\s*-{2,}\s*(?:original message|original mail|मूल\s+संदेश)\s*-{2,}\s*$/i
/** "On Monday, Asha wrote:", also in Hindi, and any line with a date and an address that ends with a colon. */
const WROTE = (s: string): boolean => s.length < 400 && /\d/.test(s) && (/^\s*on\b.{6,}\bwrote\s*:\s*$/i.test(s) || /ने\s+लिखा\s*:\s*$/.test(s) || /<[^<>\s]+@[^<>\s]+>[^<>]{0,40}:\s*$/.test(s) && /\b(?:19|20)\d\d\b/.test(s))
/** How such a line begins when it runs over several lines: "On", a weekday and a day, or a date in figures. */
const BEGINS = /^\s*(?:on\b|\S+,?\s+\d{1,2}[\s.]|\d{1,4}[-/.])/i
const TOP = /^\s*\*?(from|sent|date|to|cc|subject|प्रेषक|भेजा गया|दिनांक|प्रति|विषय)\s*:\s*\*?\s*(.*)$/i
const FIRST = /^(from|प्रेषक)$/i
const SUBJECT_FORWARD = /^\s*(?:(?:re|aw)\s*:\s*)*(?:fwd?|fw|अग्रे)\s*:/i

/** The top lines of an older email that stand in the text: From, Sent, To, Subject, one after the other. */
function topLines(lines: readonly Line[], i: number): boolean {
  const first = TOP.exec(lines[i]!.text)
  if (!first || !FIRST.test(first[1]!)) return false
  const near = lines.slice(i, i + 9).filter((l) => l.text.trim() !== '').slice(0, 6)
  return new Set(near.map((l) => TOP.exec(l.text)?.[1]?.toLowerCase()).filter(Boolean)).size >= 3
}

function toLines(text: string): Line[] {
  let level = 0
  let rest = false
  const out: Line[] = []
  for (const raw of text.split('\n')) {
    let now = ''
    let had = false
    const put = (last: boolean): void => { if (now.trim() !== '' || (last && !had)) { out.push({ text: now.trimEnd(), level: level + (rest ? 1 : 0) }); had = true } now = '' }
    for (const c of raw) {
      if (c === OPEN || c === CLOSE || c === REST) { put(false); if (c === OPEN) level++; else if (c === CLOSE) level = Math.max(0, level - 1); else rest = true } else now += c
    }
    put(true)
  }
  return out.map((l) => { const m = /^((?:\s*>)+) ?(.*)$/.exec(l.text); return m ? { text: m[2]!, level: l.level + m[1]!.replace(/[^>]/g, '').length } : l })
}

/** Everything from here down is older. An email that was passed on is itself what the person should read, so its first one counts as text. */
function split(text: string, forwarded: boolean): Halves {
  const lines = toLines(text)
  // Changed in their place: a new list for each quote takes hours when an email holds thousands of them.
  const level = (from: number, to: number, by: number): void => { for (let j = from; j < to; j++) lines[j] = { ...lines[j]!, level: Math.max(0, lines[j]!.level + by) } }
  let pass = forwarded
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (FORWARDED.test(l.text)) {
      // The box around it belongs to the mail program: what is inside is the text.
      const box = l.level
      if (box > 0) for (let j = i; j < lines.length && lines[j]!.level >= box; j++) lines[j] = { ...lines[j]!, level: lines[j]!.level - box }
      while (i + 1 < lines.length && (TOP.test(lines[i + 1]!.text) || lines[i + 1]!.text.trim() === '')) i++
      pass = false
      continue
    }
    if (l.level > 0 && !(pass && topLines(lines, i))) continue
    const wrote = [1, 2, 3].find((n) => i + n <= lines.length && lines.slice(i, i + n).every((x) => x.level === 0) && (n === 1 || BEGINS.test(l.text)) && WROTE(lines.slice(i, i + n).map((x) => x.text.trim()).join(' ')))
    if (wrote) {
      let next = i + wrote
      while (next < lines.length && lines[next]!.text.trim() === '') next++
      const all = next < lines.length && lines[next]!.level === 0
      level(i, all ? lines.length : i + wrote, 1)
      if (all) break
      i += wrote - 1
      continue
    }
    if (ORIGINAL.test(l.text) || topLines(lines, i)) {
      if (pass) { pass = false; level(i, lines.length, -l.level); while (i + 1 < lines.length && (TOP.test(lines[i + 1]!.text) || lines[i + 1]!.text.trim() === '')) i++; continue }
      const from = i > 0 && /^\s*[_-]{5,}\s*$/.test(lines[i - 1]!.text) ? i - 1 : i
      level(from, lines.length, 1)
      break
    }
  }
  return place(lines)
}

/** Quotes with an answer below them stay where they are, shortened: without them the answer means nothing. */
const KEEP = 400
interface Halves { own: string; older: string; words: string }
function place(lines: readonly Line[]): Halves {
  const own: string[] = []
  const older: string[] = []
  const last = lines.findLastIndex((l) => l.level === 0 && l.text.trim() !== '')
  if (last < 0) return { own: tidy(lines.map((l) => l.text)), older: '', words: '' }
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.level === 0) { own.push(lines[i]!.text); i++; continue }
    let j = i
    while (j < lines.length && lines[j]!.level > 0) j++
    const group = lines.slice(i, j).map((l) => `${'> '.repeat(l.level - 1)}${l.text}`)
    const whole = tidy(group)
    if (i > last) older.push(...group, '')
    else if (whole !== '') {
      if (whole.length > KEEP + 200) older.push(...group, '')
      const kept = whole.length > KEEP + 200 ? `… ${whole.slice(-KEEP)}` : whole
      own.push(...kept.split('\n').map((l) => `> ${l}`))
    }
    i = j
  }
  return { own: tidy(own), older: tidy(older), words: tidy(lines.filter((l) => l.level === 0).map((l) => l.text)) }
}
const tidy = (lines: readonly string[]): string => lines.join('\n').replace(/[\u200b\u2060\ufeff\u00ad]/g, '').split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()

const BETWEEN = /\b(?:answers?|answered|repl(?:y|ies|ied)|comments?|responses?|see)\b[^.\n]{0,40}\b(?:below|inline|in-line|in (?:red|blue|green|bold)|between)\b|नीचे|\bneeche\b/i

export function mailText(p: MailPart, subject: string | null): MailText {
  const g = fresh()
  gather(p, g, 0)
  const parts = g.texts.map((t) => split(t.text, SUBJECT_FORWARD.test(subject ?? '')))
  const own = parts.map((x) => x.own).filter(Boolean).join('\n\n')
  const older = parts.map((x) => x.older).filter(Boolean).join('\n\n')
  if (older !== '' && own.length < 1500 && BETWEEN.test(own)) g.notes.add('The sender seems to have answered inside the older email below: read that part too.')
  return { own, older, words: parts.map((x) => x.words).filter(Boolean).join('\n\n'), files: g.files, links: g.links, notes: [...g.notes] }
}
