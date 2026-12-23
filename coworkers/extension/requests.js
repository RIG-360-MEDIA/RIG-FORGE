/** Reads what a page asks for and what a site answers. Plain reading: nothing here lets anything through or stops it. */
import { DEAD_END } from './rules.js'

/** The request's content as text. Attached files appear by name only: Chrome does not hand over their bytes. */
function bodyOf(request) {
  const entries = request.postDataEntries
  if (!entries) return request.postData ?? ''
  return entries.map((e) => (e.bytes ? new TextDecoder().decode(Uint8Array.from(atob(e.bytes), (c) => c.charCodeAt(0))) : '[file]')).join('')
}

/**
 * [name, value] for every field in order, repeats included. Null when any part cannot be read with certainty:
 * then only exactly the same content may go out.
 */
function fieldsOf(body) {
  const boundary = /^--([^\r\n]+)\r?\n/.exec(body)?.[1]
  if (boundary) {
    const parts = body.split(`--${boundary}`)
    if (parts[0] !== '' || !/^--\s*$/.test(parts.at(-1))) return null
    const out = parts.slice(1, -1).map((part) => /^\r?\nContent-Disposition: form-data; name="([^"\r\n]*)"([\s\S]*)$/i.exec(part)?.slice(1, 3))
    return out.every(Boolean) ? out : null
  }
  if (/^[^=&\s{}]+=[^&]*(&[^=&]+=[^&]*)*$/.test(body)) return [...new URLSearchParams(body)]
  return null
}

export function changedFields(before, after) {
  if (before === after) return []
  // A form with files gets a new random divider each time, which is not a change.
  const a = fieldsOf(before)
  const b = fieldsOf(after)
  if (!a || !b || a.length !== b.length) return ['(content)']
  return a.flatMap(([name, value], i) => (b[i][0] !== name ? ['(content)'] : b[i][1] !== value ? [name] : []))
}

/** The attempt as the page made it, even when Chrome already turned it to the dead end. */
export function attempt(p) {
  const { method, url, urlFragment = '' } = p.request
  const turned = url.startsWith(DEAD_END)
  return { method, url: turned ? urlFragment.slice(1) : url, turned, type: p.resourceType, body: bodyOf(p.request) }
}

export function preflightYes(headers) {
  const asked = (name) => Object.entries(headers).find(([n]) => n.toLowerCase() === name)?.[1] ?? ''
  return [
    ['access-control-allow-origin', asked('origin') || 'null'], ['access-control-allow-credentials', 'true'],
    ['access-control-allow-methods', asked('access-control-request-method')], ['access-control-allow-headers', asked('access-control-request-headers')],
  ].filter(([, value]) => value !== '').map(([name, value]) => ({ name, value }))
}

export function fileName(disposition, url) {
  const star = /filename\*\s*=\s*(?:utf-8|iso-8859-1)?''([^;]+)/i.exec(disposition)?.[1]
  const named = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposition)
  let name = named?.[1] ?? named?.[2]?.trim() ?? ''
  try { name = star ? decodeURIComponent(star) : new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(name, (c) => c.charCodeAt(0))) } catch { /* keep it as it is */ }
  if (!name) { try { name = decodeURIComponent(new URL(url).pathname.split('/').pop()) } catch { name = '' } }
  return (name || 'file').slice(0, 200)
}

// ---- what the site answered ----

/** In the words of `open-page.ts`, so a site that fails again and again is known by the same names everywhere. */
export function answered(error, before) {
  if (/ABORTED|^Aborted|BLOCKED_BY_CLIENT|^BlockedByClient/.test(error)) return before?.status ? before : null
  if (/NAME_NOT_RESOLVED|^NameNotResolved/.test(error)) return { why: 'no-such-site' }
  return { why: /TIMED_OUT|^TimedOut/.test(error) ? 'page-too-slow' : 'page-not-reached' }
}
/** What our own filter says when it lets nothing through. */
const FILTER_SAYS = { 'not-found': 'no-such-site', 'connection-failed': 'page-not-reached', 'not-connected': 'page-not-reached', 'too-much-data': 'own-browser-used-too-much', 'too-many-connections': 'own-browser-used-too-much' }
/** The filter can only write into an open line. In a locked one, or without a filter, such a word is the site's own. */
const ours = (url) => !/^https:/i.test(url ?? '')
/** The answer to a page load, as far as a coworker needs it: { status }, or { why } when no page came. */
export function answerIn(p, before, filtered) {
  const filter = filtered && ours(p.request?.url) && p.responseHeaders?.find((h) => h.name.toLowerCase() === 'x-forge-filter')?.value
  if (p.responseErrorReason !== undefined) return answered(p.responseErrorReason, before)
  return filter ? { why: FILTER_SAYS[filter] ?? 'page-not-allowed' } : { status: p.responseStatusCode }
}

/** Faults that can only come before anything has left. */
const NEVER_LEFT = /NAME_NOT_RESOLVED|CONNECTION_REFUSED|CONNECTION_TIMED_OUT|ADDRESS_|INTERNET_DISCONNECTED|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED|NETWORK_ACCESS_DENIED|BLOCKED_BY_(?:CLIENT|ADMINISTRATOR|CSP)|UNSAFE_PORT|CERT_|SSL_VERSION/
/**
 * What became of the one request the person agreed to: { arrived } the site answered it, { why } it never left, { lost }
 * nobody can say. Null: this news does not tell. Only then may a coworker say that something was sent.
 */
export function landed(method, p, filtered) {
  if (method === 'Network.responseReceived' || method === 'Network.responseReceivedExtraInfo') {
    const headers = Object.entries(p.response?.headers ?? p.headers ?? {})
    const filter = filtered && ours(p.response?.url ?? p.url) && headers.find(([k]) => k.toLowerCase() === 'x-forge-filter')?.[1]
    if (!filter) return { arrived: true }
    return filter === 'connection-failed' ? { lost: 'page-not-reached' } : { why: FILTER_SAYS[filter] ?? 'page-not-allowed' }
  }
  if (method !== 'Network.loadingFailed') return null
  const said = answered(p.errorText ?? '', null)?.why ?? 'page-not-reached'
  return NEVER_LEFT.test(p.errorText ?? '') ? { why: said } : { lost: said }
}
