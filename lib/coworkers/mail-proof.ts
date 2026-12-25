/**
 * Does Google itself vouch for the sender? Anyone can write any name and address into the From line. When an email comes in,
 * Google checks it and writes what it found in one line on top. Only that line counts, and only when it is written the way
 * Google writes it: parts of it (the way back, the seal) are words the sender chose.
 */
import { addresses, domainOf } from './mail-address'
import type { MailPart } from './mail-text'

/** As it stands there. Nothing is unpacked: a packed name could hold a second address. */
const lines = (p: MailPart, name: string): string[] => (p.headers ?? []).filter((h) => h.name?.toLowerCase() === name.toLowerCase()).map((h) => (h.value ?? '').replace(/\s+/g, ' ').trim())

const GOOGLE = 'mx.google.com'
interface Found { how: string; result: string; rest: string }
/** The results in Google's line, without comments. null: the line holds something Google would not write. */
function results(line: string): Found[] | null {
  let out = ''
  let mode: 'plain' | 'comment' | 'quote' = 'plain'
  for (const c of line) {
    if (mode === 'plain') {
      if (c === '(') mode = 'comment'
      else if (c === '"') mode = 'quote'
      else if (c === ')' || c === '\\') return null
      else out += c
    } else if (mode === 'comment') {
      if (c === ')') mode = 'plain'
      else if ('("\\;'.includes(c)) return null
    } else if (c === '"') mode = 'plain'
    else if (!/[\w.+=@/~!#$%&'*?^`{|}-]/.test(c)) return null
  }
  if (mode !== 'plain') return null
  const [by, ...all] = out.split(';').map((s) => s.trim())
  if (by !== GOOGLE) return null
  return all.filter((s) => s !== '').flatMap((s) => { const m = /^([a-z-]+)=([a-z]+)(?:\s+(.*))?$/i.exec(s); return m ? [{ how: m[1]!.toLowerCase(), result: m[2]!.toLowerCase(), rest: m[3] ?? '' }] : [] })
}
const option = (rest: string, name: string): string | null => new RegExp(`(?:^|\\s)${name.replace('.', '\\.')}=(\\S+)`, 'i').exec(rest)?.[1]?.toLowerCase() ?? null

export interface Sender { /** Every address in the From lines. Normally one. */ said: string[]; name: string; /** The one Google vouches for. */ proven: string | null }
export function senderOf(p: MailPart): Sender {
  const from = lines(p, 'From')
  const who = from.flatMap((l) => addresses(l))
  const said = [...new Set(who.map((w) => w.address))]
  const sender: Sender = { said, name: who[0]?.name ?? '', proven: null }
  if (from.length !== 1 || who.length !== 1) return sender
  const domain = domainOf(who[0]!.address)
  const top = lines(p, 'Authentication-Results')[0]
  const found = top === undefined ? null : results(top)
  if (!found) return sender
  const whole = found.filter((r) => r.how === 'dmarc')
  // The rule of the domain itself: pass, for exactly this domain.
  if (whole.length > 0) return whole.length === 1 && whole[0]!.result === 'pass' && option(whole[0]!.rest, 'header.from') === domain ? { ...sender, proven: who[0]!.address } : sender
  // A domain without such a rule: its own seal on the email.
  const sealed = found.some((r) => r.how === 'dkim' && r.result === 'pass' && domainOf(option(r.rest, 'header.i') ?? option(r.rest, 'header.d') ?? '') === domain)
  return sealed ? { ...sender, proven: who[0]!.address } : sender
}

/** "I am away until Monday": written by a program, not by the person. */
export function answersItself(p: MailPart): boolean {
  const auto = lines(p, 'Auto-Submitted')[0]?.toLowerCase() ?? ''
  return auto.startsWith('auto-replied') || lines(p, 'X-Autoreply').length > 0 || lines(p, 'X-Autorespond').length > 0 || /^auto_reply/i.test(lines(p, 'Precedence')[0] ?? '')
    || /^(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office)\b/i.test(lines(p, 'Subject')[0] ?? '')
}
