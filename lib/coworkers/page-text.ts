/** A web page as plain text for a model: what a visitor would see, tables as rows, links by number. Nothing is run. */
import { Parser } from 'htmlparser2'

export interface PageText {
  title: string
  text: string
  links: ReadonlyArray<{ text: string; address: string }>
  /** Text the page keeps out of sight. It is left out, and the reader is told: it is often there to trick machines. */
  hiddenText: boolean
}

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'canvas', 'head', 'select', 'textarea'])
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'ul', 'ol', 'dl', 'dt', 'dd', 'table', 'tr', 'blockquote', 'pre', 'figure', 'figcaption', 'form', 'fieldset', 'address', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const UNSEEN = /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?\s*(?:;|$)|font-size\s*:\s*0(?:\.0+)?(?![\d.])|(?:left|top|text-indent)\s*:\s*-\d{3,}/i
const MAX_LINKS = 300
const MAX_DEPTH = 2000

const isHidden = (a: Record<string, string>): boolean => 'hidden' in a || a['aria-hidden'] === 'true' || UNSEEN.test(a.style ?? '')
const tidy = (s: string): string =>
  s.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]|[\u{e0000}-\u{e007f}]/gu, '')
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').split('\n').map(noEmptyCells).join('\n').trim()
/** Empty cells at the end of a table row. By hand: a search pattern takes hours on a row of many thousand cells. */
function noEmptyCells(line: string): string {
  let end = line.length
  while (line.endsWith(' |', end) || line.endsWith(' | ', end)) end -= line[end - 1] === ' ' ? 3 : 2
  return line.slice(0, end)
}

/** Boxes that hold adverts, visitor numbers or a clock. Only for watching a page: a reader still sees them. */
const RESTLESS = /^(?:ads?|adsbygoogle|advert\w*|ad-?(?:box|slot|unit|banner|container|wrapper)|banner-?ads?|sponsor\w*|visitors?|visitor-?\w*|hit-?counter|visit-?counter|counter|clock|live-?(?:clock|time)|date-?time|current-?(?:date|time))$/i
const isRestless = (a: Record<string, string>): boolean => `${a.id ?? ''} ${a.class ?? ''}`.split(/\s+/).some((n) => RESTLESS.test(n))

export function pageText(html: string, address: string, calm = false): PageText {
  const out: string[] = []
  const links: Array<{ text: string; address: string }> = []
  const numbers = new Map<string, number>()
  const stack: Array<{ name: string; skip: boolean; hidden: boolean }> = []
  let title = ''
  let titleOpen = false
  let hiddenText = false
  let base = address
  let link: { href: string; from: number } | null = null
  const endLink = (): void => {
    if (!link) return
    const { href, from } = link
    link = null
    let to: URL
    try { to = new URL(href, base) } catch { return }
    if (to.protocol !== 'http:' && to.protocol !== 'https:') return
    to.hash = ''
    const text = tidy(out.slice(from).join('')).slice(0, 200)
    if (!text) return
    let n = numbers.get(to.href)
    if (n === undefined) {
      if (links.length >= MAX_LINKS) return
      links.push({ text, address: to.href })
      n = links.length
      numbers.set(to.href, n)
    }
    out.push(` [${n}]`)
  }
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'title' && title === '' && !stack.some((s) => s.name === 'svg')) titleOpen = true
      if (name === 'base' && attrs.href) try { base = new URL(attrs.href, address).href } catch { /* a broken base is ignored, as browsers do */ }
      const up = stack[stack.length - 1]
      const skip = (up?.skip ?? false) || SKIP.has(name) || (calm && isRestless(attrs))
      const hidden = (up?.hidden ?? false) || isHidden(attrs)
      if (!VOID.has(name)) {
        if (stack.length >= MAX_DEPTH) throw new Error('page-too-deep')
        stack.push({ name, skip, hidden })
      }
      if (skip || hidden) return
      if (name === 'br' || BLOCK.has(name)) out.push('\n')
      if (/^h[1-6]$/.test(name)) out.push(`${'#'.repeat(Number(name[1]))} `)
      if (name === 'li') out.push('\n- ')
      if (name === 'img' && attrs.alt) out.push(` (picture: ${attrs.alt}) `)
      if (name === 'a') { endLink(); if (attrs.href) link = { href: attrs.href, from: out.length } }
    },
    ontext(t) {
      if (titleOpen) { title += t; return }
      const up = stack[stack.length - 1]
      if (up?.skip) return
      if (up?.hidden) { if (t.trim()) hiddenText = true; return }
      out.push(stack.some((s) => s.name === 'pre') ? t : t.replace(/\s+/g, ' '))
    },
    onclosetag(name) {
      if (name === 'title') titleOpen = false
      const at = stack.map((s) => s.name).lastIndexOf(name)
      const own = at >= 0 ? stack[at] : undefined
      if (at >= 0) stack.length = at
      if (own?.skip || own?.hidden) return
      if (name === 'a') endLink()
      if (name === 'td' || name === 'th') out.push(' | ')
      if (BLOCK.has(name)) out.push('\n')
    },
  }, { decodeEntities: true, lowerCaseTags: true })
  parser.end(html)
  endLink()
  return { title: tidy(title).replace(/\n/g, ' ').slice(0, 300), text: tidy(out.join('')), links, hiddenText }
}
