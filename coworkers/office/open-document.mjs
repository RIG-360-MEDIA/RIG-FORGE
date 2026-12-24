/** Reads the words of OpenDocument texts and slides (LibreOffice, OpenOffice). Their sheets are read with the other sheets. Part of the boxed program. */
import { no, Parts } from './parts.mjs'

const DEEPEST = 400

/** What is written in one part, told piece by piece: a tag opens, a tag closes, words. */
async function walk(xml, open, close, words) {
  // No such file has one; it can only be meant to do harm.
  if (/<!(?:DOCTYPE|ENTITY)/i.test(xml)) no('cannot-be-opened')
  const { Parser } = await import('htmlparser2')
  let deep = 0
  let bad = false
  const p = new Parser({ onopentag: (n, a) => { if (++deep > DEEPEST) no('cannot-be-opened'); open(n, a) }, onclosetag: (n) => { deep--; close(n) }, ontext: words, onerror: () => { bad = true } }, { xmlMode: true, decodeEntities: true })
  p.end(xml)
  if (bad) no('cannot-be-opened')
}

export async function openDocument(bytes, slides) {
  const parts = await Parts.open(bytes)
  if (/encryption-data/.test(await parts.text('META-INF/manifest.xml') ?? '')) no('locked-with-a-password')
  const xml = await parts.text('content.xml') ?? no('cannot-be-opened')
  const notes = new Set()
  const out = []
  let line = ''
  let skip = 0
  let cells = null
  let slide = 0
  let list = 0
  const put = () => { const t = line.replace(/[ \t]+$/, ''); line = ''; if (t.trim() !== '') out.push(t) }
  const SKIP = ['office:annotation', 'text:tracked-changes', 'text:note-citation', 'office:forms', 'svg:title', 'svg:desc']
  await walk(xml, (n, a) => {
    if (skip > 0 || SKIP.includes(n)) {
      skip++
      if (n === 'office:annotation') notes.add('This document has comments.')
      if (n === 'text:tracked-changes') notes.add('This document has tracked changes that are not settled.')
      return
    }
    if (n === 'text:h' && !cells) line += `${'#'.repeat(Math.min(6, Math.max(1, Number(a['text:outline-level'] ?? 1))))} `
    else if (n === 'text:list-item') list++
    else if (n === 'text:p' && list > 0 && !cells && line === '') line = '- '
    else if (n === 'text:s') line += ' '.repeat(Math.min(200, Number(a['text:c'] ?? 1)))
    else if (n === 'text:tab') line += '\t'
    else if (n === 'text:line-break') line += cells ? ' ' : '\n'
    else if (n === 'table:table-row') { put(); cells = { row: [], again: 1 } }
    else if ((n === 'table:table-cell' || n === 'table:covered-table-cell') && cells) cells.again = Math.min(60, Number(a['table:number-columns-repeated'] ?? 1))
    else if (n === 'draw:page' && slides) { put(); slide++; out.push(`${slide > 1 ? '\n' : ''}[slide ${slide}]`) }
    else if (n === 'presentation:notes' && slides) { put(); out.push('[notes]') }
  }, (n) => {
    if (skip > 0) { skip--; return }
    if (n === 'text:list-item') list--
    else if (n === 'text:p' || n === 'text:h') { if (cells) line += ' '; else put() }
    else if ((n === 'table:table-cell' || n === 'table:covered-table-cell') && cells) { const t = line.replace(/\s+/g, ' ').replaceAll('|', '/').trim(); line = ''; for (let i = 0; i < cells.again; i++) cells.row.push(t) }
    else if (n === 'table:table-row' && cells) { while (cells.row.length > 1 && cells.row.at(-1) === '') cells.row.pop(); const t = cells.row.join(' | '); if (/[^\s|]/.test(t)) out.push(t); cells = null }
    else if (n === 'table:table') out.push('')
  }, (t) => { if (skip === 0) line += t.replace(/\s+/g, ' ') })
  put()
  if (slides && slide === 0) no('cannot-be-opened')
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\[notes\]\n(?=\n|$)/g, '').trim(), ...(slides ? { pages: slide } : {}), notes: [...notes] }
}
