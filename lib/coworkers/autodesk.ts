/**
 * The door to Autodesk Construction Cloud: projects, folders, files, versions, issues, and one comment. Every call goes to
 * Autodesk's one host with the person's own key; a file comes from the signed address the service gives, without the key.
 * A clear no is a NotDoneError. A comment whose answer got lost is any other error, and is then looked up.
 */
import { createHash } from 'node:crypto'

import { z } from 'zod'

import type { AutodeskKeys, AutodeskOwner, HeldKey } from './autodesk-keys'
import { AUTODESK } from './autodesk-sign-in'
import { MAX_FILE } from './file-kinds'
import { OutboundError, type OutboundResponse } from './outbound'
import type { PluginFetcher } from './plugin-client'
import { NotDoneError } from './tools'

/** Both lists give at most this many at once. */
const PAGE = { data: 200, issues: 100 } as const
/** So many pages are read for one question. After that the list says that there is more. */
const MOST_PAGES = 5
const MOST_HUBS = 10
/** Longer than this nobody waits for a turn at Autodesk; the coworker hears that it is busy. */
const LONGEST_WAIT_S = 20
const LIMITS = { httpsOnly: true, maxRedirects: 0 } as const
/** The only hosts a file may come from: https://help.autodesk.com/cloudhelp/ENU/Docs-About-ACC/files/system-requirements/Domain_Requirements.html */
const FILE_HOST = /^(?:[a-z0-9][a-z0-9-]*\.)+s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/
export const fileAddress = (raw: string): boolean => { const u = URL.canParse(raw) ? new URL(raw) : null; return u !== null && u.protocol === 'https:' && u.port === '' && u.username === '' && u.password === '' && FILE_HOST.test(u.hostname) }

const text = z.string().nullish().transform((v) => v ?? null)
const link = z.object({ next: z.object({ href: z.string() }).nullish() }).nullish()
const ref = z.object({ data: z.object({ id: z.string() }).nullish() }).nullish()
const hubShape = z.object({ id: z.string(), attributes: z.object({ name: text, region: text }) })
const projectShape = z.object({ id: z.string(), attributes: z.object({ name: text, extension: z.object({ data: z.object({ projectType: text }).nullish() }).nullish() }) })
const versionShape = z.object({
  id: z.string(), attributes: z.object({ name: text, displayName: text, versionNumber: z.number().nullish(), storageSize: z.number().nullish(), fileType: text, createTime: text, createUserName: text, lastModifiedTime: text, lastModifiedUserName: text }),
  relationships: z.object({ storage: ref }).nullish(),
})
const entryShape = z.object({ type: z.string(), id: z.string(), attributes: z.object({ name: text, displayName: text, hidden: z.boolean().nullish(), objectCount: z.number().nullish(), lastModifiedTime: text }), relationships: z.object({ tip: ref }).nullish() })
const issueShape = z.object({ id: z.string(), displayId: z.number().nullish(), title: text, description: text, status: text, dueDate: text, locationDetails: text, commentCount: z.number().nullish(), createdAt: text, updatedAt: text, closedAt: text, deleted: z.boolean().nullish(), permittedActions: z.array(z.string()).nullish() })
const commentShape = z.object({ id: z.string(), body: text, createdAt: text, createdBy: text })
const signedShape = z.object({ status: text, url: text, size: z.number().nullish(), sha1: text })

export type AutodeskVersion = z.infer<typeof versionShape>
export type AutodeskIssue = z.infer<typeof issueShape>
export type AutodeskComment = z.infer<typeof commentShape>
export interface AutodeskProject { id: string; name: string; hub: string; hubName: string; kind: 'ACC' | 'BIM 360' | 'other' }
export interface AutodeskEntry { id: string; name: string; isFolder: boolean; holds: number | null; changed: string | null; version: AutodeskVersion | null }
export interface Cut<T> { items: T[]; more: boolean }

interface Ask { method?: 'GET' | 'POST'; path: string; query?: Record<string, string>; region?: string | null; body?: string; signal?: AbortSignal }
export interface AutodeskDeps { keys: AutodeskKeys; fetcher: PluginFetcher; sleep?: (ms: number) => Promise<void> }

const E = encodeURIComponent
/** The issues part of Autodesk wants the number without the "b." the files part puts before it. */
export const plainProject = (id: string): string => id.replace(/^b\./, '')

export class Autodesk {
  /** Which part of the world a hub lies in, as Autodesk last said. Without it Autodesk finds the way itself. */
  private readonly regions = new Map<string, string>()
  constructor(private readonly d: AutodeskDeps) {}
  private sleep(ms: number): Promise<void> { return (this.d.sleep ?? ((n) => new Promise((r) => setTimeout(r, n))))(ms) }

