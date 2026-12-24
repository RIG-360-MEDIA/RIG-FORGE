import { useState } from 'react'

import { cn } from '@/components/ui/cn'

import { api } from './api'
import { Plain, Small, SOFT, Trouble, useLoad } from './bits'
import css from './coworkers.module.css'

/** Names the speech program should spell right. */
export default function VoiceWords({ isAdmin }: { isAdmin: boolean }) {
  const { data, busy, error, act } = useLoad<{ words: Array<{ id: string; word: string; whole: boolean }> }>('voice/words')
  const [word, setWord] = useState('')
  const [whole, setWhole] = useState(false)
  return (
    <>
      <p className="text-sm text-[color:var(--soft)]">Forge knows your projects, clients and colleagues. Add other names here, so they are spelled right when you speak.</p>
      <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void act(() => api('voice/words', { word: word.trim(), whole })).then((ok) => { if (ok) setWord('') }) }}>
        <label className={cn(css.label, 'min-w-48 flex-1')}>Name or word<input required minLength={2} maxLength={60} className={css.field} value={word} onChange={(e) => setWord(e.target.value)} /></label>
        <button type="submit" className={cn(css.pill, css.solid)} disabled={busy || word.trim().length < 2}>Add</button>
        {isAdmin && <label className="flex w-full items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={whole} onChange={(e) => setWhole(e.target.checked)} />For the whole company</label>}
      </form>
      <Trouble words={error} />
      <ul className="mt-3">{data?.words.map((w) => <li key={w.id} className="flex items-center gap-3 border-b border-[color:var(--line)] py-2.5"><span className="min-w-0 flex-1 break-words"><Plain text={w.word} />{w.whole && <span className={SOFT}> · Company</span>}</span>{(!w.whole || isAdmin) && <Small off={busy} label={`Remove ${w.word}`} onClick={() => void act(() => api('voice/words', { drop: w.id }))}>Remove</Small>}</li>)}</ul>
    </>
  )
}
