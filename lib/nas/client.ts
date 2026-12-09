/**
 * Server-side client for the Trijya NAS connector (Python+pysmb service on
 * TRIJYA-3, fronted by the Cloudflare Tunnel at TRIJYA_NAS_BASE_URL and gated
 * by the same Cloudflare Access service token as the local LLM).
 *
 * NAS access is a per-org capability — only the org that owns the NAS (Trijya)
 * gets it. Enablement = TRIJYA_NAS_BASE_URL set AND current org === NAS_ORG_ID
 * (default 'trijya'). Everything here is server-only.
 */
import { getOrgId } from '@/lib/tenant-context'

const BASE = process.env.TRIJYA_NAS_BASE_URL?.trim().replace(/\/$/, '')
const NAS_ORG_ID = process.env.NAS_ORG_ID?.trim() || 'trijya'
const TIMEOUT_MS = Number(process.env.NAS_TIMEOUT_MS ?? 25_000)

/** The one org that owns the NAS. Background jobs (crons) have no request to
 * take an org from, so they run as this org explicitly. */
export function nasOrgId(): string {
  return NAS_ORG_ID
}

/** True when the NAS connector is configured AND the caller's org owns it. */
export function isNasEnabled(): boolean {
  return !!BASE && getOrgId() === NAS_ORG_ID
}

export function accessHeaders(): Record<string, string> {
  const id = process.env.CF_ACCESS_CLIENT_ID?.trim()
  const secret = process.env.CF_ACCESS_CLIENT_SECRET?.trim()
  return id && secret
    ? { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret }
    : {}
}

function assertEnabled() {
  if (!BASE) throw new Error('NAS is not configured')
  if (!isNasEnabled()) throw new Error('NAS is not available for this organization')
}

async function nasFetch(path: string, init: RequestInit = {}): Promise<Response> {
  assertEnabled()
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...accessHeaders(), ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
  })
  return res
}

export interface NasEntry {
  name: string
  isDir: boolean
  size: number
  mtime: number
}

export interface NasServer {
  label: string
}

// The server list is static config — cache it briefly so hot paths (the NAS
// fast-lane) don't spend a tunnel round-trip fetching it every time.
let serversCache: { at: number; servers: NasServer[] } | null = null

export async function nasServers(): Promise<NasServer[]> {
  if (serversCache && Date.now() - serversCache.at < 300_000) return serversCache.servers
  const r = await nasFetch('/servers')
  if (!r.ok) throw new Error(`NAS servers failed (${r.status})`)
  const j = (await r.json()) as { servers: NasServer[] }
  const servers = j.servers ?? []
  serversCache = { at: Date.now(), servers }
  return servers
}

export interface NasServerStatus extends NasServer {
  /** The connector could connect to this NAS over SMB and list its share. */
  reachable: boolean
  error?: string | null
}

// Whether each NAS actually answers right now. The connector being up says
// nothing about the NAS behind it (it can serve every request while SMB is
// down), so this asks the connector, which tries an SMB connect per server.
// Short cache: the connector caches its own checks for 30 s.
let statusCache: { at: number; servers: NasServerStatus[] } | null = null

export async function nasServerStatus(): Promise<NasServerStatus[]> {
  if (statusCache && Date.now() - statusCache.at < 20_000) return statusCache.servers
  const r = await nasFetch('/servers')
  if (!r.ok) throw new Error(`NAS servers failed (${r.status})`)
  const j = (await r.json()) as { servers: Array<NasServer & { reachable?: boolean; error?: string | null }> }
  // An older connector without the check reports no flag: treat as reachable,
  // which is what this code assumed before.
  const servers = (j.servers ?? []).map((s) => ({ label: s.label, reachable: s.reachable !== false, error: s.error ?? null }))
  statusCache = { at: Date.now(), servers }
  serversCache = { at: Date.now(), servers: servers.map(({ label }) => ({ label })) }
  return servers
}

export async function nasList(server: string, path = '/'): Promise<{ path: string; items: NasEntry[] }> {
  const r = await nasFetch(`/list?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}`)
  if (!r.ok) throw new Error(`NAS list failed (${r.status})`)
  return (await r.json()) as { path: string; items: NasEntry[] }
}

export interface NasSearchHit {
  name: string
  path: string
  isDir: boolean
  size: number
  /** unix seconds; powers "latest / newest" and date sorting */
  mtime?: number
}

export type NasSort = 'relevance' | 'latest' | 'oldest' | 'largest' | 'name'

