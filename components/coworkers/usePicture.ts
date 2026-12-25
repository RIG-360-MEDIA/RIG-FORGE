'use client'

import { useEffect, useState } from 'react'

import { linkTo } from './FileCard'

const TYPE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg' }
export const isPicture = (type: string): boolean => Object.hasOwn(TYPE, type)

/** The bytes come as a download, so the page gives the picture its own short-lived address. Nothing in it can run. */
export function usePicture(id: string, type: string): { src: string | null; bad: boolean; onBad: () => void } {
  const [src, setSrc] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  useEffect(() => {
    let made: string | null = null
    let over = false
    void fetch(linkTo(id), { credentials: 'include' }).then(async (r) => {
      if (!r.ok) throw new Error('no file')
      const blob = new Blob([await r.arrayBuffer()], { type: TYPE[type] })
      if (over) return
      made = URL.createObjectURL(blob)
      setSrc(made)
    }).catch(() => setBad(true))
    return () => { over = true; if (made) URL.revokeObjectURL(made) }
  }, [id, type])
  return { src, bad, onBad: () => setBad(true) }
}
