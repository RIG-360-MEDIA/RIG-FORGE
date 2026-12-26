/**
 * Code that runs inside a page, in a world the page's own scripts cannot see or change. Each function is sent there as
 * text, so it may use nothing from outside itself.
 */

/**
 * Stays in every page from its first moment. Remembers which fields were ever secret, notices the person's own press or
 * key, and swallows a press of ours that lands on something else because the page moved.
 */
export function keeper(words, postal, autocomplete) {
  if (globalThis.forge) return
  const f = { items: new Map(), names: new Map(), prints: new Map(), rows: new Map(), secret: new WeakSet(), secretNames: new Set(), expect: null, missed: false, heard: false, look: 0 }
  globalThis.forge = f
  const WORDS = new RegExp(words, 'iu'), POSTAL = new RegExp(postal, 'giu'), AUTO = new RegExp(autocomplete, 'i')
  const plain = (s) => { const c = (s ?? '').normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, ''); return [c.replace(/([a-z\d])([A-Z])/g, '$1 $2'), c].map((t) => t.replace(/[_\-./:[\]]+/g, ' ')).join(' | ') }
  const mark = (e) => { f.secret.add(e); for (const n of [e.name, e.id]) if (n) f.secretNames.add(n) }
  /** What the words of a field say, by the one list. */
  f.says = (e, label, names = [e.name, e.id]) => e.type === 'password' || AUTO.test(e.getAttribute?.('autocomplete') ?? '') || WORDS.test([...names, label, e.placeholder].map(plain).join(' | ').replace(POSTAL, ' '))
  f.isPostal = (label) => label.replace(POSTAL, '') !== label
  /** Once secret, always secret: a "show password" button turns the field into an ordinary one. */
  f.isSecret = (e, label) => {
    if (f.secret.has(e) || [e.name, e.id].some((n) => n && f.secretNames.has(n))) return true
    if (!f.says(e, label)) return false
    mark(e)
    return true
  }
  // What a thing is called can change while it stays in its place. From nanobrowser (Apache-2.0): probe/source.ts, textDigest and nameSources.
  const digest = (e, max) => { let out = ''; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n && out.length <= max; n = w.nextNode()) out = (out + (n.nodeValue ?? '')).replace(/\s+/g, ' ').trimStart(); return out.trim().slice(0, max) }
  /** What a button is, for comparing only: it never leaves the page. A field that takes values has none, for it changes with them. */
  f.printOf = (e) => {
    const own = e.tagName === 'INPUT' && ['submit', 'button', 'image', 'reset'].includes(e.type)
    if ((/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && !own) || e.isContentEditable) return e.tagName
    return [e.tagName, own ? e.value : digest(e, 400), ...['aria-label', 'aria-labelledby', 'title'].map((a) => e.getAttribute(a) ?? '')].join('\u001f')
  }
  /** The line it stands in: a list may show another entry in the same place. */
  f.rowOf = (e) => { const r = e.closest('tr,li,article,[role=row],[role=listitem]'); return r ? digest(r, 2000) : '' }
  const see = (n) => { if (n.nodeType !== 1) return; if (n.matches('input[type=password]')) mark(n); for (const e of n.querySelectorAll('input[type=password]')) mark(e) }
  new MutationObserver((list) => { for (const m of list) { if (m.type === 'childList') m.addedNodes.forEach(see); else if (m.oldValue === 'password' || m.target.type === 'password') mark(m.target) } })
    .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['type'], attributeOldValue: true })
  if (document.documentElement) see(document.documentElement)
  const onInput = (e) => {
    if (!e.isTrusted) return
    const x = f.expect
    if (!x) {
      // Not from us: the person's own hand.
      if (e.type === 'pointerdown' || (e.type === 'keydown' && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey)) globalThis.forgeByHand?.(e.type)
      return
    }
    if (e.type === 'keydown' || x.key) return
    const path = e.composedPath()
    // A press on the button's own label or frame counts as on the button.
    const same = x.print === undefined || f.printOf(x.el) === x.print
    if (x.el && same && (path.includes(x.el) || (path[0]?.contains?.(x.el) && path[0].closest?.('a,button,label,[role=button]')))) { if (e.type === 'click') f.heard = true; return }
    e.preventDefault(); e.stopImmediatePropagation()
    f.missed = true
  }
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'keydown']) addEventListener(t, onInput, { capture: true, passive: false })
}

