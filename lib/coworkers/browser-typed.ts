/**
 * A page shows what the coworker typed into it. Read again, that is no source: a figure it made up would then look like one
 * it had read. So those fields are taken out before figures are looked up. Pure: no imports.
 */
const FIELD = /^\[\d+ (?:field|choice)\] .*? = "(.*)"/
const squash = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim()
/** A site may write "45000" as "45,000.00" or turn a date round. */
const digits = (s: string): string => [...s.replace(/[^\d०-९]/g, '')].map((c) => (c >= '०' ? String(c.charCodeAt(0) - 0x966) : c)).sort().join('')

/** `typed`: every value the coworker put into a field in this job. */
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
