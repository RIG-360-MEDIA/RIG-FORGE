/**
 * Can the words on the page be read? Each piece of text against what is really behind it, as WCAG AA counts it: 4.5 to 1,
 * or 3 to 1 when it is large. Run inside the page, so it is written as text: a compiled function would miss its helpers.
 */
import type { Page } from '@playwright/test'

const LOOK = String.raw`(() => {
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const rgba = (c) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); const d = pen.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1)
  const light = (c) => { const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const behind = (el) => { const all = []; for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage.includes('url(')) return null; all.push(rgba(s.backgroundColor)); if (all.at(-1)[3] === 1) break } return all.reverse().reduce((under, c) => over(c, under), [255, 255, 255, 1]) }
  const out = []
  const root = document.querySelector('main') ?? document.body
  for (const el of root.querySelectorAll('*')) {
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim()
    const hint = el.matches('input,textarea') && !el.value ? el.placeholder : ''
    // Folded away: it has a size, but nobody sees it.
    if ((!text && !hint) || !el.checkVisibility()) continue
    const s = getComputedStyle(el); const box = el.getBoundingClientRect()
    if (s.visibility !== 'visible' || box.width < 2 || box.height < 2 || el.closest('[aria-hidden="true"], .sr-only, option, :disabled, [aria-disabled="true"]')) continue
    let opacity = 1; for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity)
    if (opacity === 0) continue
    const back = behind(el); if (!back) continue
    const ink = rgba(text ? s.color : getComputedStyle(el, '::placeholder').color); ink[3] *= opacity
    const [a, b] = [light(over(ink, back)), light(back)]
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const size = parseFloat(s.fontSize); const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
    if (ratio < (large ? 3 : 4.5) - 0.01) out.push(ratio.toFixed(2) + ' "' + (text || hint).slice(0, 50) + '"')
  }
  return [...new Set(out)]
})()`

/** What cannot be read well right now, each with its number. Empty when all is fine. */
export const hardToRead = (page: Page): Promise<string[]> => page.evaluate(LOOK) as Promise<string[]>
