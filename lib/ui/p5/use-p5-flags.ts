'use client'

import { useEffect, useState } from 'react'

import { NO_FEATURES, uiFeatures, type P5ClientFlags, type UiFeatures } from './features'

let cached: Promise<P5ClientFlags | null> | null = null

function load(): Promise<P5ClientFlags | null> {
  cached ??= fetch('/api/assistant/p5-flags', { credentials: 'include' })
    .then(async (r) => {
      const j = (await r.json().catch(() => null)) as { data?: P5ClientFlags } | null
      return r.ok && j?.data ? j.data : null
    })
    .catch(() => null)
  return cached
}

/** P5 UI features; all off until the flags arrive, and when the request fails (UI as today). */
export function useP5Features(): UiFeatures {
  const [f, setF] = useState<UiFeatures>(NO_FEATURES)
  useEffect(() => {
    let live = true
    void load().then((flags) => { if (live) setF(uiFeatures(flags)) })
    return () => { live = false }
  }, [])
  return f
}