/** Where filled secret fields stand in this part of the window: for covering them in a picture. */
export function secretBoxes() {
  const roots = [document], out = []
  for (let i = 0; i < roots.length && roots.length < 200; i++) for (const e of roots[i].querySelectorAll('*')) {
    if (e.shadowRoot) roots.push(e.shadowRoot)
    if (!e.matches('input,textarea,[contenteditable]') || (e.value ?? e.textContent ?? '') === '') continue
    const label = [...(e.labels ?? [])].map((l) => l.textContent).join(' ') || e.getAttribute('aria-label') || ''
    const r = e.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && globalThis.forge.isSecret(e, label)) out.push({ x: r.x, y: r.y, width: r.width, height: r.height })
  }
  return out
}

/** The page as short text: what a visitor sees, with a number in front of everything that can be pressed or filled. */
/** The words of the row, card or box that holds this one of several equal buttons, as far as a person sees them. */
export function rowWords(n, twins) {
  const f = globalThis.forge, me = f.items.get(n), others = twins.map((t) => f.items.get(t)).filter((e) => e && e !== me)
  if (!me) return ''
  const up = (e) => e.parentElement ?? e.getRootNode().host ?? null
  const holds = (box, e) => { for (let x = e; x; x = up(x)) if (x === box) return true; return false }
  let row = me
  for (let next = up(row); next && next !== document.body && !others.some((o) => holds(next, o)); next = up(next)) row = next
  const seen = (e) => {
    if (!e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    const s = getComputedStyle(e), r = e.getBoundingClientRect()
    return parseFloat(s.fontSize) >= 1 && s.clipPath !== 'inset(100%)' && s.clip !== 'rect(0px, 0px, 0px, 0px)' && r.right + scrollX > 0 && r.bottom + scrollY > 0
  }
  const out = []
  const walk = (x) => {
    if (x.nodeType === 3) { if (x.data.trim()) out.push(x.data); return }
    if (x.nodeType !== 1 || x === me || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|DATALIST|IFRAME)$/.test(x.tagName) || !seen(x)) return
    for (const k of x.shadowRoot ? x.shadowRoot.childNodes : x.childNodes) walk(k)
  }
  walk(row)
  const text = out.map((t) => t.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]|[\u{e0000}-\u{e007f}]/gu, '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ')
  return text.length > 240 ? `${text.slice(0, 239)}…` : text
}

