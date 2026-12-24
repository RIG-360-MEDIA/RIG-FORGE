import { useEffect, useRef, useState, type MutableRefObject } from 'react'

import { api } from './api'

const LEAST_WORDS = 4
const ASK_MS = 600
const GIVE_UP_MS = 15_000
interface Tidied { spoken: string; tidy: string; /** Which of the two stands in the box now. */ shown: 'spoken' | 'tidy' }

/**
 * Dictated words stand in the box at once, as they were spoken. A cleaner form takes their place when it comes, but only
 * while the person has not touched them, and one press brings the spoken words back.
 */
export function useDictated(words: MutableRefObject<string>, setText: (text: string) => void): { add: (spoken: string) => void; tidied: Tidied | null; swap: () => void } {
  const [tidied, setTidied] = useState<Tidied | null>(null)
  const run = useRef(0)
  useEffect(() => () => { run.current++ }, [])
  /** Only where it stands once: otherwise it is not sure which one is meant. */
  const put = (from: string, to: string): boolean => {
    const parts = words.current.split(from)
    if (parts.length !== 2) return false
    setText(parts.join(to))
    return true
  }
  const tidy = async (spoken: string): Promise<void> => {
    const mine = ++run.current
    const { id } = await api<{ id: string }>('voice/tidy', { text: spoken })
    for (const end = Date.now() + GIVE_UP_MS; Date.now() < end;) {
      await new Promise((r) => setTimeout(r, ASK_MS))
      if (mine !== run.current) return
      const got = await api<{ state: 'waiting' | 'done'; text?: string | null }>('voice/tidy', { id })
      if (got.state === 'waiting') continue
      if (mine === run.current && got.text && put(spoken, got.text)) setTidied({ spoken, tidy: got.text, shown: 'tidy' })
      return
    }
  }
  return {
    add: (spoken) => {
      const had = words.current
      setTidied(null)
      setText(`${had}${had && !/\s$/.test(had) ? ' ' : ''}${spoken}`)
      // Without it the spoken words simply stay, and nothing is lost: no message for that.
      if (spoken.trim().split(/\s+/).length >= LEAST_WORDS) void tidy(spoken.trim()).catch(() => {})
    },
    tidied: tidied && words.current.includes(tidied[tidied.shown]) ? tidied : null,
    swap: () => {
      if (!tidied) return
      const to = tidied.shown === 'tidy' ? 'spoken' : 'tidy'
      if (put(tidied[tidied.shown], tidied[to])) setTidied({ ...tidied, shown: to })
    },
  }
}
