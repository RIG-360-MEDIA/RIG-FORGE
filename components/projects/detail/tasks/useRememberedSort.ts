'use client'

import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '@/store/authStore'
import { TASK_SORT_KEYS, type TaskSortKey } from '@/lib/task-sort'
import { loadViewPrefs, saveViewPrefs, viewPrefsKey } from '@/lib/view-prefs'

const ALLOWED = { sort: TASK_SORT_KEYS } as const

/**
 * The sort chosen on a task tab, remembered per person in this browser so it
 * stays the same on every project until they change it. Read after mount, so
 * the first paint matches the server render.
 */
export function useRememberedSort(view: 'tasks' | 'task-list', fallback: TaskSortKey): [TaskSortKey, (s: TaskSortKey) => void] {
  const userId = useAuthStore((s) => s.user?.id)
  const [sort, setSortState] = useState<TaskSortKey>(fallback)

  useEffect(() => {
    if (!userId) return
    const saved = loadViewPrefs(viewPrefsKey(view, userId), ALLOWED).sort
    if (saved) setSortState(saved)
  }, [view, userId])

  const setSort = useCallback((s: TaskSortKey) => {
    setSortState(s)
    if (userId) saveViewPrefs(viewPrefsKey(view, userId), { sort: s })
  }, [view, userId])

  return [sort, setSort]
}