/** What a visitor calls each thing on a page: one way for reading a page and for noting what a person shows, so what was shown is found again. */
export function naming() {
  const clean = (t, max = 160) => { const s = (t ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]|[\u{e0000}-\u{e007f}]/gu, '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s }
  const words = (e) => clean(e.innerText || e.value || e.getAttribute('aria-label') || e.title || e.querySelector('img[alt]')?.alt || e.querySelector('svg title')?.textContent, 120)
  const labelOf = (e) => {
    const by = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.innerText).join(' ')
    const near = e.labels?.length ? [...e.labels].map((l) => { const c = l.cloneNode(true); c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); return c.textContent }).join(' ') : ''
    // Old portals put the words in the table cell before the field.
    const cell = e.closest('td')?.previousElementSibling
    const own = clean(by) || clean(e.getAttribute('aria-label')) || clean(near) || (isDrawnTick(e) ? clean(e.innerText) : '') || clean(e.placeholder) || clean(e.title) || (cell && !cell.querySelector('input,select,textarea') ? clean(cell.innerText).replace(/[\s:*]+$/, '') : '') || clean(e.name) || clean(e.id)
    const group = e.type === 'radio' || (isDrawnTick(e) && role(e) === 'radio') ? clean(e.closest('fieldset')?.querySelector('legend')?.innerText) || clean(e.closest('[role=radiogroup]')?.getAttribute('aria-label')) || clean(e.name) : ''
    return (group && group !== own ? `${group}: ${own}` : own).replace(/\s*[:*]+$/, '')
  }
  /** Ticks and switches the site draws itself: they say how they stand. From nanobrowser: outline.ts statesOf, probe/source.ts state. */
  const isDrawnTick = (e) => e.tagName !== 'INPUT' && /^(checkbox|switch|radio)$/.test(role(e)) && e.hasAttribute('aria-checked')
  const isField = (e) => isDrawnTick(e) || /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName) && !['submit', 'button', 'image', 'reset'].includes(e.type) || (e.isContentEditable && !e.parentElement?.isContentEditable)
  const role = (e) => (e.getAttribute('role') ?? '').split(' ')[0]
  const points = (e) => getComputedStyle(e).cursor === 'pointer'
  // Newer sites draw their own lists and buttons: a plain box that opens on a press.
  const isDrawnList = (e) => e.tagName !== 'INPUT' && (role(e) === 'combobox' || (e.getAttribute('aria-haspopup') ?? 'false') !== 'false')
  const isDrawn = (e) => isDrawnList(e) || (!/^(LABEL|TR|TABLE|TBODY|BODY|UL|OL|FORM)$/.test(e.tagName) && !e.closest('label') && (e.tabIndex >= 0 || (points(e) && !points(e.parentElement ?? e))) && (e.innerText ?? '').trim() !== '' && e.innerText.length <= 120)
  /** The words beside a drawn list say what it is for; the words in it say what is chosen. */
  const listName = (e) => { const near = e.previousElementSibling; const own = labelOf(e), plain = own !== clean(e.id) ? own : ''; return plain || (near && !near.querySelector('input,select,textarea,button') && (near.innerText ?? '').length <= 60 ? clean(near.innerText).replace(/\s*[:*]+$/, '') : '') || own }
  const isPress = (e) => e.tagName === 'BUTTON' || (e.tagName === 'INPUT' && ['submit', 'button', 'image', 'reset'].includes(e.type)) || (e.tagName === 'A' && (e.hasAttribute('href') || e.hasAttribute('onclick'))) || e.tagName === 'SUMMARY' || ['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio', 'switch', 'treeitem'].includes(role(e)) || e.hasAttribute('onclick') || isDrawn(e)
  return (globalThis.forgeNaming = { clean, words, labelOf, isDrawnTick, isField, role, listName, isDrawn, isPress })
}