export async function nasSearch(
  server: string,
  q: string,
  opts: { path?: string; limit?: number; sort?: NasSort; since?: number } = {},
): Promise<{ results: NasSearchHit[]; truncated: boolean }> {
  const params = new URLSearchParams({ server, q, path: opts.path ?? '/', limit: String(opts.limit ?? 40) })
  if (opts.sort && opts.sort !== 'relevance') params.set('sort', opts.sort)
  if (opts.since) params.set('since', String(opts.since))
  const r = await nasFetch(`/search?${params.toString()}`)
  if (!r.ok) throw new Error(`NAS search failed (${r.status})`)
  const j = (await r.json()) as { results: NasSearchHit[]; truncated: boolean }
  return { results: j.results ?? [], truncated: !!j.truncated }
}

export interface NasSemanticHit {
  name: string
  path: string
  score: number
}

/** Meaning-based search over the connector's embedding index (nomic-embed-text).
 * Returns [] gracefully if the semantic index isn't ready (503) so callers can
 * fall back to keyword search. */
export async function nasSemantic(server: string, q: string, k = 15): Promise<NasSemanticHit[]> {
  try {
    const r = await nasFetch(`/semantic?server=${encodeURIComponent(server)}&q=${encodeURIComponent(q)}&k=${k}`)
    if (!r.ok) return []
    const j = (await r.json()) as { results: NasSemanticHit[] }
    return j.results ?? []
  } catch {
    return []
  }
}

/** Proxy a file download from the NAS. Returns the upstream Response so the
 * route can stream it straight to the client without buffering in memory. */
export async function nasDownload(server: string, path: string): Promise<Response> {
  return nasFetch(
    `/download?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}`,
    // downloads can be large; give them their own longer budget
    { signal: AbortSignal.timeout(Number(process.env.NAS_DOWNLOAD_TIMEOUT_MS ?? 120_000)) },
  )
}

/** Token-gated download: fetch a file WITHOUT the org-session check, for the
 * public share-link route (a valid signed token is the authorization). Only
 * call after verifyShareToken() has passed. */
export async function nasDownloadByToken(server: string, path: string): Promise<Response> {
  if (!BASE) throw new Error('NAS is not configured')
  return fetch(
    `${BASE}/download?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}`,
    {
      headers: accessHeaders(),
      signal: AbortSignal.timeout(Number(process.env.NAS_DOWNLOAD_TIMEOUT_MS ?? 120_000)),
    },
  )
}

/** Fetch a file's raw bytes (for text extraction by Forgie tools). Capped. */
export async function nasFetchBytes(server: string, path: string, maxBytes = 8_000_000): Promise<Buffer> {
  const r = await nasDownload(server, path)
  if (!r.ok) throw new Error(`NAS download failed (${r.status})`)
  const buf = Buffer.from(await r.arrayBuffer())
  return buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf
}

/** Thrown by nasFetchBytesStrict when a file exceeds the size limit. */
export class FileTooLargeError extends Error {
  /** `exact` is false when we stopped reading part-way, so the true size is
   * unknown — only that it is over the limit. Saying "file is 1.0 MB" for a
   * 5 MB file would be wrong, and this text is stored as the FAILED reason. */
  constructor(readonly bytes: number, readonly limit: number, readonly exact = true) {
    const lim = `${(limit / 1_048_576).toFixed(0)} MB indexing limit`
    super(exact
      ? `file is ${(bytes / 1_048_576).toFixed(1)} MB, over the ${lim}`
      : `file is larger than the ${lim} (download stopped at ${(bytes / 1_048_576).toFixed(1)} MB)`)
    this.name = 'FileTooLargeError'
  }
}

/**
 * Download a whole file, REFUSING rather than truncating if it is over
 * `maxBytes`. For content indexing, where a partial file is worse than none.
 *
 * nasFetchBytes above silently cuts files at 8 MB. That is acceptable for a
 * short text preview, but fatal for indexing: a PDF keeps its cross-reference
 * table at the END, so a cut PDF is corrupt and cannot be parsed at all. It
 * also buffers the ENTIRE file before cutting, so its limit never protected
 * memory either — a 245 MB file was fully loaded first.
 *
 * Here the size is checked from Content-Length before the body is read, and
 * the body is streamed with a running count that aborts as soon as the limit
 * is crossed, so an oversized file is never held in memory.
 */
export async function nasFetchBytesStrict(server: string, path: string, maxBytes: number): Promise<Buffer> {
  const r = await nasDownload(server, path)
  if (!r.ok) throw new Error(`NAS download failed (${r.status})`)

  const declared = Number(r.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await r.body?.cancel().catch(() => {})
    throw new FileTooLargeError(declared, maxBytes)
  }
  if (!r.body) return Buffer.from(await r.arrayBuffer())

  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new FileTooLargeError(total, maxBytes, false)
    }
    parts.push(value)
  }
  return Buffer.concat(parts, total)
}

