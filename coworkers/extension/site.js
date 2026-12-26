/**
 * Working through a site, page by page, in one tab for each job. The same commands serve the person's own Chrome and the
 * coworker's own browser. Reading and going to the next page run freely. Whatever would change something on the site is
 * stopped at once by the guard, shown, and done afresh after the yes.
 */
import { dateOf, pickDate, sameDate } from './calendar.js'
import { ACCEPTS_COOKIES, closeCookieBox, hideCookieFrames } from './cookies.js'
import * as guard from './guard.js'
import { newLines, partOf } from './excerpt.js'
import { fitting, takes } from './fits.js'
import { pressKey } from './keys.js'
import { leave, takeOffered } from './open-tab.js'
import { seeOf, standsAt } from './picture.js'
import { naming, readSite, rowWords, readTable, restOf } from './page-code.js'

const MAX_TEXT = 200_000
const MAX_ITEMS = 1_500
const REST_MS = 200
const LONGEST_REST_MS = 10_000
/** How long a site may take to answer at all, on top of the time a page has to load. */
const SLOW_MS = 20_000
const IDLE_MS = 45 * 60_000
/** A page that waits for the person's yes is kept, but not for long: until then this site stands still in the person's own tabs. */
let heldMs = 30 * 60_000
export const holdFor = (ms) => { heldMs = ms }