export function readSite(first, maxText, maxItems, naming) {
  const { clean, words, labelOf, isDrawnTick, isField, role, listName, isDrawn, isPress } = naming()
  const f = globalThis.forge
  f.items.clear(); f.names.clear(); f.prints.clear(); f.rows.clear(); f.look += 1
  const out = [], items = [], links = [], tables = []
  let rows = 0, hiddenText = false, tooMany = false
  const inSight = (e) => {
    if (!e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    const s = getComputedStyle(e)
    if (parseFloat(s.fontSize) < 1 || s.clipPath === 'inset(100%)' || s.clip === 'rect(0px, 0px, 0px, 0px)') return false
    const r = e.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return true // it may hold floating parts that are in sight
    if (r.right + scrollX <= 0 || r.bottom + scrollY <= 0) return false
    return !(s.overflow === 'hidden' && (r.width <= 1 || r.height <= 1))
  }
  const BLOCK = /^(P|DIV|SECTION|ARTICLE|HEADER|FOOTER|MAIN|NAV|ASIDE|UL|OL|DL|DT|DD|LI|TABLE|TR|BLOCKQUOTE|PRE|FIGURE|FIGCAPTION|FORM|FIELDSET|LEGEND|ADDRESS|DETAILS|SUMMARY|DIALOG|H[1-6]|HR|CAPTION)$/
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|OBJECT|EMBED|CANVAS|AUDIO|VIDEO|IFRAME|FRAME|OPTION|DATALIST)$/
  const valueOf = (e) => (isDrawnTick(e) ? (e.getAttribute('aria-checked') === 'true' ? 'yes' : 'no') : e.type === 'checkbox' || e.type === 'radio' ? (e.checked ? 'yes' : 'no') : e.type === 'file' ? [...e.files].map((x) => x.name).join(', ') : e.tagName === 'SELECT' ? [...e.selectedOptions].filter((o) => !(o.value === '' && !e.multiple)).map((o) => clean(o.text)).join(', ') : e.isContentEditable && !('value' in e) ? clean(e.innerText, 2000) : e.value)
  const used = new Map()
  const unique = (name) => { const base = name || 'no name'; const n = (used.get(base) ?? 0) + 1; used.set(base, n); return n === 1 ? base : `${base} (${n})` }
  const isLink = (e) => e.tagName === 'A' && /^(https?|blob|data):/.test(e.href) && !/^(#|javascript:)/i.test(e.getAttribute('href') ?? '')
  const add = (e, kind, name, more = {}) => {
    if (items.length >= maxItems) { tooMany = true; return null }
    const n = first + items.length
    const item = { n, kind, name, ...more }
    items.push(item); f.items.set(n, e); f.names.set(n, name); f.prints.set(n, f.printOf(e)); f.rows.set(n, f.rowOf(e))
    return item
  }
  /** Why the browser or the site does not take what stands there. From nanobrowser: probe/source.ts pageFacts. A secret one is only named. */
  const refusal = (e, secret) => {
    const marked = e.getAttribute('aria-invalid') === 'true', plainly = e.willValidate && !e.validity.valid
    if (!marked && !plainly) return ''
    const told = marked ? `${e.getAttribute('aria-errormessage') ?? ''} ${e.getAttribute('aria-describedby') ?? ''}`.split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)).filter((x) => x?.checkVisibility()).map((x) => x.innerText).join(' ') : ''
    return secret ? 'not accepted' : clean(told, 160) || clean(e.validationMessage, 160) || 'not accepted'
  }
  const field = (e) => {
    const label = labelOf(e), secret = f.isSecret(e, label), name = unique(label)
    const drawnTick = isDrawnTick(e)
    const type = drawnTick ? 'tick' : e.isContentEditable && !('value' in e) ? 'text' : e.tagName === 'SELECT' ? 'choice' : e.tagName === 'TEXTAREA' ? 'long text' : e.type === 'checkbox' || e.type === 'radio' ? 'tick' : e.type
    const fixed = !!e.disabled || !!e.readOnly || (drawnTick && e.getAttribute('aria-disabled') === 'true')
    const no = refusal(e, secret)
    const value = secret ? (e.value ? '(filled)' : '') : valueOf(e)
    const options = e.tagName === 'SELECT' ? [...e.options].filter((o) => !o.disabled && !(o.value === '' && /^[-–—.\s]*$|^[-–—\s]*(please )?(select|choose|pick)\b|चुनें/i.test(o.text)) && o.text.trim() !== '').map((o) => clean(o.text)) : null
    // A box that takes no typing but opens a calendar.
    const calendar = !!e.readOnly && !e.disabled && e.tagName === 'INPUT' && /date|calendar|picker|\bdob\b|\bday\b|तारीख|दिनांक|तिथि/i.test(`${label} ${e.name} ${e.id} ${e.className} ${e.placeholder} ${e.getAttribute('aria-haspopup') ?? ''} ${e.parentElement?.className ?? ''}`)
    const required = !!e.required || e.getAttribute('aria-required') === 'true'
    const it = add(e, 'field', name, { type, secret, fixed, required, value, ...(drawnTick ? { drawnTick } : {}), ...(no ? { no } : {}), ...(e.readOnly && !e.disabled ? { opens: true } : {}), ...(calendar ? { calendar } : {}), ...(options ? { options } : {}) })
    if (!it) return ''
    const says = [required ? 'must be filled' : '', calendar ? 'opens a calendar' : fixed ? 'cannot be changed' : '', secret ? 'only the person fills this' : ''].filter(Boolean).join(', ')
    const list = options ? ` choices: ${options.slice(0, 30).join(' / ')}${options.length > 30 ? ` … ${options.length - 30} more` : ''}` : ''
    return `[${it.n} ${type === 'choice' || type === 'tick' || type === 'file' ? type : 'field'}] ${name} = "${clean(value, 300)}"${says ? ` (${says})` : ''}${list}`
  }
  const press = (e) => {
    const shown = words(e), of = role(e) === 'combobox' || e.getAttribute('aria-haspopup') === 'listbox' ? listName(e) : '', drawn = of !== '' && of !== shown
    const name = unique(drawn ? `${of}: ${shown}` : shown)
    const link = isLink(e)
    const it = add(e, link ? 'link' : 'button', name, { off: !!e.disabled || e.getAttribute('aria-disabled') === 'true', ...(drawn ? { drawn: { of, value: /^[-–—.\s]*$|^[-–—\s]*(please )?(select|choose|pick)\b|चुनें/i.test(shown) ? '' : shown } } : {}) })
    if (!it) return name
    if (link && /^https?:/.test(e.href) && links.length < 400) links.push(e.href)
    const on = ['true', 'page'].includes(e.getAttribute('aria-selected') ?? '') || ['page', 'true'].includes(e.getAttribute('aria-current') ?? '')
    return `[${it.n}${link ? '' : ' button'}] ${name}${it.off ? ' (off)' : ''}${on ? ' (open now)' : ''}`
  }
  const kids = (e) => (e.shadowRoot ? [...e.shadowRoot.childNodes] : e.tagName === 'SLOT' && e.assignedNodes().length ? e.assignedNodes() : [...e.childNodes])
  const cellsOf = (tr) => [...tr.children].filter((c) => /^(TD|TH)$/.test(c.tagName) || /^(cell|gridcell|columnheader|rowheader)$/.test(role(c)))
  const dataTable = (t) => {
    if (t.querySelector('table')) return false
    const all = [...t.rows].filter(inSight)
    return all.length >= 2 && all.filter((r) => cellsOf(r).length >= 2).length >= Math.max(2, all.length * 0.5) && !(all.every((r) => cellsOf(r).length === 2) && t.querySelectorAll('input,select,textarea').length >= all.length / 2)
  }
  const line = (text) => out.push(text)
  const rowOf = (tr) => {
    const cells = cellsOf(tr).filter(inSight).map((c) => { const at = out.length; if (isPress(c)) walk(c); else for (const k of kids(c)) walk(k); return out.splice(at).join('').replace(/\s*\n\s*/g, ' ').trim() })
    if (cells.every((c) => c === '')) return
    if (cells.filter((c) => c !== '').length >= 2 && !tr.querySelector('th[scope=col]') && !(tr.parentElement?.tagName === 'THEAD') && cellsOf(tr).some((c) => c.tagName !== 'TH')) rows++
    line(`\n| ${cells.join(' | ')} |`)
  }
  function walk(n) {
    if (n.nodeType === 3) {
      const t = n.data.replace(/\s+/g, ' ')
      if (t.trim() || t === ' ') line(t)
      return
    }
    if (n.nodeType !== 1 || SKIP.test(n.tagName) || n instanceof SVGElement) return
    if (out.length > 60_000) return
    if (!inSight(n)) {
      // Ticks are often drawn by their label while the real box is out of sight.
      if ((n.type === 'checkbox' || n.type === 'radio') && [...(n.labels ?? [])].some(inSight)) { line(` ${field(n)} `); return }
      if (!SKIP.test(n.tagName) && (n.textContent ?? '').trim().length > 3) hiddenText = true
      return
    }
    if (n.type === 'hidden') return
    if (isField(n)) { line(`\n${field(n)}\n`); return }
    if (isPress(n) && !(n.tagName !== 'A' && n.tagName !== 'BUTTON' && n.querySelector('a[href],button,input,select,textarea')) && !(isDrawn(n) && n.tagName !== 'BUTTON' && n.querySelector('li,[role=option],[role=menuitem],[role=button],[tabindex]'))) { line(` ${press(n)} `); return }
    if (n.tagName === 'BR') { line('\n'); return }
    if (n.tagName === 'IMG') { if (clean(n.alt)) line(` (picture: ${clean(n.alt)}) `); return }
    if (n.tagName === 'TABLE' && dataTable(n)) {
      tables.push(n)
      line(`\nTable ${tables.length} (${[...n.rows].filter(inSight).length} lines):`)
      for (const r of n.rows) if (inSight(r)) rowOf(r)
      line('\n')
      return
    }
    if (role(n) === 'row' && cellsOf(n).length >= 2) { rowOf(n); return }
    if (n.tagName === 'LABEL' && n.control && inSight(n.control) && !n.querySelector('a[href]')) { for (const k of n.querySelectorAll('input,select,textarea')) if (inSight(k)) walk(k); return }
    const h = /^H([1-6])$/.exec(n.tagName)
    const block = BLOCK.test(n.tagName) || /^(block|flex|grid|list-item|table)$/.test(getComputedStyle(n).display)
    if (block) line('\n')
    if (h) line(`${'#'.repeat(Number(h[1]))} `)
    if (n.tagName === 'LI') line('- ')
    for (const k of kids(n)) walk(k)
    if (block) line('\n')
  }
  if (document.body) walk(document.body)
  f.tables = tables
  const text = out.join('').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]|[\u{e0000}-\u{e007f}]/gu, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  const hiddenFields = [...document.querySelectorAll('input[type=hidden]')].map((e) => e.name || e.id || '?')
  return {
    address: location.href, title: clean(document.title, 200), text: text.slice(0, maxText), tooLong: text.length > maxText || out.length > 60_000, items, links, tables: tables.length, rows, hiddenText, tooMany, hiddenFields,
    password: items.some((i) => i.kind === 'field' && i.secret && f.items.get(i.n).type === 'password'),
    code: items.some((i) => i.kind === 'field' && i.secret && f.items.get(i.n).type !== 'password'),
    robot: !!document.querySelector('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare"],.g-recaptcha,.h-captcha,.cf-turnstile'),
    ready: document.readyState,
  }
}

