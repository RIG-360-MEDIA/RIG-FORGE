/**
 * The link to Forge. This computer's private key is made here and cannot be read out, not even by this add-on.
 * Every command must be signed by Forge's worker with the key pinned when the computer was connected, be meant for
 * this computer, be new, and be in time. Each runs once; its number is written down before it starts.
 */
import { FORGE_HOSTS } from './config.js'

const REMEMBER = 500
const LONGEST_MS = 80_000
const enc = new TextEncoder()
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const raw = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const EC = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGN = { name: 'ECDSA', hash: 'SHA-256' }

function store(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('forge-link', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('keys')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', mode)
      const r = fn(tx.objectStore('keys'))
      tx.oncomplete = () => { open.result.close(); resolve(r.result) }
      tx.onerror = () => reject(tx.error)
    }
  })
}
const saved = async () => (await chrome.storage.local.get('link')).link ?? null

/** Only a real Forge address; plain http only for a local test copy. */
function addressOf(text) {
  const u = new URL(text.includes('://') ? text : `https://${text}`)
  const local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost')
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('this is not a safe address')
  if (FORGE_HOSTS.length > 0 && !FORGE_HOSTS.includes(u.hostname)) throw new Error('this is not your Forge address')
  return u.origin
}

async function post(origin, path, body, headers = {}) {
  const res = await fetch(`${origin}/api/coworkers/link/${path}`, { method: 'POST', body, credentials: 'omit', redirect: 'error', cache: 'no-store', headers: { 'content-type': 'application/json', ...headers } })
  if (res.status === 401) throw Object.assign(new Error('not connected'), { refused: true })
  if (!res.ok) throw new Error(`Forge answered ${res.status}`)
  return (await res.json()).data
}

export async function connect(address, code, name) {
  const origin = addressOf(address)
  const key = await crypto.subtle.generateKey(EC, false, ['sign', 'verify'])
  const publicKey = b64(await crypto.subtle.exportKey('spki', key.publicKey))
  const got = await post(origin, 'pair', JSON.stringify({ code, kind: 'chrome', name, publicKey }))
  // Checked now, so a wrong answer never replaces a working link.
  await crypto.subtle.importKey('spki', raw(got.commandKey), EC, false, ['verify'])
  await store('readwrite', (s) => s.put(key.privateKey, 'own'))
  await chrome.storage.local.set({ link: { origin, computerId: got.computerId, commandKey: got.commandKey, name }, done: [], counter: 0 })
}
export async function disconnect() {
  await chrome.storage.local.remove(['link', 'done', 'counter', 'owed'])
  await store('readwrite', (s) => s.delete('own'))
}
export const linked = async () => { const l = await saved(); return l ? { origin: l.origin, name: l.name } : null }

/** Sends what the person showed on this computer. */
export const sendShown = (shown) => ask('shown', shown)

/** What the person said while showing it, as text. It does not wait behind the long question that asks for work. */
export const hearWhy = (sound) => send('why', { sound }, 1_000)

/** The person's open jobs, to pick one from. */
export const jobs = async () => (await send('jobs', {}, 1_000)).jobs

let line = Promise.resolve()
let sentAt = 0
/** Numbers a request, signs it and sends it off, one after another. `gap`: long enough after the last, so they also arrive in order. */
function send(path, body, gap = 0) {
  const off = line.then(async () => {
    const early = sentAt + gap - Date.now()
    if (early > 0) await wait(early)
    const l = await saved()
    if (!l) throw Object.assign(new Error('not connected'), { refused: true })
    const { counter = 0 } = await chrome.storage.local.get('counter')
    const next = Math.max(counter + 1, Date.now())
    await chrome.storage.local.set({ counter: next })
    const text = JSON.stringify(body)
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('')
    const signature = b64(await crypto.subtle.sign(SIGN, await store('readonly', (s) => s.get('own')), enc.encode(`forge-link.v1\n${l.computerId}\n${next}\n${path}\n${hash}`)))
    sentAt = Date.now()
    return { answer: post(l.origin, path, text, { 'x-forge-computer': l.computerId, 'x-forge-counter': String(next), 'x-forge-signature': signature }) }
  })
  line = off.catch(() => {})
  return off.then((o) => o.answer)
}
let turn = Promise.resolve()
/** Requests go one at a time, so their numbers arrive in order. */
function ask(path, body) {
  const mine = turn.then(() => send(path, body))
  turn = mine.catch(() => {})
  return mine
}

/** The command, or null when it must not run. Exported for tests. */
export async function check(command, now) {
  const l = await saved()
  if (!l || typeof command?.body !== 'string' || typeof command.signature !== 'string') return null
  const key = await crypto.subtle.importKey('spki', raw(l.commandKey), EC, false, ['verify'])
  if (!(await crypto.subtle.verify(SIGN, key, raw(command.signature), enc.encode(command.body)))) return null
  const c = JSON.parse(command.body)
  if (c.v !== 1 || c.computerId !== l.computerId || !(c.expiresAt > now)) return null
  const { done = [] } = await chrome.storage.local.get('done')
  if (done.includes(c.id)) return null
  await chrome.storage.local.set({ done: [...done, c.id].slice(-REMEMBER) })
  return c
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let running = false

/** Keeps the one live link and runs commands one after another. `doers` maps a command's name to its function. */
export async function run(doers) {
  if (running) return
  running = true
  let pause = 1_000
  try {
    while (await saved()) {
      try {
        const { session } = await ask('hello', {})
        // An answer that could not be delivered belongs to a link that has ended: Forge already closed it.
        for (;;) {
          const { command, now } = await ask('next', { session })
          pause = 1_000
          if (!command) continue
          const c = await check(command, now)
          if (!c) continue
          const out = await perform(doers, c)
          await ask('result', { session, commandId: c.id, ...out })
        }
      } catch (e) {
        // Refused for good: the person removed this computer, or left. Forget everything.
        if (e.refused && !(await stillKnown())) { await disconnect(); break }
        await wait(pause)
        pause = Math.min(pause * 2, 60_000)
      }
    }
  } finally {
    running = false
  }
}

/** A second refusal of a plain hello means the key itself is no longer accepted, not just an older session. */
async function stillKnown() {
  try { await ask('hello', {}); return true } catch (e) { return !e.refused }
}

async function perform(doers, c) {
  const doer = Object.hasOwn(doers, c.what) ? doers[c.what] : null
  if (!doer) return { status: 'failed', result: { why: 'not-known-here' } }
  try {
    // Forge stops waiting a little later than this. A tab that never answers must not hold up every other job.
    const late = new Promise((_, no) => setTimeout(() => no(new Error('took-too-long')), LONGEST_MS))
    return { status: 'done', result: (await Promise.race([doer(c.args), late])) ?? null }
  } catch (e) {
    // A doer that knows nothing was sent says so. Anything else, after a command with an effect, is "not sure".
    return { status: e.notDone || !c.hasEffect ? 'failed' : 'unsure', result: { why: String(e.message).slice(0, 100) } }
  }
}
