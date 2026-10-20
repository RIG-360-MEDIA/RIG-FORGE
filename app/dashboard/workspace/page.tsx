'use client'

import { useEffect, useRef, useState } from 'react'
import { Code2, FolderOpen, HardDrive, Mail, ScrollText, Users, Video } from 'lucide-react'

import MailPanel from '@/components/workspace/MailPanel'
import CodePanel from '@/components/workspace/CodePanel'
import MeetPanel from '@/components/workspace/MeetPanel'
import DrivePanel from '@/components/workspace/DrivePanel'
import ContactsPanel from '@/components/workspace/ContactsPanel'
import FilesPanel from '@/components/workspace/FilesPanel'
import BylawsPanel from '@/components/workspace/BylawsPanel'

const TABS = [
  { key: 'mail', label: 'Mail', icon: Mail },
  { key: 'code', label: 'Code', icon: Code2 },
  { key: 'meet', label: 'Meet', icon: Video },
  { key: 'drive', label: 'Drive', icon: HardDrive },
  { key: 'files', label: 'Files', icon: FolderOpen },
  { key: 'bylaws', label: 'Bylaws', icon: ScrollText },
  { key: 'contacts', label: 'Contacts', icon: Users },
] as const

type TabKey = (typeof TABS)[number]['key']
const isTabKey = (v: string | null): v is TabKey => TABS.some((t) => t.key === v)

/** The open tab lives in the URL (?tab=files), so Back from elsewhere, a
 * refresh, or a link returns to the same tab instead of always Mail. Clicking
 * a tab adds a history entry, so Back returns to exactly where the user was
 * (e.g. the Files folder they left); automatic corrections replace instead.
 * The Files panel's own ?server / ?path go when another tab is chosen. */
function urlForTab(key: TabKey): string {
  const u = new URL(window.location.href)
  u.searchParams.set('tab', key)
  if (key !== 'files') { u.searchParams.delete('server'); u.searchParams.delete('path') }
  return u.pathname + u.search + u.hash
}

export default function WorkspacePage() {
  const [tab, setTabState] = useState<TabKey>('mail')
  const setTab = (key: TabKey, opts: { replace?: boolean } = {}) => {
    setTabState(key)
    if (opts.replace) window.history.replaceState({ ...(window.history.state ?? {}) }, '', urlForTab(key))
    else if (key !== tab) window.history.pushState({}, '', urlForTab(key))
  }
  // GitHub is owned by a single org; others (e.g. Trijya) don't get it. Hide
  // the Code tab entirely for them. Starts hidden until confirmed to avoid a
  // show-then-remove flicker.
  const [githubEnabled, setGithubEnabled] = useState(false)
  // NAS (Files) is the inverse — only the org that owns the NAS (Trijya) gets
  // it. Hidden until confirmed.
  const [nasEnabled, setNasEnabled] = useState(false)
  const [githubChecked, setGithubChecked] = useState(false)
  const [nasChecked, setNasChecked] = useState(false)

  useEffect(() => {
    let alive = true
    fetch('/api/github/status', { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => { if (alive) setGithubEnabled(!!j?.data?.enabled) })
      .catch(() => { if (alive) setGithubEnabled(false) })
      .finally(() => { if (alive) setGithubChecked(true) })
    fetch('/api/nas/servers', { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => { if (alive) setNasEnabled(!!j?.data?.enabled) })
      .catch(() => { if (alive) setNasEnabled(false) })
      .finally(() => { if (alive) setNasChecked(true) })
    return () => { alive = false }
  }, [])

  const tabs = TABS.filter(
    (t) =>
      (t.key !== 'code' || githubEnabled) &&
      (t.key !== 'files' || nasEnabled) &&
      (t.key !== 'bylaws' || nasEnabled), // bylaws RAG is NAS-org-scoped, same gate as Files
  )

  // An invite link (?call=<room>) drops the user straight onto the Meet tab;
  // otherwise open the tab named in the URL. Back/Forward across Files folder
  // entries keep the Files tab; an entry from another tab restores that tab.
  useEffect(() => {
    const fromUrl = () => {
      const qs = new URLSearchParams(window.location.search)
      if (qs.get('call')) return 'meet' as const
      const t = qs.get('tab')
      return isTabKey(t) ? t : null
    }
    const initial = fromUrl()
    if (initial) setTabState(initial)
    const onPop = () => { const t = fromUrl(); setTabState(t ?? 'mail') }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // A tab the user cannot see (e.g. ?tab=files for a company without the NAS,
  // once that is known) falls back to Mail instead of an empty panel.
  useEffect(() => {
    if ((tab === 'code' && githubChecked && !githubEnabled) || ((tab === 'files' || tab === 'bylaws') && nasChecked && !nasEnabled)) {
      setTab('mail', { replace: true })
    }
  }, [tab, githubEnabled, nasEnabled, githubChecked, nasChecked])

  // On a phone the strip is wider than the screen: keep the open tab in view
  // (e.g. arriving on ?tab=contacts), scrolling only the strip, not the page.
  const stripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = stripRef.current
    const btn = strip?.querySelector<HTMLElement>(`[data-tab="${tab}"]`)
    if (!strip || !btn) return
    const left = btn.offsetLeft // strip is relative, so this is in its scroll space
    if (left < strip.scrollLeft || left + btn.offsetWidth > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: Math.max(0, left - 16) })
    }
  }, [tab, tabs.length])

  return (
    <div className="p-4 sm:p-6 max-w-[1400px] mx-auto">
      <h1 className="font-mono text-xs uppercase tracking-widest text-text-secondary mb-3">Workspace</h1>
      {/* The strip scrolls inside itself on narrow screens so the page never
          scrolls sideways. The divider is an inset shadow (not a border plus
          -mb-px on the tabs) so the active underline sits on it without the
          strip overflowing vertically. */}
      <div
        ref={stripRef}
        className="relative flex gap-1 mb-4 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden shadow-[inset_0_-1px_0_var(--c-border-default)]"
      >
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            data-tab={t.key}
            aria-current={tab === t.key ? 'true' : undefined}
            onClick={() => setTab(t.key)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-4 py-2 max-lg:min-h-11 max-sm:px-3 text-sm font-mono border-b-2 transition-colors ${
              tab === t.key ? 'border-accent-ink text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'
            }`}
          >
            <t.icon className="h-4 w-4" aria-hidden="true" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'mail' && <MailPanel />}
      {tab === 'code' && <CodePanel />}
      {tab === 'meet' && <MeetPanel />}
      {tab === 'drive' && <DrivePanel />}
      {tab === 'files' && <FilesPanel />}
      {tab === 'bylaws' && <BylawsPanel />}
      {tab === 'contacts' && <ContactsPanel />}
    </div>
  )
}