/** A cheap fingerprint of how the page looks now, to see when it has come to rest. */
export function restOf(main) {
  const seen = main ? (document.body?.innerText ?? '').trim() : 'part'
  // Hardly anything there, or it says itself that it is still loading.
  const busy = seen === '' || (seen.length < 400 && /\b(loading|please wait)\b|लोड हो रहा|प्रतीक्षा करें/i.test(seen))
  return `${busy ? '|loading|' : ''}${location.href}|${document.readyState}|${document.body?.innerText.length ?? 0}|${document.querySelectorAll('*').length}|${[...document.querySelectorAll('input,select,textarea')].slice(0, 200).map((e) => (e.type === 'password' ? '' : e.value ?? '').length + (e.disabled ? 'd' : '')).join()}`
}

/** One table as columns and rows, with joined cells spread out so that every row has every column. */
export function readTable(number, from, most) {
  const t = globalThis.forge?.tables?.[number - 1]
  if (!t || !t.isConnected) return null
  const grid = [], text = (c) => (c.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 500)
  const lines = [...t.rows].filter((r) => r.checkVisibility())
  lines.forEach((r, y) => {
    grid[y] ??= []
    let x = 0
    for (const c of r.cells) {
      while (grid[y][x] !== undefined) x++
      for (let dy = 0; dy < Math.min(c.rowSpan || 1, lines.length - y); dy++) for (let dx = 0; dx < Math.min(c.colSpan || 1, 100); dx++) { grid[y + dy] ??= []; grid[y + dy][x + dx] = dx === 0 ? text(c) : '' }
      x += Math.min(c.colSpan || 1, 100)
    }
  })
  const width = Math.max(0, ...grid.map((r) => r.length))
  const full = grid.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''))
  const heads = lines.findIndex((r) => r.parentElement.tagName !== 'THEAD' && [...r.cells].some((c) => c.tagName === 'TD'))
  const start = heads < 0 ? 0 : heads
  // Two lines of headings are joined: "Dates" above "Opens" becomes "Dates Opens".
  const columns = Array.from({ length: width }, (_, i) => [...new Set(full.slice(0, start).map((r) => r[i]).filter(Boolean))].join(' ') || `Column ${i + 1}`)
  const body = full.slice(start).filter((r) => r.some((c) => c !== ''))
  return { columns, rows: body.slice(from, from + most), from, of: body.length }
}
