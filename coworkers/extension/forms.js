/**
 * Web forms in the person's own Chrome. "Look" only reads. "Submit" is one step, after the yes: a fresh tab, the
 * same page as was shown, exactly the approved values, one request. Nothing is typed anywhere before the yes, so
 * there is nothing to leak while the person decides. When anything differs, nothing is sent.
 */
import { newLines } from './excerpt.js'
import { takes } from './fits.js'
import * as guard from './guard.js'
import { ID_WORDS } from './secret.js'

const MAX_TEXT = 20_000
const MAX_FIELDS = 300
const SETTLE_MS = 700
const ANSWER_MS = 6_000

const NO_FIT = 'this value does not fit this field'
const stop = (why) => Object.assign(new Error(why), { notDone: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Runs inside the page, in a world its scripts cannot change. */
function readPage(maxFields, maxText, idWords) {
  const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0' && r.right > 0 && r.bottom + scrollY > 0 }
  const clean = (t) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  const pathOf = (e) => { const p = []; for (let x = e; x && x !== document.documentElement; x = x.parentElement) p.unshift(`${CSS.escape(x.tagName.toLowerCase())}:nth-child(${[...x.parentElement.children].indexOf(x) + 1})`); return `html>${p.join('>')}` }
  const labelOf = (e) => {
    const by = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean).map((i) => document.getElementById(i)?.innerText).join(' ')
    const inside = e.labels?.[0] ? [...e.labels].map((l) => { const c = l.cloneNode(true); c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); return c.textContent }).join(' ') : ''
    const own = clean(by) || clean(e.getAttribute('aria-label')) || clean(inside) || clean(e.placeholder) || clean(e.title) || clean(e.name) || clean(e.id)
    const group = e.type === 'radio' ? clean(e.closest('fieldset')?.querySelector('legend')?.innerText) || clean(e.name) : ''
    return group && group !== own ? `${group}: ${own}` : own
  }
  // The one list, which already watches this page from its first moment (page-code.js).
  // Beside the words "PIN code" a field called just "pin" is a postal code.
  const secret = (e) => { const f = globalThis.forge, l = labelOf(e); return f.says(e, l, [e.name, e.id].filter((x) => !(f.isPostal(l) && /^pin$/i.test(x ?? '')))) || new RegExp(idWords, 'i').test(l.replace(/[_-]/g, ' ')) }
  const valueOf = (e) => (e.type === 'checkbox' || e.type === 'radio' ? (e.checked ? 'yes' : 'no') : e.tagName === 'SELECT' ? (e.multiple ? [...e.selectedOptions].map((o) => o.text.trim()).join(', ') : e.value === '' && e.selectedIndex <= 0 ? '' : clean(e.selectedOptions[0]?.text)) : e.value)
  const isButton = (e) => e.tagName === 'BUTTON' || ['submit', 'button', 'image'].includes(e.type) || e.getAttribute('role') === 'button'
  const all = [...document.querySelectorAll('input,textarea,select,button,[role=button],[contenteditable=true],[contenteditable=""]')]
  const used = new Map()
  const unique = (name) => { const base = name || 'no name'; const n = (used.get(base) ?? 0) + 1; used.set(base, n); return n === 1 ? base : `${base} (${n})` }
  const fields = [], buttons = [], hidden = []
  for (const e of all) {
    if (isButton(e)) { if (shown(e)) buttons.push({ label: unique(`button ${clean(e.innerText || e.value || e.getAttribute('aria-label') || e.title)}`).slice(7), at: pathOf(e), sendsTo: e.form ? (e.formAction && e.hasAttribute('formaction') ? e.formAction : e.form.action) : null, off: !!e.disabled }); continue }
    if (e.type === 'hidden' || !shown(e) && e.type !== 'checkbox' && e.type !== 'radio') { hidden.push(e.name || e.id || '?'); continue }
    const type = e.isContentEditable && !('value' in e) ? 'rich text' : e.tagName === 'SELECT' ? 'choice' : e.tagName === 'TEXTAREA' ? 'long text' : e.type
    const isSecret = secret(e)
    fields.push({ label: unique(labelOf(e)), at: pathOf(e), type, value: isSecret ? (e.value ? '(filled)' : '') : type === 'rich text' ? clean(e.innerText) : valueOf(e), required: !!e.required || e.getAttribute('aria-required') === 'true', secret: isSecret, fixed: !!e.disabled || !!e.readOnly, name: e.name ?? '', ...(e.tagName === 'SELECT' ? { options: [...e.options].filter((o) => !o.disabled).map((o) => clean(o.text)).slice(0, 200) } : {}) })
  }
  const robot = !!document.querySelector('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare"],.g-recaptcha,.h-captcha,.cf-turnstile')
  return { address: location.href, title: document.title.slice(0, 200), text: (document.body?.innerText ?? '').slice(0, maxText), fields: fields.slice(0, maxFields), buttons: buttons.slice(0, 100), hidden, robot, tooMany: fields.length > maxFields }
}
const read = (tab) => guard.lookAt(tab, `(${readPage.toString()})(${MAX_FIELDS},${MAX_TEXT},${JSON.stringify(ID_WORDS)})`)

