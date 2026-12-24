import { recordOf, wordsOf } from './asked'

const NOBODY = 'We could not see which account is signed in'
/** Rows for a register, without the mark by which the program knows how they stood. */
export function rowsShown(details: unknown): Record<string, unknown> | null {
  if (typeof details !== 'object' || details === null) return null
  const { stand: _s, ...shown } = details as Record<string, unknown>
  return shown
}

/** The card of ready steps: which ones, on which website, with what. Null when the program did not put the name in. */
export function stepsShown(details: unknown): Record<string, unknown> | null {
  const d = recordOf(details)
  if (wordsOf(d.steps) === '' || wordsOf(d.site) === '') return null
  return { 'Ready steps': d.steps, Website: d.site, ...(Object.keys(recordOf(d.values)).length > 0 ? { 'What is filled in': d.values } : {}) }
}
/**
 * The card of a button on a website, in the order a person checks it: where, as whom, which button, then every value and
 * file. `page`, `n` and `hidden` are only for the program. Null when the page was not read: then all of it is shown raw.
 */
export function siteShown(details: unknown): Record<string, unknown> | null {
  const c = recordOf(recordOf(details).card)
  if (wordsOf(c.site) === '' || wordsOf(c.button) === '') return null
  const nth = typeof c.nth === 'number' ? c.nth : 0
  const button = `${wordsOf(c.button)}${nth > 0 ? ` (number ${nth + 1} with this name)` : ''}`
  const files = Array.isArray(c.files) ? c.files.map(recordOf) : []
  return {
    Website: c.site, 'Signed in as': wordsOf(c.account) || NOBODY, // The site wants to be told as soon as something is chosen in this list: no button is pressed.
    ...(c.list ? { 'Your choice in the list': button } : { Button: button }),
    ...(Object.keys(recordOf(c.values)).length > 0 ? { 'What is sent': c.values } : {}),
    ...(files.length > 0 ? { files: files.map((f) => `${wordsOf(f.name)}${wordsOf(f.field) ? `, for "${wordsOf(f.field)}"` : ''}`) } : {}),
    'Page address': c.address, ...(wordsOf(c.to) !== '' && c.to !== c.address ? { 'Goes to': c.to } : {}),
  }
}
