/**
 * Who gets this (E9)? Before the person says yes, code compares every address with what they wrote, with the talk that is
 * answered, with their contacts and with what they sent before. What nobody knows is called new, and where it came from is
 * said. "Everybody" is spelled out. Plain comparing, no model: an address in an email or on a page may be a trap.
 */
import { domainOf, forAnyone, type Who } from './mail-address'
import type { CardNote } from './tools'

export interface Known {
  /** The person's own address. */
  own: string
  /** Everything the person wrote in this job, oldest first. */
  said: readonly string[]
  /** Who is in the talk that is answered. null: this answers nothing. */
  talk: readonly Who[] | null
  colleagues: readonly Who[]
  contacts: readonly Who[]
  /** Addresses they wrote to before. */
  before: ReadonlySet<string>
  /** For an address nobody knows: the step it was found in. */
  foundIn: ReadonlyMap<string, string>
  /** People of the project this job is about. */
  project: readonly Who[]
  /** What could not be looked at, so that "new" may be wrong. */
  unseen: readonly string[]
}

const EVERYBODY = /(?<![\p{L}\p{M}])(?:everybody|everyone|all of them|the whole (?:team|office|group)|all (?:the )?(?:clients|vendors|members|consultants|contractors|people)|sab ?ko|sabhi(?: ko)?|sab log(?:on)?(?: ko)?|सब ?को|सभी(?: को)?|सब लोगों(?: को)?)(?![\p{L}\p{M}])/iu
const GROUP = /^(?:all|everyone|everybody|team|teams|staff|office|group|members|list|company|employees|partners|clients|vendors)(?:[._-].*)?$|(?:^|[._-])(?:all|team|group|list|members)$/i
/** Providers that nearly everybody means when the name is one letter off. */
const BIG = ['gmail.com', 'yahoo.com', 'yahoo.co.in', 'outlook.com', 'hotmail.com', 'rediffmail.com', 'icloud.com']
const MOST_NOTES = 12

/** Is this the address of the one the person calls by this name? */
export function nameFits(k: Known, name: string, address: string): 'yes' | 'other-name' | 'unknown' {
  const a = address.toLowerCase()
  if (inWords(k.said, a)) return 'yes'
  const cards = [...(k.talk ?? []), ...k.colleagues, ...k.contacts, ...k.project].filter((w) => w.address === a)
  if (cards.length === 0) return 'unknown'
  const flat = (s: string): string => s.normalize('NFC').toLowerCase()
  const parts = flat(name).split(/\s+/).filter((p) => p.length > 1)
  // The name on the card may stand in other letters than the person writes it: then the first part of the address counts too.
  return cards.some((w) => parts.some((p) => flat(w.name).split(/\s+/).includes(p) || a.slice(0, a.lastIndexOf('@')).includes(p))) ? 'yes' : 'other-name'
}

/** One letter more, less, other, or two that changed places. */
export function oneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  const [x, y] = [a.slice(i), b.slice(i)]
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x.length > 1 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
}
const inWords = (said: readonly string[], address: string): boolean => {
  const safe = address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const r = new RegExp(`(?<![\\w.+-])${safe}(?![\\w-]|\\.[\\w-])`, 'i')
  return said.some((s) => r.test(s))
}
const show = (w: Who): string => (w.name ? `${w.name} (${w.address})` : w.address)
const some = (all: readonly string[], most = 8): string => (all.length > most ? `${all.slice(0, most).join(', ')} and ${all.length - most} more` : all.join(', '))