export interface NasExtractResult {
  ok: true
  text: string
  method: 'text' | 'ocr'
  truncated: boolean
  /** Set when unreadable pages were left out (OCR page budget, or no tesseract). */
  note?: string
}
export interface NasExtractFailure {
  ok: false
  reason: string
}

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms))
const EXTRACT_POLL_TIMEOUT_MS = Number(process.env.NAS_EXTRACT_POLL_TIMEOUT_MS ?? 180_000)
const EXTRACT_TRANSIENT = new Set([429, 502, 503, 504, 520, 521, 522, 523, 524])

type ExtractJob = { id: string; state: 'queued' | 'running' | 'done'; result?: unknown }

/** A job as the connector reports it, or null if the reply is not one. A
 * malformed reply must fail fast, not be polled until the deadline. */
function parseJob(raw: unknown): ExtractJob | null {
  const j = raw as { id?: unknown; state?: unknown; result?: unknown } | null
  if (!j || typeof j.id !== 'string' || !j.id) return null
  if (j.state !== 'queued' && j.state !== 'running' && j.state !== 'done') return null
  return { id: j.id, state: j.state, result: j.result }
}

function toResult(raw: unknown): NasExtractResult | NasExtractFailure {
  const r = raw as { ok?: unknown; text?: unknown; method?: unknown; truncated?: unknown; reason?: unknown } | null
  if (r && r.ok === true && typeof r.text === 'string') {
    // "mixed" = some pages OCR'd: worth the same "may contain recognition errors" warning.
    const note = (r as { note?: unknown }).note
    return { ok: true, text: r.text, method: r.method === 'ocr' || r.method === 'mixed' ? 'ocr' : 'text', truncated: r.truncated === true, ...(typeof note === 'string' && note && { note }) }
  }
  if (r && r.ok === false) return { ok: false, reason: String(r.reason ?? 'extraction failed') }
  return { ok: false, reason: 'connector returned an unexpected extraction result' }
}

/**
 * Ask the connector to extract a PDF's text itself (PyMuPDF, falling back to
 * OCR for scanned pages) and return text, not bytes. For files too large to
 * safely download and parse on Render (see MAX_INDEX_BYTES in
 * lib/rag/index-core.ts).
 *
 * Job-based, because the connector sits behind Cloudflare, which cuts any one
 * request off at ~100 s, and OCR of a large scan takes minutes. We start a job
 * (returns at once) and poll it with short requests until it finishes or
 * NAS_EXTRACT_TIMEOUT_MS passes. Giving up here does not waste the work: the
 * connector keeps the finished result for an hour and returns the same job
 * when the file is asked for again, so the retry queue picks it up later.
 *
 * Never throws: every outcome is a result, so callers record a reason.
 */
export async function nasExtractText(
  server: string,
  path: string,
  maxChars = 1_000_000,
): Promise<NasExtractResult | NasExtractFailure> {
  // An hour: a scan of a few hundred pages is OCR'd several ways per page
  // (connector.py, OCR_VARIANTS). Only background runs wait on this.
  const timeoutMs = Number(process.env.NAS_EXTRACT_TIMEOUT_MS ?? 60 * 60_000)
  const pollMs = Number(process.env.NAS_EXTRACT_POLL_MS ?? 5_000)
  const deadline = Date.now() + timeoutMs
  const qs = `server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}&max_chars=${Math.max(1, Math.floor(maxChars))}`

  // 1. Start (or join) the job. Short requests; a few retries on transient errors.
  let job: ExtractJob | null = null
  let lastError = ''
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1))
    let r: Response
    try {
      r = await nasFetch(`/extract/jobs?${qs}`, { method: 'POST' })
    } catch (e) {
      lastError = e instanceof Error ? e.message : 'network error'
      continue
    }
    if (r.ok) {
      job = parseJob(await r.json().catch(() => null))
      if (!job) return { ok: false, reason: 'connector returned an unexpected reply to an extraction request' }
      break
    }
    const detail = await r.text().catch(() => '')
    if (EXTRACT_TRANSIENT.has(r.status)) { lastError = `HTTP ${r.status}`; continue }
    if (r.status === 404 || r.status === 405) {
      return { ok: false, reason: `connector does not support extraction jobs (HTTP ${r.status}); update the connector on TRIJYA-3` }
    }
    return { ok: false, reason: `connector refused extraction (HTTP ${r.status})${detail ? ': ' + detail.slice(0, 200) : ''}` }
  }
  if (!job) return { ok: false, reason: `connector extraction unavailable after 3 attempts (last: ${lastError})` }

  // 2. Poll until done. A few transient poll errors in a row are tolerated.
  let consecutiveErrors = 0
  while (job.state !== 'done') {
    if (Date.now() + pollMs > deadline) {
      return { ok: false, reason: `extraction still running on the connector after ${Math.round(timeoutMs / 60_000)} min; a later retry will pick up the result` }
    }
    await sleep(pollMs)
    try {
      // Generous timeout: while a job runs the reply is tiny, but the final one
      // carries the whole extracted text (several MB for a 300-page OCR) up
      // through Cloudflare from TRIJYA-3. The default 25 s cut that download
      // off and the job was reported as failed.
      const r = await nasFetch(`/extract/jobs/${encodeURIComponent(job.id)}`, { signal: AbortSignal.timeout(EXTRACT_POLL_TIMEOUT_MS) })
      if (r.status === 404) return { ok: false, reason: 'extraction job was lost (the connector restarted); a later retry will start it again' }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      let raw: unknown
      try {
        raw = await r.json()
      } catch (e) {
        // The body was cut off or unreadable: a transfer problem, not a bad
        // job. Counted with the other poll errors and fetched again (the
        // connector keeps a finished result for an hour).
        throw new Error(`reply could not be read (${e instanceof Error ? e.message : 'error'})`)
      }
      const next = parseJob(raw)
      if (!next) return { ok: false, reason: 'connector returned an unexpected reply while extracting' }
      job = next
      consecutiveErrors = 0
    } catch (e) {
      if (++consecutiveErrors >= 5) {
        return { ok: false, reason: `lost contact with the connector while extracting (${e instanceof Error ? e.message : 'error'})` }
      }
    }
  }
  return toResult(job.result)
}

