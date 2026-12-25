'use client'

import { useEffect, useState } from 'react'

/** Asked once per visit: is the new system on for this person? While it is off, nothing of it is shown. */
let asked: Promise<boolean> | null = null

const ask = (): Promise<boolean> => fetch('/api/forge-door/on', { credentials: 'include' })
  .then(async (res) => res.ok && ((await res.json()) as { data?: { on?: boolean } }).data?.on === true)
  .catch(() => false)

export default function useDoorOn(): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let here = true
    void (asked ??= ask()).then((got) => { if (here) setOn(got) })
    return () => { here = false }
  }, [])
  return on
}
