'use client'

import { useEffect, useState, useCallback } from 'react'

export type ProjectTabId = 'overview' | 'tasklist' | 'tasks' | 'updates' | 'payments' | 'approvals'

function parseHash(hash: string): ProjectTabId {
  const h = hash.replace(/^#/, '').toLowerCase()
  if (h === 'tasklist' || h === 'tasks' || h === 'updates' || h === 'payments' || h === 'approvals') return h
export type ProjectTabId = 'overview' | 'tasklist' | 'tasks' | 'updates' | 'payments' | 'drawings'

function parseHash(hash: string): ProjectTabId {
  const h = hash.replace(/^#/, '').toLowerCase()
  if (h === 'tasklist' || h === 'tasks' || h === 'updates' || h === 'payments' || h === 'drawings') return h
  return 'overview'
}

/** showPayments: ADMIN / SUPER_ADMIN only (the page decides; the API checks again). Proposals live in Workspace. */
export default function ProjectTabs({ showPayments = false, showTaskList = false, showApprovals = false }: { showPayments?: boolean; showTaskList?: boolean; showApprovals?: boolean }) {
export default function ProjectTabs({ showPayments = false, showTaskList = false, showDrawings = false }: { showPayments?: boolean; showTaskList?: boolean; showDrawings?: boolean }) {
  const [active, setActive] = useState<ProjectTabId>('overview')

  const syncFromLocation = useCallback(() => {
    if (typeof window === 'undefined') return
    const h = window.location.hash
    const t = parseHash(h || '#overview')
    setActive((t === 'tasklist' && !showTaskList) || (t === 'payments' && !showPayments) || (t === 'drawings' && !showDrawings) ? 'overview' : t)
  }, [showTaskList, showPayments])

  useEffect(() => {
    syncFromLocation()
    window.addEventListener('hashchange', syncFromLocation)
    return () => window.removeEventListener('hashchange', syncFromLocation)
  }, [syncFromLocation])

  function setTab(tab: ProjectTabId) {
    window.location.hash = `#${tab}`
  }

  const tabs: { id: ProjectTabId; label: string }[] = [
    { id: 'overview', label: 'OVERVIEW' },
    ...(showTaskList ? [{ id: 'tasklist' as const, label: 'TASK LIST' }] : []),
    { id: 'tasks', label: 'TASKS' },
    { id: 'updates', label: 'UPDATES' },
    ...(showApprovals ? [{ id: 'approvals' as const, label: 'APPROVALS' }] : []),
    ...(showDrawings ? [{ id: 'drawings' as const, label: 'DRAWINGS' }] : []),
    ...(showPayments ? [{ id: 'payments' as const, label: 'PAYMENTS' }] : []),
  ]

  return (
    // Five tabs do not fit a phone screen: the row scrolls sideways instead of widening the page.
    <div className="flex overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((t) => {
        const isActive = active === t.id
        return (
          <button
            key={t.id}
            type="button"
            onClick={(e) => { setTab(t.id); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }) }}
            className={`shrink-0 whitespace-nowrap px-4 sm:px-6 py-3 font-mono text-xs tracking-[0.2em] uppercase cursor-pointer border-b-2 transition-colors duration-150 ${
              isActive
                ? 'text-primary border-accent'
                : 'text-muted border-transparent hover:text-secondary'
            }`}
          >
            {t.label}
          </button>
        )
      })}
    </div>
  )
}

export function useProjectTab(): ProjectTabId {
  const [tab, setTab] = useState<ProjectTabId>('overview')

  useEffect(() => {
    function read() {
      if (typeof window === 'undefined') return
      setTab(parseHash(window.location.hash || '#overview'))
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])

  return tab
}