export function whoNotes(to: readonly string[], k: Known): CardNote[] {
  const all = [...new Set(to.map((a) => a.toLowerCase()))].filter((a) => a !== k.own)
  const warn: string[] = []
  const info: string[] = []
  const know = [...(k.talk ?? []), ...k.colleagues, ...k.contacts, ...k.project]
  const nameOf = (a: string): Who => ({ address: a, name: know.find((w) => w.address === a && w.name)?.name ?? '' })
  const isKnown = (a: string): boolean => inWords(k.said, a) || know.some((w) => w.address === a) || k.before.has(a)
  const familiar = [...new Set([k.own, ...know.map((w) => w.address), ...k.before])].filter((a) => a !== '')

  for (const a of all) {
    const near = isKnown(a) ? undefined : familiar.find((f) => oneOff(f, a))
    const big = BIG.find((d) => oneOff(d, domainOf(a)))
    if (near) warn.push(`${a} is one letter away from ${near}, which you know. Is this the right one?`)
    else if (big && !BIG.includes(domainOf(a))) warn.push(`${a}: did you mean ${big}?`)
    if (!isKnown(a)) {
      const from = k.foundIn.get(a)
      warn.push(`New: ${a}. It is not in your words, ${k.talk ? 'this talk, ' : ''}your contacts or among those you wrote to before.${from ? ` It was found in this step: ${from}.` : ''}`)
    }
    if (GROUP.test(a.slice(0, a.lastIndexOf('@')))) warn.push(`${a} looks like a group. Everybody in it gets this.`)
  }
  // The same first name twice among those they know: "Ravi" may be the other one.
  for (const a of all) {
    const first = nameOf(a).name.split(/\s+/)[0] ?? ''
    if (first.length < 3 || inWords(k.said, a) || !k.said.some((s) => new RegExp(`(?<![\\p{L}\\p{M}])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}])`, 'iu').test(s))) continue
    const same = [...new Map(know.filter((w) => w.name.split(/\s+/)[0]?.toLowerCase() === first.toLowerCase()).map((w) => [w.address, w])).values()].filter((w) => !all.includes(w.address) && w.address !== k.own)
    if (same.length > 0) warn.push(`You know more than one ${first}. This goes to ${show(nameOf(a))}, not to ${some(same.map(show), 3)}.`)
  }

  const everybody = k.said.some((s) => EVERYBODY.test(s))
  const circle = (k.talk ?? k.project).filter((w) => w.address !== k.own && !/^(?:no-?reply|do-?not-?reply|donotreply|mailer-daemon)/i.test(w.address))
  const missing = [...new Map(circle.filter((w) => !all.includes(w.address)).map((w) => [w.address, w])).values()]
  const where = k.talk ? 'talk' : 'project'
  if (everybody) {
    info.push(`"Everybody" here means ${all.length === 1 ? 'one person' : `these ${all.length}`}: ${some(all.map((a) => show(nameOf(a))), 30)}.`)
    if (missing.length > 0) warn.push(`Not getting it, though they are in this ${where}: ${some(missing.map(show))}.`)
  } else if (k.talk && missing.length > 0) info.push(`In this talk, but not getting this answer: ${some(missing.map(show))}.`)
  if (k.talk) {
    const added = all.filter((a) => isKnown(a) && !k.talk!.some((w) => w.address === a))
    if (added.length > 0) info.push(`Not in this talk until now: ${some(added.map((a) => show(nameOf(a))))}.`)
  }
  const home = domainOf(k.own)
  const [inside, outside] = [all.filter((a) => domainOf(a) === home), all.filter((a) => domainOf(a) !== home)]
  if (k.own !== '' && !forAnyone(home) && inside.length > 0 && outside.length > 0) info.push(`Outside your firm: ${some(outside)}.`)
  if (k.unseen.length > 0 && all.some((a) => !isKnown(a))) info.push(`Not looked at: ${k.unseen.join(', ')}. So a new address may be known to you after all.`)
  return [...warn.map((text) => ({ kind: 'warn' as const, text })), ...info.map((text) => ({ kind: 'info' as const, text }))].slice(0, MOST_NOTES)
}

const SECRET = /(?<![\p{L}\p{M}])(?:pass ?word|passcode|passwd|pwd|otp|cvv|पासवर्ड|ओटीपी)(?![\p{L}\p{M}])\s*(?:is|=|:|-|hai|है)?\s*(\S*\d\S*)|\b((?:sk|pk|ghp|gho|xox[abp]|AKIA|AIza|ya29)[-_A-Za-z0-9.]{12,}|eyJ[\w-]+\.[\w-]+)|(-----BEGIN [A-Z ]*KEY)/giu
const LONG_NUMBER = /(?<![\d-])(?:\d[ -]?){11,18}\d(?![\d-])/g
/** A password or key goes out only when the person wrote it themselves. Long numbers may be a bank account, so they are only pointed at. */
export function secretsIn(text: string, said: readonly string[]): { stop: boolean; notes: CardNote[] } {
  const found = [...text.matchAll(SECRET)].map((m) => (m[1] ?? m[2] ?? m[3] ?? '').replace(/[.,;)]+$/, ''))
  const own = found.filter((f) => said.some((s) => s.includes(f)))
  const numbers = [...new Set([...text.matchAll(LONG_NUMBER)].map((m) => m[0].replace(/\D/g, '')))]
  return {
    stop: own.length < found.length,
    notes: [...(own.length > 0 ? [{ kind: 'warn' as const, text: 'There is a password, code or key in the text. Whoever gets this can use it.' }] : []), ...(numbers.length > 0 ? [{ kind: 'info' as const, text: `There is a long number in the text, such as an account or card number. It ends in ${some(numbers.map((n) => n.slice(-4)), 4)}.` }] : [])],
  }
}
