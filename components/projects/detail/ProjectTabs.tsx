'use client'

import { useEffect, useState, useCallback } from 'react'

export type ProjectTabId = 'overview' | 'tasks' | 'members' | 'updates'

function parseHash(hash: string): ProjectTabId {
  const h = hash.replace(/^#/, '').toLowerCase()
  if (h === 'tasks' || h === 'updates' || h === 'members') return h
  return 'overview'
}

export default function ProjectTabs({ taskCount, memberCount }: { taskCount?: number; memberCount?: number }) {
  const [active, setActive] = useState<ProjectTabId>('overview')

  const syncFromLocation = useCallback(() => {
    if (typeof window === 'undefined') return
    const h = window.location.hash
    setActive(parseHash(h || '#overview'))
  }, [])

  useEffect(() => {
    syncFromLocation()
    window.addEventListener('hashchange', syncFromLocation)
    return () => window.removeEventListener('hashchange', syncFromLocation)
  }, [syncFromLocation])

  function setTab(tab: ProjectTabId) {
    window.location.hash = `#${tab}`
  }

  const tabs: { id: ProjectTabId; label: string; count?: number }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'tasks', label: 'Tasks', count: taskCount },
    { id: 'members', label: 'Team', count: memberCount },
    { id: 'updates', label: 'Updates' },
  ]

  return (
    <nav aria-label="Project sections" className="-mx-4 sm:mx-0 px-4 sm:px-0 flex overflow-x-auto">
      {tabs.map((t) => {
        const isActive = active === t.id
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={isActive ? 'true' : undefined}
            className={`inline-flex items-center gap-2 px-3 sm:px-5 py-3 min-h-11 whitespace-nowrap font-mono text-xs tracking-[0.08em] sm:tracking-[0.14em] uppercase cursor-pointer border-b-2 transition-colors duration-150 ${
              isActive
                ? 'text-text-primary font-semibold border-accent'
                : 'text-text-secondary border-transparent hover:text-text-primary'
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span
                className={`rounded-full px-1.5 py-px font-mono text-[11px] font-normal tabular-nums ${
                  isActive ? 'bg-accent/20 text-text-primary' : 'bg-background-tertiary text-text-secondary'
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        )
      })}
    </nav>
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
