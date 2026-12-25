import { useCallback, useEffect, useRef } from 'react'

/**
 * What a press was answered stays on the page until the next press. A card can be gone the moment after, because the page
 * looked at the server again; then its last words go to the line above the message box.
 */
export function makeLastWords() {
  let presses = 0
  let tell: ((words: string) => void) | null = null
  return {
    press: (): void => { presses++ },
    /** Who shows words that have lost their place. Returns the end of it. */
    hear(to: (words: string) => void): () => void { tell = to; return () => { if (tell === to) tell = null } },
    /** Call it when words appear; call what it gives when their place goes away. */
    keep(words: string): () => void { const at = presses; return () => { if (at === presses) tell?.(words) } },
  }
}
const page = makeLastWords()

/** For the whole page, once. */
export function useHearLastWords(show: (words: string) => void): void {
  const to = useRef(show)
  to.current = show
  useEffect(() => {
    const over = page.hear((words) => to.current(words))
    const kinds = ['pointerdown', 'keydown'] as const
    for (const k of kinds) window.addEventListener(k, page.press, true)
    return () => { over(); for (const k of kinds) window.removeEventListener(k, page.press, true) }
  }, [])
}

/**
 * For everything that shows why a press did not work. Call what it gives with the words of a refusal: the card may have
 * gone while the answer was on its way, and then nothing is left that could show them.
 */
export function useLastWords(words: string | null): (refused: string) => void {
  const last = useRef<(() => void) | null>(null)
  const there = useRef(true)
  useEffect(() => { last.current = words ? page.keep(words) : null }, [words])
  useEffect(() => { there.current = true; return () => { there.current = false; last.current?.() } }, [])
  return useCallback((refused: string) => { last.current = page.keep(refused); if (!there.current) last.current() }, [])
}