  // One call.

  private send(a: Ask, held: HeldKey): Promise<OutboundResponse> {
    const u = new URL(`${AUTODESK}${a.path}`)
    for (const [k, v] of Object.entries(a.query ?? {})) u.searchParams.set(k, v)
    // An id can never lead to another place than Autodesk's own.
    if (u.origin !== AUTODESK) throw new NotDoneError('not-found')
    return this.d.fetcher(u.href, {
      ...LIMITS, method: a.method ?? 'GET', timeoutMs: 30_000, maxBytes: 8 * 1024 * 1024, signal: a.signal, body: a.body,
      headers: { accept: 'application/json', authorization: `Bearer ${held.key}`, ...(a.body === undefined ? {} : { 'content-type': 'application/json' }), ...(a.region ? { 'x-ads-region': a.region } : {}) },
    })
  }

  /** What may be tried again without doing anything twice: a key that was turned away, and "too many, wait". A lost answer only when it reads. */
  private async call(w: AutodeskOwner, a: Ask): Promise<unknown> {
    const reads = (a.method ?? 'GET') === 'GET'
    let held = await this.d.keys.keyFor(w)
    for (let [renewed, waited, lost] = [false, 0, false]; ;) {
      let res: OutboundResponse
      try { res = await this.send(a, held) } catch (e) {
        if (!reads || e instanceof NotDoneError) throw e
        if (a.signal?.aborted || lost) throw new NotDoneError(e instanceof OutboundError && e.why === 'too-large' ? 'autodesk-too-much' : 'autodesk-not-answering')
        lost = true
        continue
      }
      if (res.status === 401 && !renewed) { renewed = true; held = await this.d.keys.keyFor(w, held); continue }
      if (res.status === 429) {
        const s = Number(res.headers['retry-after'] ?? 5)
        if (!Number.isFinite(s) || s < 0 || waited + s > LONGEST_WAIT_S || a.signal?.aborted) throw new NotDoneError('autodesk-busy')
        waited += Math.max(1, s)
        await this.sleep(Math.max(1, s) * 1000)
        continue
      }
      if (res.status >= 500) {
        if (!reads) throw new Error('the answer to a comment was lost')
        if (lost) throw new NotDoneError('autodesk-not-answering')
        lost = true
        await this.sleep(1000)
        continue
      }
      return answered(res, reads)
    }
  }

  /** Pages of the files part. The next page is asked for by its number: an address out of an answer is never followed. */
  private async pages<T, I = never>(w: AutodeskOwner, a: Ask, one: z.ZodType<T>, also?: z.ZodType<I>): Promise<Cut<T> & { also: I[] }> {
    const [items, more]: [T[], I[]] = [[], []]
    for (let page = 0; page < MOST_PAGES; page++) {
      const r = as(z.object({ data: z.array(z.unknown()), included: z.array(z.unknown()).nullish(), links: link }), await this.call(w, { ...a, query: { ...a.query, 'page[number]': String(page), 'page[limit]': String(PAGE.data) } }))
      items.push(...good(one, r.data))
      if (also) more.push(...good(also, r.included ?? []))
      if (!r.links?.next?.href) return { items, more: false, also: more }
    }
    return { items, more: true, also: more }
  }

  // Projects and files. Pages: https://aps.autodesk.com/en/docs/data/v2/reference/http/

  async projects(w: AutodeskOwner, signal?: AbortSignal): Promise<Cut<AutodeskProject>> {
    const hubs = good(hubShape, as(z.object({ data: z.array(z.unknown()) }), await this.call(w, { path: '/project/v1/hubs', signal })).data)
    const all: AutodeskProject[] = []
    let more = hubs.length > MOST_HUBS
    for (const h of hubs.slice(0, MOST_HUBS)) {
      if (this.regions.size > 5000) this.regions.clear()
      if (h.attributes.region) this.regions.set(h.id, h.attributes.region)
      const r = await this.pages(w, { path: `/project/v1/hubs/${E(h.id)}/projects`, signal }, projectShape)
      more ||= r.more
      all.push(...r.items.map((p) => projectOf(p, h.id, h.attributes.name ?? '')))
    }
    return { items: all, more }
  }
  /** One project as it is now with the company it belongs to, or null. https://aps.autodesk.com/en/docs/data/v2/reference/http/hubs-hub_id-GET/ */
  async project(w: AutodeskOwner, p: { hub: string; id: string }, signal?: AbortSignal): Promise<AutodeskProject | null> {
    const r = await this.pages(w, { path: `/project/v1/hubs/${E(p.hub)}/projects`, query: { 'filter[id]': p.id }, signal }, projectShape)
    const found = r.items.find((x) => x.id === p.id)
    if (!found) return null
    const hub = as(z.object({ data: hubShape }), await this.call(w, { path: `/project/v1/hubs/${E(p.hub)}`, signal })).data
    return hub.id === p.hub ? projectOf(found, p.hub, hub.attributes.name ?? '') : null
  }

