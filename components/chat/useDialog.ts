'use client'

import { useEffect, useRef } from 'react'

// Shared keyboard behaviour for the chat's modals and popovers:
// Escape closes, focus moves into the panel on open and goes back to
// whatever was focused before when it closes.
export function useDialog<T extends HTMLElement = HTMLDivElement>(onClose: () => void, active = true) {
  const ref = useRef<T>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!active) return
    const previous = document.activeElement as HTMLElement | null
    const panel = ref.current
    if (panel && !panel.contains(document.activeElement)) {
      const first = panel.querySelector<HTMLElement>('[data-autofocus], button:not([disabled]), input, textarea, select')
      ;(first ?? panel).focus()
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (previous && document.contains(previous)) previous.focus()
    }
  }, [active])

  return ref
}

// Long-press for touch screens that do not fire `contextmenu` (iOS Safari).
// `bind(payload)` returns handlers to spread on an element; `firedRef` lets a
// click handler ignore the tap that ended a long-press.
export function useLongPress<P>(onLongPress: (payload: P, x: number, y: number) => void, ms = 500) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firedRef = useRef(false)
  const cbRef = useRef(onLongPress)
  cbRef.current = onLongPress

  function clear() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  useEffect(() => clear, [])

  function bind(payload: P) {
    return {
      onTouchStart: (e: React.TouchEvent) => {
        firedRef.current = false
        const t = e.touches[0]
        if (!t || e.touches.length > 1) return
        const { clientX, clientY } = t
        clear()
        timer.current = setTimeout(() => {
          firedRef.current = true
          cbRef.current(payload, clientX, clientY)
        }, ms)
      },
      onTouchMove: clear,
      onTouchEnd: clear,
      onTouchCancel: clear,
    }
  }

  return { bind, firedRef }
}
