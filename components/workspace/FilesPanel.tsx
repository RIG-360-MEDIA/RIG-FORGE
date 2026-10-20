'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive, Download, Eye, File, FileSpreadsheet, FileText, Film, Folder, HardDrive,
  Image as ImageIcon, Link as LinkIcon, Mail, Music, Ruler, Upload, type LucideIcon,
} from 'lucide-react'

interface NasEntry { name: string; isDir: boolean; size: number; mtime: number }
interface SearchHit { name: string; path: string; isDir: boolean; size: number; server?: string }
// A passage found INSIDE a document (content search), not a filename match.
interface ContentHit { server: string; path: string; fileName: string; score: number; excerpt: string; matchedRow?: string }
interface ContentResult { requirement: string | null; allMatched: boolean; matches: ContentHit[] }

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'include', ...init })
  const j = await r.json()
  if (!r.ok || j.error) throw new Error(j.error || 'Request failed')
  return j.data as T
}

function fmtSize(n: number): string {
  if (!n) return ''
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`
}
function ext(name: string): string { return name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '' }
const VIEWABLE = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'txt', 'csv', 'svg', 'bmp'])
function iconFor(e: { isDir: boolean; name: string }): LucideIcon {
  if (e.isDir) return Folder
  const x = ext(e.name)
  if (x === 'pdf') return FileText
  if (['xls', 'xlsx', 'csv'].includes(x)) return FileSpreadsheet
  if (['doc', 'docx', 'txt', 'rtf'].includes(x)) return FileText
  if (['dwg', 'dxf', 'rvt', 'skp', '3ds', 'max'].includes(x)) return Ruler
  if (['jpg', 'jpeg', 'png', 'gif', 'tif', 'tiff', 'bmp', 'webp'].includes(x)) return ImageIcon
  if (['mp4', 'mov', 'avi', 'mkv'].includes(x)) return Film
  if (['mp3', 'wav', 'amr', 'm4a'].includes(x)) return Music
  if (['zip', 'rar', '7z'].includes(x)) return Archive
  return File
}
function EntryIcon({ e }: { e: { isDir: boolean; name: string } }) {
  const I = iconFor(e)
  return <I aria-hidden className={`h-4 w-4 shrink-0 ${e.isDir ? 'text-accent-ink' : 'text-text-secondary'}`} />
}
const joinPath = (dir: string, name: string) => (dir.endsWith('/') ? dir : dir + '/') + name
const parentOf = (p: string) => '/' + p.split('/').filter(Boolean).slice(0, -1).join('/')

// ── Browser-history navigation ──────────────────────────────────────────────
// Every folder visit is a real browser history entry, with the folder in the
// URL (?tab=files&server=WD&path=/a/b). So the browser Back/Forward buttons,
// the mouse's side buttons and Alt+Left/Right step through folders the way
// they do in Windows Explorer, instead of leaving the Files page and dropping
// the user back at the top. A refresh or a shared link reopens the same
// folder. The history state is a plain object: Next.js copies its own router
// fields onto it (14.1+), so its popstate handling restores in place without
// a reload.
interface FilesHistState { server: string; path: string; idx: number }
const STATE_KEY = 'rfFiles'

function readFilesState(state: unknown): FilesHistState | null {
  const s = (state as Record<string, unknown> | null)?.[STATE_KEY] as Partial<FilesHistState> | undefined
  return s && typeof s.server === 'string' && typeof s.path === 'string' && typeof s.idx === 'number'
    ? { server: s.server, path: s.path, idx: s.idx }
    : null
}

function filesUrl(server: string, path: string): string {
  const u = new URL(window.location.href)
  u.searchParams.set('tab', 'files')
  u.searchParams.set('server', server)
  if (path && path !== '/') u.searchParams.set('path', path)
  else u.searchParams.delete('path')
  return u.pathname + u.search + u.hash
}

/** Normalise a folder path from the URL: always leading "/", no trailing "/",
 * no empty segments. */
function cleanPath(p: string | null): string {
  return '/' + (p ?? '').split('/').filter(Boolean).join('/')
}

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

export default function FilesPanel() {
  const [servers, setServers] = useState<string[] | null>(null)
  // NAS is configured for the org but its server / tunnel isn't responding.
  const [unreachable, setUnreachable] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [server, setServer] = useState('')
  const [items, setItems] = useState<NasEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [inFolder, setInFolder] = useState(false)
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  // "Search inside files": meaning-based search over document contents.
  const [inside, setInside] = useState(false)
  const [content, setContent] = useState<ContentResult | null>(null)
  const [uploading, setUploading] = useState(false)
  const [emailFor, setEmailFor] = useState<{ path: string; name: string } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  // Current folder, and where this entry sits in the browser history since the
  // panel opened: idx 0 is the entry the panel started on, so in-panel Back is
  // only offered when there is a folder to go back to. maxIdx is the furthest
  // entry visited, for the in-panel Forward button.
  const [path, setPath] = useState('/')
  const [histIdx, setHistIdx] = useState(0)
  const [maxIdx, setMaxIdx] = useState(0)

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(null), 2500) }

  useEffect(() => {
    void (async () => {
      try {
        const r = await api<{ enabled: boolean; reachable?: boolean; servers: { label: string }[] }>('/api/nas/servers')
        if (r.reachable === false) { setUnreachable(true); setServers([]); return }
        setUnreachable(false)
        const labels = (r.servers || []).map((s) => s.label)
        setServers(labels)
        if (labels.length === 0) return
        // Open the folder named in the URL (refresh, shared link, or coming
        // back to this page), else the first drive's top level. Record it on
        // the current history entry without adding a new one.
        const qs = new URLSearchParams(window.location.search)
        const fromState = readFilesState(window.history.state)
        const want = fromState?.server ?? qs.get('server')
        const srv = want && labels.includes(want) ? want : labels[0]!
        const p = srv === want ? fromState?.path ?? cleanPath(qs.get('path')) : '/'
        const idx = srv === want ? fromState?.idx ?? 0 : 0
        window.history.replaceState({ ...(window.history.state ?? {}), [STATE_KEY]: { server: srv, path: p, idx } }, '', filesUrl(srv, p))
        setServer(srv); setPath(p); setHistIdx(idx); setMaxIdx(idx)
      } catch { setUnreachable(true); setServers([]) }
    })()
  }, [reloadKey])

  // Browser Back/Forward (button, mouse side buttons, Alt+Left/Right) land
  // here. An entry without our state (e.g. one from before a refresh that
  // lost it) falls back to the folder in its URL.
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = readFilesState(e.state)
      const qs = new URLSearchParams(window.location.search)
      if (!s && qs.get('tab') !== 'files') return // left the Files tab; the page handles that
      setHits(null)
      setServer(s?.server ?? qs.get('server') ?? '')
      setPath(s?.path ?? cleanPath(qs.get('path')))
      setHistIdx(s?.idx ?? 0)
      setMaxIdx((m) => Math.max(m, s?.idx ?? 0))
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const fetchList = useCallback(async (srv: string, p: string) => {
    if (!srv) return
    setLoading(true); setErr(null); setHits(null)
    try {
      const r = await api<{ path: string; items: NasEntry[] }>(
        `/api/nas/list?server=${encodeURIComponent(srv)}&path=${encodeURIComponent(p)}`,
      )
      setItems(r.items || [])
    } catch (e) { setErr(e instanceof Error ? e.message : 'Failed to load'); setItems([]) }
    finally { setLoading(false) }
  }, [])

  // Opening a folder (or another drive) = a new browser history entry. Going
  // somewhere new from the middle of the history drops the forward entries,
  // as in any browser.
  const goto = useCallback((p: string, srv: string = server) => {
    const target = cleanPath(p)
    if (!srv || (srv === server && target === path)) return
    const idx = histIdx + 1
    window.history.pushState({ [STATE_KEY]: { server: srv, path: target, idx } }, '', filesUrl(srv, target))
    setHits(null)
    setServer(srv); setPath(target); setHistIdx(idx); setMaxIdx(idx)
  }, [server, path, histIdx])

  // In-panel Back/Forward drive the real browser history, so they and the
  // browser's own buttons can never disagree.
  const back = () => { if (histIdx > 0) window.history.back() }
  const forward = () => { if (histIdx < maxIdx) window.history.forward() }
  const up = useCallback(() => { if (path !== '/') goto(parentOf(path)) }, [path, goto])

  // Windows Explorer keys: Alt+Up = up one folder, Backspace = back. Not while
  // typing (search box, email dialog), and never when a modal is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (emailFor || isTyping(e.target)) return
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); up() }
      else if (e.key === 'Backspace' && !e.altKey && !e.ctrlKey && !e.metaKey && histIdx > 0) { e.preventDefault(); window.history.back() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [up, histIdx, emailFor])

  // Load whenever the current folder changes.
  useEffect(() => { if (server) void fetchList(server, path) }, [server, path, fetchList])

  const runSearch = useCallback(async () => {
    if (!q.trim() || !server) return
    setLoading(true); setErr(null)
    if (inside) {
      try {
        const r = await api<ContentResult>('/api/nas/content-search', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q.trim() }),
        })
        setHits(null); setContent(r)
      } catch (e) { setErr(e instanceof Error ? e.message : 'Search failed') }
      finally { setLoading(false) }
      return
    }
    setContent(null)
    try {
      const scope = inFolder ? `&path=${encodeURIComponent(path)}` : ''
      const r = await api<{ results: SearchHit[]; truncated: boolean }>(
        `/api/nas/search?server=${encodeURIComponent(server)}&q=${encodeURIComponent(q.trim())}${scope}`,
      )
      setHits(r.results || [])
    } catch (e) { setErr(e instanceof Error ? e.message : 'Search failed') }
    finally { setLoading(false) }
  }, [q, server, inFolder, path, inside])

  const dlUrl = (p: string, inline: boolean) =>
    `/api/nas/download?server=${encodeURIComponent(server)}&path=${encodeURIComponent(p)}${inline ? '&inline=1' : ''}`
  const view = (p: string) => window.open(dlUrl(p, true), '_blank')
  const download = (p: string) => window.open(dlUrl(p, false), '_blank')

  const shareLink = async (p: string) => {
    try {
      const r = await api<{ path: string; ttlDays: number }>('/api/nas/share', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server, path: p }),
      })
      const url = `${window.location.origin}${r.path}`
      try { await navigator.clipboard.writeText(url) ; flash(`Link copied (valid ${r.ttlDays} days)`) }
      catch { window.prompt('Share link (copy):', url) }
    } catch (e) { flash(e instanceof Error ? e.message : 'Could not create link') }
  }

  const sendEmail = async (to: string, message: string) => {
    if (!emailFor) return
    try {
      await api('/api/nas/share-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server, path: emailFor.path, to, body: message || undefined }),
      })
      flash(`Emailed ${emailFor.name} to ${to}`)
      setEmailFor(null)
    } catch (e) { flash(e instanceof Error ? e.message : 'Email failed') }
  }

  const onUpload = async (f: File) => {
    setUploading(true); setErr(null)
    try {
      const form = new FormData(); form.append('file', f, f.name)
      const r = await fetch(`/api/nas/upload?server=${encodeURIComponent(server)}&path=${encodeURIComponent(path)}`,
        { method: 'POST', body: form, credentials: 'include' })
      const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || 'Upload failed')
      await fetchList(server, path); flash('Uploaded')
    } catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed') }
    finally { setUploading(false); if (fileInput.current) fileInput.current.value = '' }
  }

  const crumbs = path.split('/').filter(Boolean)

  if (servers === null) return <div className="text-sm text-text-secondary p-4">Loading…</div>
  if (unreachable) return (
    <div className="p-6 sm:p-10 text-center border border-border-default rounded-xl bg-surface-raised">
      <HardDrive className="h-7 w-7 mx-auto mb-2 text-text-secondary" aria-hidden="true" />
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-text-muted mb-1">File server</p>
      <p className="text-lg font-semibold text-text-primary">NAS is currently unreachable</p>
      <p className="mt-1 text-xs text-text-secondary leading-relaxed max-w-md mx-auto">
        The file server is set up for this workspace but is not responding right now — the storage box or its connection
        (Cloudflare Tunnel) appears to be offline. Files will return automatically once it is back online.
      </p>
      <button
        type="button"
        onClick={() => { setServers(null); setUnreachable(false); setReloadKey((k) => k + 1) }}
        className="mt-4 h-9 max-lg:h-10 px-4 rounded-lg border border-border-default text-xs font-medium text-text-secondary hover:text-text-primary hover:border-accent/50 transition-colors"
      >
        Retry
      </button>
    </div>
  )
  if (servers.length === 0) return <div className="p-6 text-center text-sm text-text-secondary border border-border-default rounded-xl">NAS is not available for this workspace.</div>

  const FileActions = ({ p, name }: { p: string; name: string }) => (
    <span className="flex items-center gap-1 shrink-0">
      {VIEWABLE.has(ext(name)) && <button onClick={(e) => { e.stopPropagation(); view(p) }} title="View" aria-label="View" className="inline-flex items-center justify-center px-1.5 py-0.5 max-lg:h-10 max-lg:w-9 max-lg:p-0 text-xs rounded text-text-secondary hover:bg-surface-raised hover:text-text-primary"><Eye aria-hidden className="h-3.5 w-3.5" /></button>}
      <button onClick={(e) => { e.stopPropagation(); download(p) }} title="Download" aria-label="Download" className="inline-flex items-center justify-center px-1.5 py-0.5 max-lg:h-10 max-lg:w-9 max-lg:p-0 text-xs rounded text-text-secondary hover:bg-surface-raised hover:text-text-primary"><Download aria-hidden className="h-3.5 w-3.5" /></button>
      <button onClick={(e) => { e.stopPropagation(); void shareLink(p) }} title="Copy share link" aria-label="Copy share link" className="inline-flex items-center justify-center px-1.5 py-0.5 max-lg:h-10 max-lg:w-9 max-lg:p-0 text-xs rounded text-text-secondary hover:bg-surface-raised hover:text-text-primary"><LinkIcon aria-hidden className="h-3.5 w-3.5" /></button>
      <button onClick={(e) => { e.stopPropagation(); setEmailFor({ path: p, name }) }} title="Email file" aria-label="Email file" className="inline-flex items-center justify-center px-1.5 py-0.5 max-lg:h-10 max-lg:w-9 max-lg:p-0 text-xs rounded text-text-secondary hover:bg-surface-raised hover:text-text-primary"><Mail aria-hidden className="h-3.5 w-3.5" /></button>
    </span>
  )

  return (
    <div className="space-y-3 relative">
      {toast && <div role="status" className="fixed bottom-4 max-lg:bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded bg-accent-ink text-white dark:text-accent-on text-sm shadow-lg">{toast}</div>}

      {/* Server tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {servers.map((s) => (
          <button key={s} onClick={() => { setQ(''); goto('/', s) }}
            aria-pressed={server === s}
            className={`inline-flex items-center gap-1.5 px-3 py-1 max-lg:min-h-10 text-sm font-mono rounded border ${server === s ? 'border-accent-ink text-text-primary bg-surface-raised' : 'border-border-default text-text-secondary'}`}>
            <HardDrive aria-hidden className="h-3.5 w-3.5" /> {s}
          </button>
        ))}
        <div className="flex-1" />
        <button onClick={() => fileInput.current?.click()} disabled={uploading || !!hits}
          className="inline-flex items-center gap-1.5 px-3 py-1 max-lg:min-h-10 text-sm border border-border-default rounded text-text-primary disabled:opacity-50">
          {uploading ? 'Uploading…' : <><Upload aria-hidden className="h-3.5 w-3.5" /> Upload</>}
        </button>
        <input ref={fileInput} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onUpload(f) }} />
      </div>

      {/* Search row */}
      <div className="flex items-center gap-2 flex-wrap">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void runSearch() }}
          placeholder={inside ? 'Ask about the contents, e.g. “FAR for a 2000 sq m plot”…' : 'Search files…'}
          aria-label={inside ? 'Search inside files' : 'Search files'} className="px-2 py-1 max-lg:min-h-10 text-sm border border-border-default rounded bg-transparent text-text-primary flex-1 min-w-[140px]" />
        <button type="button" onClick={() => void runSearch()} className="px-3 py-1 max-lg:min-h-10 text-sm border border-border-default rounded text-text-secondary">Go</button>
        {!inside && (
          <label className="flex items-center gap-1 max-lg:min-h-10 text-xs text-text-secondary select-none">
            <input type="checkbox" checked={inFolder} onChange={(e) => setInFolder(e.target.checked)} />
            in this folder
          </label>
        )}
        <label className="flex items-center gap-1 max-lg:min-h-10 text-xs text-text-secondary select-none" title="Search the text inside PDFs, Word, Excel and text files, by meaning">
          <input type="checkbox" checked={inside} onChange={(e) => { setInside(e.target.checked); setHits(null); setContent(null) }} />
          search inside files
        </label>
      </div>

      {/* Nav bar */}
      {!hits && !content && (
        <div className="flex items-center gap-2 text-sm font-mono text-text-secondary">
          <button onClick={back} disabled={histIdx === 0} aria-label="Back" className="shrink-0 px-2 py-0.5 max-lg:min-h-10 max-lg:min-w-10 rounded border border-border-default disabled:opacity-40" title="Back">◀</button>
          <button onClick={forward} disabled={histIdx >= maxIdx} aria-label="Forward" className="shrink-0 px-2 py-0.5 max-lg:min-h-10 max-lg:min-w-10 rounded border border-border-default disabled:opacity-40" title="Forward">▶</button>
          <button onClick={up} disabled={path === '/'} className="shrink-0 whitespace-nowrap px-2 py-0.5 max-lg:min-h-10 rounded border border-border-default disabled:opacity-40" title="Up one folder">▲ Up</button>
          <div className="flex items-center gap-1 flex-wrap min-w-0 overflow-hidden">
            <button onClick={() => goto('/')} className="max-lg:min-h-10 hover:text-text-primary">{server}</button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                <span>/</span>
                <button onClick={() => goto('/' + crumbs.slice(0, i + 1).join('/'))} className="max-lg:min-h-10 break-all text-left hover:text-text-primary">{c}</button>
              </span>
            ))}
          </div>
        </div>
      )}

      {err && <div role="alert" className="text-sm text-red-700 dark:text-red-400">{err}</div>}
      {loading && <div className="text-sm text-text-secondary">Loading…</div>}

      {/* Search results */}
      {hits && (
        <div className="border border-border-default rounded-lg bg-surface-raised divide-y divide-border-default overflow-hidden">
          <div className="px-3 py-2 gap-3 text-xs font-mono text-text-secondary flex items-center justify-between bg-background-secondary">
            <span>{hits.length} result{hits.length === 1 ? '' : 's'} for “{q}”{inFolder ? ' in this folder' : ''}</span>
            <button onClick={() => setHits(null)} className="shrink-0 inline-flex items-center max-lg:min-h-10 max-lg:-my-2 hover:text-text-primary">✕ clear</button>
          </div>
          {hits.map((h) => (
            <div key={h.path} className="px-3 py-2 max-lg:py-0.5 text-sm flex items-center gap-2">
              <button onClick={() => (h.isDir ? (setHits(null), goto(h.path)) : view(h.path))} className="flex items-center gap-2 flex-1 max-lg:min-h-10 text-left min-w-0" title={h.path}>
                <EntryIcon e={h} />
                <span className="text-text-primary truncate">{h.name}</span>
                <span className="text-text-secondary text-xs font-mono truncate hidden sm:inline">{h.path}</span>
              </button>
              {!h.isDir && <FileActions p={h.path} name={h.name} />}
            </div>
          ))}
          {hits.length === 0 && !loading && <div className="px-3 py-3 text-sm text-text-secondary">No matches.</div>}
        </div>
      )}

      {/* Content search results: passages inside documents */}
      {content && (
        <div className="border border-border-default rounded-lg bg-surface-raised divide-y divide-border-default overflow-hidden">
          <div className="px-3 py-2 gap-3 text-xs font-mono text-text-secondary flex items-center justify-between bg-background-secondary">
            <span>{content.matches.length} passage{content.matches.length === 1 ? '' : 's'} inside files for “{q}”</span>
            <button onClick={() => setContent(null)} className="shrink-0 inline-flex items-center max-lg:min-h-10 max-lg:-my-2 hover:text-text-primary">✕ clear</button>
          </div>
          {content.requirement && (
            content.allMatched ? (
              <div className="px-3 py-2 text-xs text-text-secondary">
                Every result covers <span className="font-medium text-text-primary">{content.requirement}</span>.
              </div>
            ) : (
              <div className="px-3 py-2 text-xs text-amber-800 bg-amber-50 dark:text-amber-300 dark:bg-amber-500/10">
                No passage covers <span className="font-medium">{content.requirement}</span> together. Showing the closest passages instead.
              </div>
            )
          )}
          {content.matches.map((m, i) => (
            <div key={`${m.server}:${m.path}:${i}`} className="px-3 py-2 text-sm space-y-1">
              <div className="flex items-center gap-2">
                <a href={`/api/nas/download?server=${encodeURIComponent(m.server)}&path=${encodeURIComponent(m.path)}&inline=1`} target="_blank" rel="noreferrer"
                  className="flex items-center gap-2 flex-1 min-w-0 text-left hover:underline" title={m.path}>
                  <EntryIcon e={{ isDir: false, name: m.fileName }} />
                  <span className="text-text-primary truncate">{m.fileName}</span>
                </a>
                <button onClick={() => { setContent(null); goto(parentOf(m.path), m.server) }}
                  className="shrink-0 max-lg:min-h-10 text-xs text-text-secondary hover:text-text-primary" title="Open the folder this file is in">
                  Open folder
                </button>
                <span className="text-text-secondary text-xs font-mono shrink-0">{Math.round(m.score * 100)}%</span>
              </div>
              <div className="text-text-secondary text-xs font-mono truncate">{m.server} {m.path}</div>
              {m.matchedRow && (
                <p className="text-xs font-mono px-2 py-1 rounded bg-surface-raised text-text-primary break-words">
                  <span className="text-text-secondary">Matching row:</span> {m.matchedRow}
                </p>
              )}
              <p className="text-text-secondary text-xs leading-relaxed line-clamp-4 whitespace-pre-wrap break-words">{m.excerpt}</p>
            </div>
          ))}
          {content.matches.length === 0 && !loading && (
            <div className="px-3 py-3 text-sm text-text-secondary">Nothing inside the indexed files matches this.</div>
          )}
        </div>
      )}

      {/* Folder listing */}
      {!hits && !content && !loading && (
        <div className="border border-border-default rounded-lg bg-surface-raised divide-y divide-border-default overflow-hidden">
          {items.map((e) => (
            <div key={e.name} className="px-3 py-2 max-lg:py-0.5 text-sm flex items-center gap-2">
              <button onClick={() => (e.isDir ? goto(joinPath(path, e.name)) : view(joinPath(path, e.name)))} className="flex items-center gap-2 flex-1 max-lg:min-h-10 text-left min-w-0">
                <EntryIcon e={e} />
                <span className="text-text-primary truncate">{e.name}</span>
                {!e.isDir && <span className="text-text-secondary text-xs shrink-0">{fmtSize(e.size)}</span>}
              </button>
              {!e.isDir && <FileActions p={joinPath(path, e.name)} name={e.name} />}
            </div>
          ))}
          {items.length === 0 && <div className="px-3 py-3 text-sm text-text-secondary">Empty folder.</div>}
        </div>
      )}

      {/* Email dialog */}
      {emailFor && <EmailDialog file={emailFor} onCancel={() => setEmailFor(null)} onSend={sendEmail} />}
    </div>
  )
}

function EmailDialog({ file, onCancel, onSend }: { file: { name: string }; onCancel: () => void; onSend: (to: string, msg: string) => void | Promise<void> }) {
  const [to, setTo] = useState('')
  const [msg, setMsg] = useState('')
  const [sending, setSending] = useState(false)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="files-email-title" onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
        className="bg-surface-base border border-border-default rounded-lg p-4 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
        <div id="files-email-title" className="text-sm font-medium text-text-primary break-words">Email “{file.name}”</div>
        <input autoFocus type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Recipient email" aria-label="Recipient email"
          className="w-full max-lg:min-h-10 px-2 py-1.5 text-sm border border-border-default rounded bg-transparent text-text-primary" />
        <textarea value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message (optional)" aria-label="Message (optional)" rows={3}
          className="w-full px-2 py-1.5 text-sm border border-border-default rounded bg-transparent text-text-primary" />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="px-3 py-1 max-lg:min-h-10 text-sm text-text-secondary">Cancel</button>
          <button type="button" disabled={!to.trim() || sending} onClick={async () => { setSending(true); await onSend(to.trim(), msg); setSending(false) }}
            className="px-3 py-1 max-lg:min-h-10 text-sm rounded bg-accent-ink text-white dark:text-accent-on disabled:opacity-50">{sending ? 'Sending…' : 'Send'}</button>
        </div>
      </div>
    </div>
  )
}