  async topFolders(w: AutodeskOwner, p: { hub: string; id: string }, signal?: AbortSignal): Promise<Cut<AutodeskEntry>> {
    const r = as(z.object({ data: z.array(z.unknown()) }), await this.call(w, { path: `/project/v1/hubs/${E(p.hub)}/projects/${E(p.id)}/topFolders`, query: { excludeDeleted: 'true' }, signal }))
    return { items: good(entryShape, r.data).filter((x) => x.attributes.hidden !== true).map((x) => entryOf(x, [])), more: false }
  }
  async folder(w: AutodeskOwner, project: string, folder: string, signal?: AbortSignal): Promise<Cut<AutodeskEntry>> {
    const r = await this.pages(w, { path: `/data/v1/projects/${E(project)}/folders/${E(folder)}/contents`, signal }, entryShape, versionShape)
    return { items: r.items.filter((x) => x.attributes.hidden !== true).map((x) => entryOf(x, r.also)), more: r.more }
  }
  /** The newest first. Autodesk does not say in which order they come, so they are put in order here. */
  async versions(w: AutodeskOwner, project: string, item: string, signal?: AbortSignal): Promise<Cut<AutodeskVersion>> {
    const r = await this.pages(w, { path: `/data/v1/projects/${E(project)}/items/${E(item)}/versions`, signal }, versionShape)
    return { items: [...r.items].sort((a, b) => (b.attributes.versionNumber ?? 0) - (a.attributes.versionNumber ?? 0)), more: r.more }
  }

  /** The bytes of one version. The address is good for a few minutes and has no key in it; when it has run out, a new one is asked for once. */
  async download(w: AutodeskOwner, v: AutodeskVersion, signal?: AbortSignal): Promise<Buffer> {
    const at = /^urn:adsk\.objects:os\.object:([a-z0-9_.-]{3,128})\/(.+)$/.exec(v.relationships?.storage?.data?.id ?? '')
    if (!at) throw new NotDoneError('autodesk-no-file')
    if ((v.attributes.storageSize ?? 0) > MAX_FILE) throw new NotDoneError('too-big')
    for (let ranOut = false; ; ranOut = true) {
      const s = as(signedShape, await this.call(w, { path: `/oss/v2/buckets/${E(at[1]!)}/objects/${E(at[2]!)}/signeds3download`, query: { minutesExpiration: '5' }, signal }))
      if (s.status !== 'complete' || !s.url) throw new NotDoneError(s.status === 'chunked' ? 'autodesk-file-not-ready' : 'autodesk-no-file')
      if (!fileAddress(s.url)) throw new NotDoneError('autodesk-strange-address')
      if ((s.size ?? 0) > MAX_FILE) throw new NotDoneError('too-big')
      const res = await this.d.fetcher(s.url, { ...LIMITS, timeoutMs: 90_000, maxBytes: MAX_FILE, signal }).catch((e: unknown) => { throw new NotDoneError(e instanceof OutboundError && e.why === 'too-large' ? 'too-big' : 'autodesk-not-answering') })
      if (res.status === 403 && !ranOut) continue
      if (res.status !== 200) throw new NotDoneError('autodesk-not-answering')
      const whole = (s.size == null || s.size === res.body.length) && (!s.sha1 || createHash('sha1').update(res.body).digest('hex') === s.sha1.toLowerCase())
      if (!whole) throw new NotDoneError('autodesk-file-broken')
      return res.body
    }
  }

  // Issues. Pages: https://aps.autodesk.com/en/docs/acc/v1/reference/http/issues-issues-GET/

  private issuesPath(project: string, more = ''): string { return `/construction/issues/v1/projects/${E(plainProject(project))}/issues${more}` }
  private region(hub: string): string | null { const r = this.regions.get(hub); return r === 'US' || r === 'EMEA' ? r : null }