const stop = (why) => Object.assign(new Error(why), { notDone: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const squash = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()

/** job -> { tab, page, items, text, stopped, files, used, held } */
const jobs = new Map()

/**
 * While another job of the same person holds unapproved text on this site, the site is shut for every tab. Said plainly,
 * because a half-loaded page would be read as if it were the real one.
 */
function alone(job, address) {
  let host = ''
  try { host = new URL(address).hostname } catch { return }
  for (const [other, s] of jobs) if (other !== job && guard.shutSites(s.tab).some((h) => host === h || host.endsWith(`.${h}`))) throw stop('site-busy-with-another-job')
}

async function of(job, page, onlyReads = false) {
  const s = jobs.get(job)
  if (!s || !guard.status(s.tab)) { jobs.delete(job); throw stop('no-page-open') }
  if (guard.status(s.tab).state === 'locked') { await drop(job); throw stop('page-was-closed') }
  s.used = Date.now()
  if (page !== undefined && page !== s.page) throw stop('look-again')
  if (page !== undefined && !onlyReads) alone(job, s.address)
  return s
}

async function drop(job) {
  const s = jobs.get(job)
  jobs.delete(job)
  if (s) await (s.lent ? leave : guard.close)(s.tab)
}

/** Until a new page answers, Chrome answers no question about the old one either: we would hang for as long as the site does. */
async function arrived(tab, most) {
  const slow = () => guard.answerOf(tab)?.why === 'page-too-slow'
  for (const end = Date.now() + most; slow() && Date.now() < end;) await wait(100)
  return !slow()
}

/** Waits until the page has come to rest: three looks in a row that agree. */
async function rest(tab) {
  if (!(await arrived(tab, SLOW_MS))) await guard.giveUp(tab)
  let last = '', same = 0
  for (const end = Date.now() + LONGEST_REST_MS; Date.now() < end && same < 3;) {
    let now = null
    try { now = (await Promise.all((await guard.framesOf(tab)).map((f, i, l) => guard.lookIn(tab, f, `(${restOf.toString()})(${i === 0 && l.length === 1})`).catch(() => '')))).join('§') } catch (e) { if (e.notDone || /cannot be used|guard lost/.test(e.message)) throw e }
    same = now !== null && now === last && !now.includes('|loading|') ? same + 1 : 0
    last = now
    await wait(REST_MS)
  }
}

const hostOf = (url) => { try { return new URL(url).host } catch { return '' } }
/** A short name nobody can guess, so an old number can never fit a new page. */
const pageName = () => `p${[...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(36)).join('').slice(0, 6)}`

/** Reads the whole page, frames too, and gives everything on it a new number. */
async function readAll(s) {
  const frames = (await guard.framesOf(s.tab)).filter((f, i) => i === 0 || /^https?:|^about:srcdoc/.test(f.url))
  const items = new Map(), parts = [], links = []
  const sum = { rows: 0, tables: 0, password: false, code: false, robot: false, hiddenText: false, tooMany: false, tooLong: false }
  let head = null
  s.tableFrames = []
  const hiddenFields = []
  for (const f of frames) {
    const r = await guard.lookIn(s.tab, f, `(${readSite.toString()})(${items.size + 1},${MAX_TEXT},${MAX_ITEMS - items.size},${naming.toString()})`).catch((e) => { if (f.parent) return null; throw e })
    if (!r) continue
    head ??= r
    if (f.parent && !r.text && r.items.length === 0) continue
    for (const i of r.items) items.set(i.n, { ...i, frame: { at: f.at, id: f.id } })
    if (f.parent) parts.push(`\n--- part of the page from ${hostOf(r.address) || 'this site'} ---\n`)
    parts.push(f.parent && sum.tables > 0 ? r.text.replace(/^Table (\d+) \(/gm, (_, n) => `Table ${Number(n) + sum.tables} (`) : r.text)
    for (let n = 1; n <= r.tables; n++) s.tableFrames.push({ frame: { at: f.at, id: f.id }, n })
    links.push(...r.links)
    hiddenFields.push(...r.hiddenFields)
    sum.rows += r.rows; sum.tables += r.tables
    for (const k of ['password', 'code', 'robot', 'hiddenText', 'tooMany', 'tooLong']) sum[k] ||= r[k]
  }
  if (parts.join('\n').length > MAX_TEXT) sum.tooLong = true
  sum.partSilent = guard.partSilent(s.tab)
  Object.assign(s, { items, text: parts.join('\n').slice(0, MAX_TEXT), address: head.address, title: head.title, sum, links: [...new Set(links)].slice(0, 400), hiddenFields })
}

/** What the coworker gets: the page as text with numbers, from one place on. */
function show(s, from = 0, most = 12_000) {
  return { page: s.page, address: s.address, title: s.title, ...partOf(s.text, from, most), size: s.text.length, links: s.links, ...s.sum }
}

/** Takes a cookie box out of the way. What "reject" tries to send is stopped by the guard, like everything else. */
async function noCookieBox(s) {
  if (guard.status(s.tab).state !== 'free') return {}
  const pressed = []
  let hidden = 0
  const frames = await guard.framesOf(s.tab).catch(() => [])
  for (const [i, f] of frames.entries()) {
    if (i > 0 && !/cookie|consent|gdpr|\bcmp\b|sp_message|privacy/i.test(f.url)) continue
    const r = await guard.lookIn(s.tab, f, `(${closeCookieBox.toString()})(${i === 0})`).catch(() => null)
    if (!r) continue
    pressed.push(...r.pressed); hidden += r.hidden
    if (i > 0) await guard.lookIn(s.tab, frames[0], `(${hideCookieFrames.toString()})()`).catch(() => 0)
  }
  if (pressed.length === 0 && hidden === 0) return {}
  await rest(s.tab)
  return { cookies: { pressed, hidden } }
}

async function look(s, most, extra = {}) {
  await rest(s.tab)
  const box = await noCookieBox(s)
  await readAll(s)
  s.page = pageName()
  s.stopped = null
  return { ...show(s, 0, most), ...news(s), ...box, ...faultOf(s), ...extra }
}

/**
 * The site had a fault, refused us or did not answer. `bare`: nothing on the page is of use. A robot check, a sign-in or a
 * page with real content is shown all the same.
 */
function faultOf(s) {
  const a = guard.answerOf(s.tab)
  if (!a) return {}
  // Chrome's own page about the fault is not the site's.
  if (a.why) return { fault: a.why, bare: true, ...(a.why === 'page-too-slow' ? {} : { text: '', next: null, end: undefined }) }
  if (a.status < 400) return {}
  const fault = a.status === 404 || a.status === 410 ? 'page-not-there' : [401, 403, 429].includes(a.status) ? 'page-refused-us' : a.status >= 500 ? `answered-${a.status}` : 'page-broken'
  return { fault, bare: s.text.length < 600 && !s.sum.robot && ![...s.items.values()].some((i) => i.kind === 'field') }
}

/** Files, messages and windows that came by. File bytes stay here until they are fetched part by part. */
function news(s) {
  const n = guard.takeNews(s.tab)
  s.lastBlocked = n.blocked
  const files = n.files.map((f) => {
    if (f.why) return { name: f.name, why: f.why }
    const key = pageName()
    s.files.set(key, f)
    for (const old of [...s.files.keys()].slice(0, Math.max(0, s.files.size - 5))) s.files.delete(old)
    return { name: f.name, size: f.size, key }
  })
  return { files, said: n.said, opened: n.opened }
}

// ---- commands ----

/** The person said "done" to a question. Each such word gives the page back once, never a later time. */
async function handedBack(s, done) {
  if (!done || !s || !guard.status(s.tab) || s.words?.has(done)) return
  s.words = (s.words ?? new Set()).add(done)
  await guard.toCoworker(s.tab)
}

export async function openSite({ job, address, most, done }) {
  alone(job, address)
  const old = jobs.get(job)
  await handedBack(old, done)
  // The person's own tab is never sent somewhere else.
  let s = old && !old.lent && guard.status(old.tab) && guard.status(old.tab).state !== 'locked' ? old : null
  if (old && !s) await drop(job)
  if (s) {
    await of(job)
    if (guard.status(s.tab).state === 'sealed') await guard.discard(s.tab, false)
    await guard.open(s.tab, address)
  } else {
    s = { tab: await guard.openNew(address, true), files: new Map(), used: Date.now(), held: 0 }
    jobs.set(job, s)
  }
  const out = await look(s, most)
  if (out.fault && out.bare && out.files.length === 0) throw stop(out.fault)
  return out
}

/** The tab the person offered, as it stands, with what they filled in. */
export async function hereOn({ job, picked, most, done }) {
  await handedBack(jobs.get(job), done)
  const tab = await takeOffered(picked, (address) => alone(job, address))
  await drop(job)
  const s = { tab, files: new Map(), used: Date.now(), held: 0, lent: true }
  jobs.set(job, s)
  return look(s, most)
}

export async function lookSite({ job, page, from = 0, most, done, until }) {
  await handedBack(jobs.get(job), done)
  if (until) return waitFor(await of(job), until, most)
  if (from > 0) return show(await of(job, page, true), from, most)
  return look(await of(job), most)
}

const LONGEST_WAIT_MS = 55_000
/** Until some words stand on the page: a report that is still being made, a list that is still loading. */
async function waitFor(s, words, most) {
  const want = squash(words).toLowerCase()
  let there = false
  for (const end = Date.now() + LONGEST_WAIT_MS; !there && Date.now() < end;) {
    await readAll(s).catch(() => {})
    there = squash(s.text).toLowerCase().includes(want)
    if (!there) await wait(1_000)
  }
  return look(s, most, { note: there ? undefined : 'These words did not come within a minute. This is the page now.' })
}

/** The numbered thing, when it is still what the coworker saw. */
function itemOf(s, n, name) {
  const i = s.items.get(n)
  if (!i) throw stop('no-such-number')
  if (name !== undefined && squash(name).replace(/…$/, '') !== squash(i.name).replace(/…$/, '')) throw stop('another-name')
  return i
}

/** A field by the name it was shown with, or by its number. */
function fieldOf(s, key) {
  const want = squash(key).replace(/\s*[:*]+$/, '')
  const all = [...s.items.values()].filter((i) => i.kind === 'field')
  const named = all.filter((i) => squash(i.name) === want), alike = all.filter((i) => squash(i.name).toLowerCase() === want.toLowerCase())
  const hits = named.length > 0 ? named : all.some((i) => String(i.n) === want) ? all.filter((i) => String(i.n) === want) : alike
  if (hits.length === 0) throw stop('no-such-field')
  if (hits.length > 1) throw stop('several-have-this-name')
  return hits[0]
}

/** Buttons can share a name. Then the place among them tells which one, also after the page was read again. */
const twins = (s, name, list) => [...s.items.values()].filter((i) => isList(i) === list && i.name === name)
/** A drawn switch is a field and a button in one: it may save the moment it is pressed. */
const isList = (item) => item.kind === 'field' && !item.drawnTick
const nthOf = (s, item) => twins(s, item.name, isList(item)).findIndex((i) => i.n === item.n)
const buttonAt = (s, name, nth, list = false) => twins(s, name, list)[nth]
/** How many have this name on the site itself. The reading numbers them: "Save", "Save (2)". */
const alike = (s, item) => { const plain = (x) => x.replace(/ \(\d+\)$/, ''); return [...s.items.values()].filter((i) => isList(i) === isList(item) && plain(i.name) === plain(item.name)) }

const sameSite = (a, b) => { const [x, y] = [hostOf(a).split(':')[0], hostOf(b).split(':')[0]]; return x !== '' && (x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`)) }
const changes = (t) => !['GET', 'HEAD', 'OPTIONS'].includes(t.method)

/**
 * Of everything the press tried to send: the one that counts. Counters and helpers of other companies are not it. When
 * two could be meant, none is: then only the person can do it.
 */
function mainTry(tries, address) {
  const own = tries.filter((t) => t.type === 'Document' || sameSite(t.url, address))
  const list = own.length > 0 ? own : tries.filter((t) => ['XHR', 'Fetch'].includes(t.type) && t.body)
  const pages = list.filter((t) => t.type === 'Document')
  const pick = pages.length > 0 ? pages : list
  const different = pick.filter((t, i) => pick.findIndex((o) => o.method === t.method && o.url === t.url && o.body === t.body) === i)
  return different.length === 1 ? { one: different[0] } : { one: null, many: different.length }
}

/** Stopped in a window the page opened for it: what is in it cannot be shown, so no yes can cover it. */
const inNewWindow = (t) => t.type === 'Window'

/** Same window, whatever the page would like: a new one would be outside the guard. */
const SAME_WINDOW = `(() => { const e = globalThis.forge.items.get(N); const l = e?.closest?.('a[target],area[target]'); if (l) l.removeAttribute('target'); const f = e?.form ?? e?.closest?.('form'); if (f) f.removeAttribute('target'); e?.removeAttribute?.('formtarget') })()`

async function pressIt(s, item, quickMs) {
  const sel = { n: item.n, frame: item.frame }
  await guard.lookIn(s.tab, item.frame, SAME_WINDOW.replace('N', String(item.n)))
  const same = await guard.lookIn(s.tab, item.frame, `(() => { const f = globalThis.forge, e = f.items.get(${item.n}); return !!e && e.isConnected && globalThis.forge.names.get(${item.n}) === ${JSON.stringify(item.name)} && !e.disabled && f.prints.get(${item.n}) === f.printOf(e) && ${alike(s, item).length < 2 || `f.rows.get(${item.n}) === f.rowOf(e)`} })()`)
  if (!same) throw stop('page-moved')
  return guard.press(s.tab, sel, 250, quickMs, item.type === 'choice')
}

/** After any press: where are we now, and was something stopped? */
async function after(s, item, tries, most) {
  const status = guard.status(s.tab)
  if (status.state === 'locked') { throw stop('page-not-allowed') }
  const before = { address: s.address, text: s.text }
  const nth = nthOf(s, item)
  await rest(s.tab)
  const n = guard.takeNews(s.tab)
  // A window the page wanted to open comes into this same tab.
  const next = n.opened.filter((u) => /^https?:/.test(u)).at(-1)
  if (next && status.state === 'free') await guard.open(s.tab, next).catch(() => { throw stop('page-not-allowed') })
  const box = await noCookieBox(s)
  if (box.cookies) n.said.push(...guard.takeNews(s.tab).said)
  await readAll(s)
  s.page = pageName()
  s.stopped = null
  const more = next ? news(s) : { files: [], said: [], opened: [] }
  const kept = keepFiles(s, n.files)
  const all = [...tries, ...n.blocked].filter((t, i, l) => l.indexOf(t) === i)
  const out = { ...show(s, 0, most), ...box, files: [...kept, ...more.files], said: [...n.said, ...more.said], opened: next ? [next] : [], moved: s.address !== before.address || s.text !== before.text, ...faultOf(s) }
  const wanted = status.state === 'sealed' ? all : all.filter(changes)
  if (wanted.some(inNewWindow)) return { ...out, stopped: { why: 'new-window' } }
  const refuses = [...s.items.values()].filter((i) => i.no).slice(0, 10).map((i) => `${i.name}: ${i.no}`)
  if (wanted.length === 0 || s.address !== before.address) return { ...out, quietly: wanted.length, ...(s.address === before.address && refuses.length > 0 ? { refuses } : {}) }
  const { one, many } = mainTry(wanted, s.address)
  if (!one) return many > 1 ? { ...out, stopped: { why: 'more-than-one', count: many } } : { ...out, quietly: wanted.length }
  // The numbers are new, so the button is looked up again by its name.
  const again = buttonAt(s, item.name, nth, isList(item))
  s.stopped = { name: item.name, nth, list: isList(item), request: { method: one.method, url: one.url, body: one.body } }
  return { ...out, stopped: { list: item.type === 'choice', button: item.name, n: again?.n ?? null, method: one.method, to: one.url.split(/[?#]/)[0], changes: changes(one) } }
}

function keepFiles(s, files) {
  return files.map((f) => { if (f.why) return { name: f.name, why: f.why }; const key = pageName(); s.files.set(key, f); return { name: f.name, size: f.size, key } })
}

export async function pressOn({ job, page, n, name, most }) {
  const s = await of(job, page)
  const item = itemOf(s, n, name)
  if (item.kind === 'field' && !item.opens && !item.drawnTick) throw stop('this-is-a-field')
  if (item.off) throw stop('is-off')
  if (ACCEPTS_COOKIES.test(item.name)) throw stop('cookies-not-accepted')
  guard.takeNews(s.tab)
  const inside = await blobOf(s, item)
  if (inside) return { ...show(s, 0, most), files: keepFiles(s, [inside]), said: [], opened: [], moved: false }
  return after(s, item, await pressIt(s, item, 1_000), most)
}

/** A file the page made itself and offers as a link: it never goes over the net, so it is read here. */
async function blobOf(s, item) {
  const got = await guard.lookIn(s.tab, item.frame, `(async () => { const e = globalThis.forge.items.get(${item.n}); const a = e?.closest?.('a[href]'); if (!a || !/^(blob|data):/.test(a.href)) return null;
    const b = await (await fetch(a.href)).blob(); if (b.size > ${20 * 1024 * 1024}) return { name: a.download || 'file', why: 'too-big' };
    const url = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b) }); return { name: a.download || 'file', size: b.size, data: String(url).split(',')[1] ?? '' } })()`).catch(() => null)
  if (!got || got.why) return got
  const bytes = Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0))
  return { name: got.name, size: bytes.length, parts: [bytes] }
}

/** Puts values in and reads them back. `openly`: the gate has allowed these words to go to this site. */
/**
 * Everything is looked at before anything is put in. A value that does not fit its field is left out and named with what the
 * field takes, and the others go in: `set` holds each value as it was put in, `left` what was not. All or nothing for words that
 * may go to the site, and when nothing at all would be filled in.
 */
async function fill(s, values, openly) {
  const list = Object.entries(values).map(([key, value]) => ({ key, f: fieldOf(s, key), value }))
  const left = [], set = new Map(), now = []
  for (const { key, f, value } of list) {
    if (f.secret) throw stop('person-fills-this')
    if (f.type === 'file') throw stop('use-attach')
    if (f.fixed && !f.calendar) throw stop('field-cannot-change')
    const no = (why, takes) => left.push({ why, name: f.name, takes })
    if (f.type === 'choice') {
      const o = f.options.find((x) => squash(x) === squash(value))
      if (o === undefined) no(`no-such-choice: ${near(f.options, value).join(' / ')}`, f.options.length > 0 ? `one of its choices, such as ${near(f.options, value).join(' / ')}` : 'one of its choices, and it has none yet')
      else now.push({ key, f, v: o })
    } else if (f.type === 'tick') { if (['yes', 'no'].includes(value)) now.push({ key, f, v: value }); else no('write-yes-or-no', 'yes or no') }
    else if (f.calendar) { if (dateOf(value)) now.push({ key, f, v: value }); else no('write-the-date-like: 15 March 2027', 'a date like 15 March 2027') }
    else {
      const v = fitting(f.type, value)
      if (v === null) no(`does-not-fit: ${f.name.slice(0, 40)} takes ${takes(f.type)}`, takes(f.type))
      else now.push({ key, f, v })
    }
  }
  if (left.length > 0 && (openly || now.length === 0)) throw stop(left[0].why)
  for (const { key, f, v } of now) {
    try {
      if (f.calendar) await byCalendar(s, f, v, openly)
      else if (f.type !== 'tick' || f.value !== v) await (openly ? guard.setOpenly : guard.setField)(s.tab, { n: f.n, frame: f.frame }, v)
      set.set(key, v)
    } catch (e) {
      // The page may be stricter than its kind of field, or its calendar lacks the day. What went in before stands, so it is told.
      if (openly || !(NO_FIT.test(e.message) || f.calendar && e.notDone)) throw e
      left.push({ why: NO_FIT.test(e.message) ? `does-not-fit: ${f.name.slice(0, 40)}` : e.message, name: f.name, says: NO_FIT.test(e.message) ? 'The page did not take this value' : e.message })
    }
  }
  if (set.size === 0 && left.length > 0) throw stop(left[0].why)
  return { set, left: left.map((x) => `${x.name}: not filled in. ${x.says ?? `It takes ${x.takes}`}`) }
}
const NO_FIT = /^this value does not fit this field/
/** The page is shut before the first press, unless these words may go to this site. */
async function byCalendar(s, f, value, openly) {
  const at = (n) => ({ n, frame: f.frame })
  if (!openly) await guard.shut(s.tab, value)
  await pickDate({ press: (n) => guard.press(s.tab, at(n), 250, 400), set: (n, v) => (openly ? guard.setOpenly : guard.setField)(s.tab, at(n), v), look: (code) => guard.lookIn(s.tab, f.frame, code) }, f.n, value)
}
const near = (options, value) => { const v = squash(value).toLowerCase(); const hit = options.filter((o) => o.toLowerCase().includes(v) || v.includes(o.toLowerCase())); return (hit.length > 0 ? hit : options).slice(0, 8) }

export async function typeInto({ job, page, values, most }) {
  const s = await of(job, page)
  const before = JSON.stringify([...s.items.values()].map((i) => [i.kind, i.name]))
  guard.takeNews(s.tab)
  const { set, left } = await fill(s, values, false)
  await rest(s.tab)
  const wanted = [...set].map(([key, v]) => { const f = fieldOf(s, key); return { n: f.n, name: f.name, v } })
  await readAll(s)
  s.stopped = null
  const plain = (x) => squash(x).replace(/\r\n?/g, '\n')
  const n = guard.takeNews(s.tab)
  const same = JSON.stringify([...s.items.values()].map((i) => [i.kind, i.name])) === before
  if (!same) s.page = pageName()
  // On a page that kept its form, the number is surer than the name.
  const fieldNow = (w) => (same ? s.items.get(w.n) : [...s.items.values()].find((i) => i.kind === 'field' && i.name === w.name))
  const valueOf = (w) => fieldNow(w)?.value
  const wrong = left.concat(wanted.filter((w) => plain(valueOf(w)) !== plain(w.v) && !(fieldNow(w)?.calendar && sameDate(valueOf(w), w.v))).map((w) => `${w.name} = "${valueOf(w) ?? 'gone'}"`))
  return { ...(same ? { page: s.page } : show(s, 0, most)), typed: wanted.map((w) => w.name), list: n.blocked.length > 0 ? wanted.map((w) => fieldNow(w)).filter((f) => f?.type === 'choice').map((f) => ({ n: f.n, name: f.name })).at(-1) : undefined, wrong, changed: !same, sendsWhileTyping: n.blocked.length > 0, said: n.said }
}

/** Where are these fields and buttons? For ready steps: each must be there exactly once, by its whole name. */
export async function whereOn({ job, page, names }) {
  const s = await of(job, page)
  const all = [...s.items.values()].filter((i) => !i.off)
  // The reading numbers things with one name: "View", "View (2)". Those count as the same name here.
  const plain = (x) => squash(x).replace(/ \(\d+\)$/, '')
  return { address: s.address, found: names.map(({ kind, name }) => {
    const alike = all.filter((i) => (i.kind === 'field') === (kind === 'field') && plain(i.name) === plain(name))
    const it = alike.find((i) => squash(i.name) === squash(name))
    return { n: it?.n ?? null, count: it ? alike.length : 0 }
  }) }
}

/** Words to look for on this site, and the press that starts it. Only a reading request can come of it. */
export async function searchOn({ job, page, values, n, name, most }) {
  const s = await of(job, page)
  if (guard.status(s.tab).state === 'sealed') throw stop('typed-text-waiting')
  const item = itemOf(s, n, name)
  guard.takeNews(s.tab)
  if (item.kind === 'field' && (item.secret || !/^(text|search)$/.test(item.type))) throw stop('this-is-a-field')
  await fill(s, values, true)
  // Many sites have no button for it: Enter in the field starts the search.
  if (item.kind !== 'field') return after(s, item, await pressIt(s, item, 1_000), most)
  await pressKey(s.tab, 'Enter', item)
  return after(s, item, [], most)
}

/** A picture for the coworker: for what is only drawn. */
export async function seeOn({ job, page, n }) {
  const s = await of(job, page, true)
  return { ...(await seeOf(s.tab, n === undefined ? null : itemOf(s, n))), title: s.title, address: s.address }
}
export async function nearOn({ job, page, spot, x, y }) {
  const s = await of(job, page, true)
  const { n, name, kind } = await standsAt(s.tab, s.items, spot, x, y)
  return { n, name, kind }
}
/** After the person's yes to this place. The guard still stops whatever would change something on the site. */
export async function pressAt({ job, page, spot, x, y, most }) {
  const s = await of(job, page)
  const { n, at } = await standsAt(s.tab, s.items, spot, x, y)
  if (n !== null) throw stop('it-has-a-number')
  guard.takeNews(s.tab)
  return after(s, { name: 'the marked place', kind: 'button' }, await guard.press(s.tab, at, 250, 1_000), most)
}

/** Esc, for a box that lies over the page. */
export async function escapeOn({ job, page, most }) {
  const s = await of(job, page)
  guard.takeNews(s.tab)
  await pressKey(s.tab, 'Escape')
  return after(s, { name: 'Esc', kind: 'button' }, [], most)
}

/** So long a list may take to load more. One limit for all looks together: a page that never stands still makes each of them long. */
const GROWS_MS = 12_000
/** Some lists have no "next": they load more when one scrolls down. */
async function scrolledOn(s, most) {
  const before = s.text
  await guard.lookIn(s.tab, (await guard.framesOf(s.tab))[0], `(() => { const boxes = [...document.querySelectorAll('*')].filter((e) => e.clientHeight > 150 && e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY)); for (const b of [document.scrollingElement, ...boxes]) if (b) b.scrollTop = b.scrollHeight })()`)
  for (let i = 0, end = Date.now() + GROWS_MS; i < 8 && Date.now() < end; i++) {
    await wait(500)
    await rest(s.tab)
    await readAll(s)
    if (s.text.length > before.length + 20) break
  }
  s.page = pageName()
  s.stopped = null
  if (s.text.length <= before.length + 20) return { last: true, page: s.page }
  // From where it differs, a line earlier: what was read before is not told again.
  let i = 0
  while (i < before.length && before[i] === s.text[i]) i++
  return { ...show(s, Math.max(0, s.text.lastIndexOf('\n', i)), most), ...news(s), moved: true, note: 'More of the list was loaded. This is the new part.' }
}

/** Short entries without a letter could carry a secret out, digit by digit. A year is a year. */
const TELLS = (v) => /\p{L}{2}/u.test(v) || /^(19|20)\d\d(\s?[-–/]\s?(\d\d|(19|20)\d\d))?$/.test(v)

/**
 * Chooses one of the site's own entries while the page is open, so the site can fill the list that hangs on it: State,
 * then District. Only as long as nothing else was typed, for then the page could read that too. By reading alone; a site
 * that wants the choice sent to it needs a yes.
 */
export async function chooseOn({ job, page, field, value, most }) {
  const s = await of(job, page)
  if (guard.status(s.tab).state === 'sealed') throw stop('typed-text-waiting')
  const item = fieldOf(s, field)
  if (item.type !== 'choice') throw stop('not-a-list')
  if (!TELLS(squash(value))) throw stop('entry-needs-a-yes')
  guard.takeNews(s.tab)
  await fill(s, { [String(item.n)]: value }, true)
  return after(s, item, [], most)
}

/** Everything the person is shown before a yes: read from the page now, not from what the coworker says about it. */
async function cardOf(s, item) {
  const fields = [...s.items.values()].filter((i) => i.kind === 'field')
  // Two fields with one name are both shown: the person must see every value that goes out.
  const shown = {}
  for (const f of fields.filter((x) => x.type !== 'file' && !(x.type === 'tick' && x.value === 'no') && x.value !== '')) {
    let name = f.name
    for (let i = 2; Object.hasOwn(shown, name); i++) name = `${f.name} (${i})`
    shown[name] = f.value
  }
  // What was chosen in a list the site draws itself stands in no field.
  for (const { drawn } of [...s.items.values()].filter((i) => i.drawn?.value)) {
    let name = drawn.of
    for (let i = 2; Object.hasOwn(shown, name); i++) name = `${drawn.of} (${i})`
    shown[name] = drawn.value
  }
  const files = []
  for (const f of fields.filter((x) => x.type === 'file' && x.value !== '')) {
    files.push(...(await guard.lookIn(s.tab, f.frame, `[...globalThis.forge.items.get(${f.n}).files].map((x) => ({ field: ${JSON.stringify(f.name)}, name: x.name, bytes: x.size, mark: String(x.lastModified) }))`)))
  }
  const r = s.stopped.request
  const twins = alike(s, item)
  // Which of them: the person reads the words beside it, and the yes is for this row only.
  const row = twins.length > 1 ? await guard.lookIn(s.tab, item.frame, `(${rowWords.toString()})(${item.n},${JSON.stringify(twins.filter((i) => i.frame.id === item.frame.id).map((i) => i.n))})`) : ''
  return { site: hostOf(s.address), address: s.address.split('#')[0], account: accountOf(s.text), button: item.name, nth: nthOf(s, item), of: twins.length, ...(row ? { row } : {}), list: isList(item), method: r.method, to: r.url.split('#')[0], values: shown, files, hidden: await printOf(JSON.stringify([s.hiddenFields, r.body.length > 0])) }
}

async function printOf(text) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Who the site says is signed in. */
export function accountOf(text) {
  const m = /(?:signed in as|logged in as|you are|welcome(?: back)?|hello|hi|account|user(?: ?name| ?id)?|नमस्ते|स्वागत है|लॉग इन)\s*[:,-]?\s*(?:\[\d+(?: button)?\] )?([^\n|[\]]{2,60})/i.exec(text.slice(0, 6_000))
  const name = m?.[1]?.trim().replace(/[.!,]+$/, '')
  return name && !/^(to|our|not|here|guest|a |the |is|must|can|will|and|or|for|on|in|at)\b/i.test(name) ? name.slice(0, 60) : null
}

/** Before the question: presses once, while everything is shut, to see what would be sent. */
export async function readyOn({ job, page, n, name }) {
  const s = await of(job, page)
  const item = itemOf(s, n, name), list = isList(item)
  if (list && (item.type !== 'choice' || item.value === '')) throw stop('this-is-a-field')
  if (item.off || item.fixed) throw stop('is-off')
  const nth = nthOf(s, item)
  if (s.stopped?.name !== item.name || s.stopped.nth !== nth || s.stopped.list !== list) {
    guard.takeNews(s.tab)
    const at = s.address
    const tries = await pressIt(s, item, 1_500)
    await rest(s.tab)
    const all = [...tries, ...guard.takeNews(s.tab).blocked]
    await readAll(s)
    if (s.address !== at) { s.page = pageName(); throw stop('it-only-went-on') }
    if (all.some(inNewWindow)) throw stop('new-window-only')
    const { one, many } = mainTry(guard.status(s.tab).state === 'sealed' ? all : all.filter(changes), s.address)
    if (!one) throw stop(many > 1 ? 'more-than-one-request' : 'nothing-would-be-sent')
    s.stopped = { name: item.name, nth, list, request: { method: one.method, url: one.url, body: one.body } }
  }
  if (s.sum.robot) throw stop('robot-check')
  if ([...s.items.values()].some((i) => i.secret && i.value !== '')) throw stop('person-sends-this')
  const now = buttonAt(s, item.name, nth, list)
  if (!now) throw stop('page-moved')
  s.held = Date.now()
  return cardOf(s, now)
}

/** The page as it is now, against the card the person said yes to. */
export async function sameOn({ job, card }) {
  const s = await of(job)
  await rest(s.tab)
  const page = s.page, stopped = s.stopped
  await readAll(s)
  s.page = page
  s.stopped = stopped
  const item = buttonAt(s, card.button, card.nth, card.list)
  if (!item || !stopped || stopped.name !== card.button || stopped.nth !== card.nth || stopped.list !== card.list) return { same: false }
  return { same: JSON.stringify(sorted(await cardOf(s, item))) === JSON.stringify(sorted(card)) }
}
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v)

/** After the yes: read again, compare, press afresh. Exactly the one approved request passes. */
export async function sendOn({ job, card, most }) {
  if (!(await sameOn({ job, card })).same) throw stop('changed-since-yes')
  const s = await of(job)
  alone(job, s.address)
  const item = buttonAt(s, card.button, card.nth, card.list)
  await guard.lookIn(s.tab, item.frame, SAME_WINDOW.replace('N', String(item.n)))
  const { request } = s.stopped
  if (request.method !== card.method || request.url.split('#')[0] !== card.to) throw stop('changed-since-yes')
  s.stopped = null
  const before = s.text
  const done = await guard.release(s.tab, { n: item.n, frame: item.frame }, { form: null, request }, [], card.list).finally(() => { s.held = 0 })
  if (!done.sent) throw stop(done.why)
  try {
    await wait(600)
    // What was sent is never cut off, however long the site takes over it.
    if (!(await arrived(s.tab, done.late ? 0 : 12_000))) throw stop('page-too-slow')
    const out = await look(s, most, done.late ? { note: 'It was sent, but the site has not said yet whether it took it.' } : {})
    return { sent: true, ...out, ...(out.fault ? {} : { fresh: newLines(before, s.text, [hostOf(s.address), hostOf(card.to)], 12_000) }) }
  } catch {
    return { sent: true, page: null, address: card.address, title: '', text: '', next: null, size: 0, links: [], files: [], said: [], opened: [], note: 'sent, but the page after it could not be read' }
  }
}

const NEXT = /^(?:next(?: page)?|older|more results|show more|load more|अगला(?: पृष्ठ| पेज)?|अगले|आगे|>|›|»|→|>>)$/i
export async function nextOn({ job, page, most }) {
  const s = await of(job, page)
  const all = [...s.items.values()].filter((i) => i.kind !== 'field')
  let hit = null
  for (const f of new Set(all.map((i) => i.frame))) {
    const n = await guard.lookIn(s.tab, f, `(() => { for (const [n, e] of globalThis.forge.items) if (e.isConnected && (e.rel === 'next' || /(^|\\s)next(\\s|$)/i.test(e.getAttribute('aria-label') ?? '') || /(^|[-_\\s])next([-_\\s]|$)/i.test(e.className?.baseVal ?? e.className ?? '') && /^(A|BUTTON)$/.test(e.tagName))) return n; return null })()`).catch(() => null)
    if (n !== null) { hit = s.items.get(n); break }
  }
  hit ??= all.find((i) => NEXT.test(squash(i.name).replace(/\s*\(\d+\)$/, '').replace(/^[^\p{L}\d>›»→]+|[^\p{L}\d>›»→]+$/gu, '')))
  if (!hit) return scrolledOn(s, most)
  if (hit.off) return { last: true, page: s.page }
  guard.takeNews(s.tab)
  const before = s.text
  const out = await after(s, hit, await pressIt(s, hit, 600), most)
  return s.text === before && !out.stopped ? { last: true, page: s.page } : out
}

export async function backOn({ job, most }) {
  const s = await of(job)
  alone(job, s.address)
  const typed = guard.status(s.tab).state === 'sealed'
  if (!(await guard.back(s.tab))) throw stop('no-page-before')
  return look(s, most, typed ? { note: 'What was typed and not sent is gone.' } : {})
}

export async function tableOn({ job, page, table, from = 0, most = 100 }) {
  const s = await of(job, page, true)
  const at = s.tableFrames[table - 1]
  const got = at && (await guard.lookIn(s.tab, at.frame, `(${readTable.toString()})(${at.n},${Number(from)},${Number(most)})`))
  if (!got) throw stop('no-such-table')
  return got
}

/** One part of a file for the page. The last part puts it in its field. Nothing leaves: the page is shut first. */
const coming = new Map()
export async function attachPart({ job, page, field, name, type, part, parts, data, mark }) {
  const s = await of(job, page)
  const f = fieldOf(s, field)
  if (f.type !== 'file') throw stop('not-a-file-field')
  if (f.fixed) throw stop('field-cannot-change')
  const key = `${job}:${mark}`
  if (part === 0) coming.set(key, [])
  const have = coming.get(key)
  if (!have || have.length !== part) { coming.delete(key); throw stop('file-parts-lost') }
  have.push(data)
  if (part + 1 < parts) return { kept: part }
  coming.delete(key)
  await guard.fileInto(s.tab, { n: f.n, frame: f.frame }, { name, type, mark, parts: have })
  await rest(s.tab)
  await readAll(s)
  s.stopped = null
  const now = [...s.items.values()].find((i) => i.kind === 'field' && i.type === 'file' && i.value.includes(name))
  if (!now) throw stop('page-did-not-take-the-file')
  s.page = pageName()
  return { page: s.page, attached: name, field: now.name }
}

/** A file the site gave, in parts. */
export async function filePart({ job, key, part, size }) {
  const s = await of(job)
  const f = s.files.get(key)
  if (!f) throw stop('file-gone')
  if (!f.whole) { f.whole = new Uint8Array(f.size); let at = 0; for (const p of f.parts) { f.whole.set(p, at); at += p.length } f.parts = [] }
  const bytes = f.whole.subarray(part * size, (part + 1) * size)
  let text = ''
  for (let i = 0; i < bytes.length; i += 32_768) text += String.fromCharCode(...bytes.subarray(i, i + 32_768))
  return { data: btoa(text), last: (part + 1) * size >= f.size, bytes: f.size }
}

/** Leaves a page that no longer answers. Nothing is asked of it, not even to throw text away: it is closed from outside. */
export async function forget(job) {
  const s = jobs.get(job)
  jobs.delete(job)
  if (s) await (s.lent ? leave(s.tab) : chrome.tabs.remove(s.tab)).catch(() => {})
}

export async function closeSite({ job }) {
  await drop(job)
  return { closed: true }
}

/** Which tab belongs to a job, and whose hands are on it. For the browser program and the person's own window. */
export async function handsOf({ job }) {
  const s = jobs.get(job)
  const st = s && guard.status(s.tab)
  return st ? { tab: s.tab, state: st.state, byHand: st.byHand, address: s.address, title: s.title } : { tab: null }
}
export async function takeWheel({ job, keep }) {
  const s = jobs.get(job)
  if (!s || !guard.status(s.tab)) throw stop('no-page-open')
  s.used = Date.now()
  // Nothing the coworker knew of the page counts any more.
  s.page = pageName()
  s.stopped = null
  await guard.toPerson(s.tab, keep)
  return handsOf({ job })
}
export async function giveWheel({ job }) {
  const s = jobs.get(job)
  if (!s || !guard.status(s.tab)) throw stop('no-page-open')
  await guard.toCoworker(s.tab)
  return handsOf({ job })
}

/** Tabs nobody works in any more are closed. */
export async function tidySites(now = Date.now()) {
  for (const [job, s] of jobs) {
    const st = guard.status(s.tab)
    if (!st) jobs.delete(job)
    else if (st.state !== 'hands' && !st.byHand && (s.held > 0 ? now - s.held > heldMs : now - s.used > IDLE_MS)) await drop(job)
  }
}
chrome.alarms.onAlarm.addListener(({ name }) => { if (name === 'forge-sites') void tidySites() })
void chrome.alarms.create('forge-sites', { periodInMinutes: 5 })