/** The page as it was shown: its fields, choices and buttons. Values a site sets anew each time are left out. */
async function checkOf(p) {
  const u = new URL(p.address)
  const text = JSON.stringify([u.origin + u.pathname, p.fields.map((f) => [f.label, f.type, f.required, f.fixed, f.options ?? null, f.name]), p.buttons.map((b) => [b.label, b.sendsTo && new URL(b.sendsTo).origin + new URL(b.sendsTo).pathname]), p.hidden])
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Pages often finish drawing a moment after loading. Waits until two reads in a row agree. */
async function steady(tab) {
  let last = await read(tab)
  for (let i = 0; i < 8; i++) {
    await wait(SETTLE_MS)
    const now = await read(tab)
    if (now.fields.length > 0 || i > 2) if ((await checkOf(now)) === (await checkOf(last)) && now.text === last.text) return now
    last = now
  }
  return last
}

export async function look({ address }) {
  const tab = await guard.openNew(address)
  try {
    const p = await steady(tab)
    if (p.tooMany) throw stop('too-many-fields')
    return {
      address: p.address, title: p.title, check: await checkOf(p), text: p.text, robotCheck: p.robot,
      fields: p.fields.map(({ at: _at, name: _name, ...f }) => f), buttons: p.buttons.filter((b) => !b.off).map((b) => ({ label: b.label, sendsTo: b.sendsTo })),
    }
  } finally {
    await guard.close(tab)
  }
}

/** Every approved value must be in the request, or the page sent something other than what the person saw. */
function carries(body, url, values) {
  let text = `${url}\n${body}`
  try { text += `\n${decodeURIComponent(`${url}\n${body}`.replace(/\+/g, ' '))}` } catch { /* not that kind of text */ }
  text += `\n${text.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))}`.replace(/\\n/g, '\n').replace(/\\"/g, '"')
  const flat = (s) => s.replace(/\r\n?/g, '\n')
  return values.every((v) => flat(text).includes(flat(v)))
}

export async function submit({ address, check, button, sendsTo, values }) {
  const tab = await guard.openNew(address)
  let sent = false
  try {
    const p = await steady(tab)
    const b = p.buttons.find((x) => x.label === button)
    if (p.robot) throw stop('robot-check')
    if (p.address !== address || (await checkOf(p)) !== check || !b || b.off || (b.sendsTo ?? null) !== (sendsTo ?? null)) throw stop('page-changed')
    const byLabel = new Map(p.fields.map((f) => [f.label, f]))
    for (const label of Object.keys(values)) {
      const f = byLabel.get(label)
      if (!f) throw stop('no-such-field')
      if (f.secret) throw stop('person-fills-this')
    }
    // Whatever the page already holds would go too, so it must have been on the card.
    for (const f of p.fields) {
      const will = Object.hasOwn(values, f.label)
      if (!will && f.value !== '' && !(f.value === 'no' && ['checkbox', 'radio'].includes(f.type))) throw stop('not-on-the-card')
      if (will && f.fixed && f.value !== values[f.label]) throw stop('field-cannot-change')
    }
    for (const [label, value] of Object.entries(values)) {
      const f = byLabel.get(label)
      if (!f.fixed && f.value !== value) await guard.setField(tab, f.at, value).catch((e) => { throw stop(e.message === NO_FIT ? `${NO_FIT}: ${label.slice(0, 40)}${takes(f.type) ? ` takes ${takes(f.type)}` : ''}` : String(e.message)) })
    }
    // Read back: a page may have changed what was typed, or shown new fields.
    const filled = await read(tab)
    const now = new Map(filled.fields.map((f) => [f.label, f.value]))
    if (Object.entries(values).some(([l, v]) => now.get(l)?.replace(/\r\n?/g, '\n') !== v.replace(/\r\n?/g, '\n'))) throw stop('page-changed-a-value')
    if (filled.fields.some((f) => !Object.hasOwn(values, f.label) && f.value !== '' && f.value !== 'no' )) throw stop('not-on-the-card')

    const tries = await guard.press(tab, b.at)
    const main = tries.filter((t) => (sendsTo ? sameSpot(t.url, sendsTo) : new URL(t.url).origin === new URL(address).origin && t.method !== 'GET'))
    if (main.length === 0) throw stop(tries.length > 0 ? 'would-go-elsewhere' : 'page-would-not-send')
    if (main.length > 1) throw stop('more-than-one-request')
    const written = Object.entries(values).filter(([l, v]) => v !== '' && ['text', 'long text', 'email', 'tel', 'url', 'number', 'search', 'date'].includes(byLabel.get(l).type)).map(([, v]) => v)
    if (!carries(main[0].body ?? '', main[0].url, written)) throw stop('different-content')
    const { method, url, body } = main[0]
    const done = await guard.release(tab, b.at, { form: await guard.readForm(tab), request: { method, url, body } })
    if (!done.sent) throw stop(done.why)
    sent = true
    return { sent: true, ...(await answerPage(tab, filled.text)) }
  } finally {
    if (!sent) await guard.close(tab)
    else await guard.close(tab).catch(() => {})
  }
}
const sameSpot = (a, b) => { const x = new URL(a), y = new URL(b); return x.origin + x.pathname === y.origin + y.pathname }

/** What the site said back. Failing to read it does not change that the form was sent. */
async function answerPage(tab, before) {
  try {
    await wait(1_500)
    for (let i = 0; i < ANSWER_MS / 500; i++) {
      const p = await read(tab)
      if (p.text.trim() !== '') return { address: p.address, title: p.title, text: p.text.slice(0, 5_000), fresh: newLines(before, p.text, [], 5_000) }
      await wait(500)
    }
  } catch { /* the page may have closed itself */ }
  return { text: '', note: 'sent, but the answer page could not be read' }
}

export async function readOnly({ address }) {
  const tab = await guard.openNew(address)
  try {
    const p = await steady(tab)
    return { address: p.address, title: p.title, text: p.text }
  } finally {
    await guard.close(tab)
  }
}