  async issues(w: AutodeskOwner, p: { hub: string; id: string }, a: { status: string | null; words: string | null; number: number | null; from: number }, signal?: AbortSignal): Promise<Cut<AutodeskIssue> & { total: number }> {
    const query = { limit: String(PAGE.issues), offset: String(a.from), sortBy: '-updatedAt', ...(a.status ? { 'filter[status]': a.status } : {}), ...(a.words ? { 'filter[search]': a.words } : {}), ...(a.number !== null ? { 'filter[displayId]': String(a.number) } : {}) }
    const r = as(z.object({ results: z.array(z.unknown()), pagination: z.object({ totalResults: z.number() }) }), await this.call(w, { path: this.issuesPath(p.id), query, region: this.region(p.hub), signal }))
    return { items: good(issueShape, r.results).filter((i) => i.deleted !== true), total: r.pagination.totalResults, more: a.from + r.results.length < r.pagination.totalResults }
  }
  async issue(w: AutodeskOwner, p: { hub: string; id: string }, issue: string, signal?: AbortSignal): Promise<AutodeskIssue> {
    return as(issueShape, await this.call(w, { path: this.issuesPath(p.id, `/${E(issue)}`), region: this.region(p.hub), signal }))
  }
  /** The newest first. */
  async comments(w: AutodeskOwner, p: { hub: string; id: string }, issue: string, signal?: AbortSignal): Promise<Cut<AutodeskComment>> {
    const r = as(z.object({ results: z.array(z.unknown()), pagination: z.object({ totalResults: z.number() }).nullish() }), await this.call(w, { path: this.issuesPath(p.id, `/${E(issue)}/comments`), query: { limit: String(PAGE.issues), offset: '0', sortBy: '-createdAt' }, region: this.region(p.hub), signal }))
    return { items: good(commentShape, r.results), more: (r.pagination?.totalResults ?? 0) > r.results.length }
  }
  /** Only when the person allowed it at the sign-in: else the key could not do it anyway. */
  async mayComment(w: AutodeskOwner): Promise<void> { if (!(await this.d.keys.keyFor(w)).comments) throw new NotDoneError('autodesk-comments-off') }
  /** Whose account at Autodesk this person is connected with. */
  async account(w: AutodeskOwner): Promise<string | null> { return (await this.d.keys.keyFor(w)).account }
  /** Sent once. What became of it when the answer got lost is looked up, never tried again. */
  async comment(w: AutodeskOwner, p: { hub: string; id: string }, issue: string, words: string, signal?: AbortSignal): Promise<{ id: string }> {
    await this.mayComment(w)
    const r = await this.call(w, { method: 'POST', path: this.issuesPath(p.id, `/${E(issue)}/comments`), region: this.region(p.hub), body: JSON.stringify({ body: words }), signal })
    // Taken, but in a form nobody knows: no reason to send it again.
    const kept = z.object({ id: z.string() }).safeParse(r)
    if (!kept.success) throw new Error('an answer to a comment that cannot be read')
    return kept.data
  }
}

const NO: Readonly<Record<number, string>> = { 401: 'autodesk-connect-again', 403: 'autodesk-not-allowed', 404: 'not-found' }
function answered(res: OutboundResponse, reads: boolean): unknown {
  if (res.status < 200 || res.status > 299) throw new NotDoneError(NO[res.status] ?? 'autodesk-said-no')
  try { return JSON.parse(res.body.toString('utf8')) as unknown } catch { if (reads) throw new NotDoneError('autodesk-not-answering'); throw new Error('an answer that cannot be read') }
}
function as<T>(shape: z.ZodType<T>, v: unknown): T {
  const r = shape.safeParse(v)
  if (!r.success) throw new NotDoneError('autodesk-odd-answer')
  return r.data
}
/** One entry nobody can read does not take the others with it. */
const good = <T>(shape: z.ZodType<T>, all: readonly unknown[]): T[] => all.flatMap((x) => { const r = shape.safeParse(x); return r.success ? [r.data] : [] })

function projectOf(p: z.infer<typeof projectShape>, hub: string, hubName: string): AutodeskProject {
  const kind = p.attributes.extension?.data?.projectType
  return { id: p.id, name: p.attributes.name ?? '', hub, hubName, kind: kind === 'ACC' ? 'ACC' : kind === 'BIM360' ? 'BIM 360' : 'other' }
}
function entryOf(x: z.infer<typeof entryShape>, tips: readonly AutodeskVersion[]): AutodeskEntry {
  const version = tips.find((t) => t.id === x.relationships?.tip?.data?.id) ?? null
  const name = x.type === 'folders' ? x.attributes.name ?? x.attributes.displayName : x.attributes.displayName ?? x.attributes.name ?? version?.attributes.name
  return { id: x.id, name: name ?? '', isFolder: x.type === 'folders', holds: x.type === 'folders' ? x.attributes.objectCount ?? null : null, changed: version?.attributes.lastModifiedTime ?? x.attributes.lastModifiedTime ?? null, version }
}
