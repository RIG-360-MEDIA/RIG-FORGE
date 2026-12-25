/** What the coworker typed into a page. Pure: no imports. */
const FIELD = /^\[\d+ (?:field|choice)\] .*? = "(.*)"/
const squash = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim()
/** A site may write "45000" as "45,000.00" or turn a date round. */
const digits = (s: string): string => [...s.replace(/[^\d०-९]/g, '')].map((c) => (c >= '०' ? String(c.charCodeAt(0) - 0x966) : c)).sort().join('')

/**
 * A page shows what the coworker typed into it. Read again, that is no source: a figure it made up would then look like one
 * it had read. So those fields are taken out before figures are looked up. `typed`: every value it put into a field in this job.
 */
export function withoutTyped(result: unknown, typed: readonly string[]): unknown {
  if (typed.length === 0 || result === null || typeof result !== 'object') return result
  const words = new Set(typed.map((t) => squash(t).slice(0, 300)))
  const figures = new Set(typed.map(digits).filter((d) => d !== '').flatMap((d) => [d, d.replace(/^00/, '')]))
  const own = (line: string): boolean => {
    const value = FIELD.exec(line)?.[1]
    if (value === undefined || value === '') return false
    const d = digits(value)
    return words.has(squash(value)) || (d !== '' && (figures.has(d) || figures.has(d.replace(/^00/, ''))))
  }
  const clean = (text: string): string => text.split('\n').filter((l) => !own(l)).join('\n')
  const { text, newSince, ...rest } = result as { text?: unknown; newSince?: { lines?: unknown } }
  const lines = newSince && Array.isArray(newSince.lines) ? newSince.lines.filter((l) => !(typeof l === 'string' && own(l))) : []
  return { ...rest, ...(typeof text === 'string' ? { text: clean(text) } : text === undefined ? {} : { text }), ...(lines.length > 0 ? { newSince: lines } : {}) }
}

/** A field that says who gets it. "Your email" is the person themself, so plain "email" does not count. */
const TO = /^(?:to|cc|bcc|recipients?(?: .*)?|send (?:it |this )?to|sent to|mail to|email to|whatsapp to|(?:.* )?(?:of|for) (?:the )?recipient|receiver(?: .*)?|प्राप्तकर्ता(?: .*)?|किसे(?: .*)?|kisko|kise)$/i
const MAIL = /[^\s@,;<>"']+@[^\s@,;<>"']+\.[^\s@,;<>"']+/g

/** Who a form reaches: the people in it, or else the page itself. A second one there gets a loud card, also when one value is different. */
export function reached(values: Readonly<Record<string, string>>, address: string): string[] {
  const people = recipients(values)
  if (people.length > 0 || Object.keys(values).length === 0 || !URL.canParse(address)) return people
  const u = new URL(address)
  return [`page ${u.host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase()]
}

/** The people a form goes to, as far as its own field names say so: mail addresses and phone numbers in "To" and the like. */
export function recipients(values: Readonly<Record<string, string>>): string[] {
  return [...new Set(Object.entries(values).filter(([label]) => TO.test(squash(label).replace(/[\s:*]+$/, ''))).flatMap(([, value]) => {
    const mails = value.match(MAIL)
    if (mails) return mails.map((m) => m.toLowerCase())
    // One person's number, however it is written: with +91, a 0 in front, or neither.
    return value.split(/[,;\n]/).map((v) => v.replace(/[\s().+-]/g, '')).filter((v) => /^\d{10,13}$/.test(v)).map((v) => v.slice(-10))
  }))]
}