export interface NasLocateResult {
  /** 1-based page holding the passage, or null when it could not be found. */
  page: number | null
  pageCount?: number
  pageText?: string
  reason?: string
}

/**
 * The PDF page holding a passage: the connector looks for these exact
 * snippets of it in each page's text layer (POST /locate). Null when the
 * connector is unreachable or predates /locate (404), so the caller shows the
 * passage without its page. Up to 90 s: a big PDF is downloaded and read
 * once on the box, inside Cloudflare's ~100 s limit.
 */
export async function nasLocate(server: string, path: string, anchors: string[]): Promise<NasLocateResult | null> {
  try {
    const r = await nasFetch('/locate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ server, path, anchors }),
      signal: AbortSignal.timeout(Number(process.env.NAS_LOCATE_TIMEOUT_MS ?? 90_000)),
    })
    if (!r.ok) return null
    return (await r.json()) as NasLocateResult
  } catch {
    return null
  }
}

export async function nasUpload(server: string, path: string, file: Blob, filename: string): Promise<{ ok: boolean; path: string }> {
  const form = new FormData()
  form.append('file', file, filename)
  const r = await nasFetch(
    `/upload?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}`,
    { method: 'POST', body: form, signal: AbortSignal.timeout(Number(process.env.NAS_UPLOAD_TIMEOUT_MS ?? 120_000)) },
  )
  if (!r.ok) throw new Error(`NAS upload failed (${r.status})`)
  return (await r.json()) as { ok: boolean; path: string }
}

// ── Box-side ingestion bookkeeping (scripts/nas-connector/ops_routes.py) ─────

export interface NasTombstone {
  server: string
  path: string
  /** Unix seconds. */
  removedAt: number
  passages: number
}

/** Gap A13: files the TRIJYA-3 indexer removed from the index after a
 * complete walk proved them gone (since `since`, unix seconds). */
export async function nasTombstones(since: number, source: 'nas' | 'bylaws' = 'nas', limit = 5000): Promise<NasTombstone[]> {
  const qs = new URLSearchParams({ since: String(Math.max(0, Math.floor(since))), source, limit: String(limit) })
  const r = await nasFetch(`/indexer/tombstones?${qs}`)
  if (!r.ok) throw new Error(`NAS tombstones failed (${r.status})`)
  const j = (await r.json()) as { tombstones?: NasTombstone[] }
  return Array.isArray(j.tombstones) ? j.tombstones : []
}

/** A bylaws backfill run on the box (bylaws_job.py view()). */
export interface BoxJobView {
  runId: string
  status: 'requested' | 'running' | 'done' | 'failed' | 'interrupted'
  requestedAt: string | null
  startedAt: string | null
  lastProgressAt: string | null
  finishedAt: string | null
  results: unknown
  error: string | null
  started?: boolean
}

/** Gap F10: queue (or join) the bylaws backfill on the box. */
export async function nasStartBylawsJob(): Promise<BoxJobView> {
  const r = await nasFetch('/jobs/bylaws', { method: 'POST' })
  if (!r.ok) throw new Error(`NAS bylaws job start failed (${r.status})`)
  return (await r.json()) as BoxJobView
}

/** Gap F10: a box bylaws run (latest when runId is null); null if unknown. */
export async function nasBylawsJob(runId: string | null): Promise<BoxJobView | null> {
  const r = await nasFetch(`/jobs/bylaws${runId ? `?runId=${encodeURIComponent(runId)}` : ''}`)
  if (r.status === 404) return null
  if (!r.ok) throw new Error(`NAS bylaws job status failed (${r.status})`)
  return (await r.json()) as BoxJobView
}
