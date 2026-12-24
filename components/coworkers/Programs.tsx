'use client'

import { useState } from 'react'

import type { Programs as Server } from '@/lib/coworkers/programs'

import css from './admin.module.css'
import { ask, Fold, Head, Opening, Problem, Quiet, Row, Sure, useDo, useLoad, type Text } from './admin-bits'

type View = Text<Awaited<ReturnType<Server['list']>>>
const EMPTY = { name: '', path: '', signer: '', drawn: false }

/** Windows programs of this company that coworkers may use, once a person ticks them on their own PC. */
export default function Programs() {
  const { data, error, load } = useLoad<View>('programs')
  const { busy, error: failed, run, calm } = useDo(load)
  const [form, setForm] = useState(EMPTY)
  if (!data) return <Opening error={error} />
  const set = (part: Partial<typeof EMPTY>): void => { calm(); setForm((f) => ({ ...f, ...part })) }
  const ready = [form.name, form.path, form.signer].every((x) => x.trim() !== '')
  return (
    <>
      <Head>Windows programs</Head>
      <Quiet>Word, Excel and PowerPoint are there already. A program you add here can then be ticked in Forge Helper on each PC. Until a person ticks it, no coworker sees it there.</Quiet>
      {data.programs.length === 0 ? <p role="status" className="mt-3">No other programs yet.</p> : (
        <ul aria-label="Programs" className="mt-2">
          {data.programs.map((p) => (
            <Row key={p.id} name={p.name} says={<>{p.path}<br />Signed by {p.signer}{p.drawn && '. May be pressed at places in its picture, with your yes each time'}</>}>
              {data.isAdmin && <Sure name="Take away" sure={`Coworkers can no longer use ${p.name}, from now on and on every PC.`} yes="Take it away" busy={busy} danger onYes={() => void run(() => ask('programs', { what: 'remove', id: p.id }))} />}
            </Row>
          ))}
        </ul>
      )}
      {data.isAdmin && (
        <Fold name="Add a program" open={data.programs.length === 0}>
          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void run(() => ask('programs', { what: 'add', ...form })).then((ok) => { if (ok) setForm(EMPTY) }) }}>
            <label className={css.label}>Name
              <input className={css.field} value={form.name} maxLength={60} placeholder="Name of the program" onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className={css.label}>Where it is on the PC
              <input className={css.field} value={form.path} maxLength={260} spellCheck={false} placeholder="C:\Program Files\…\….exe" onChange={(e) => set({ path: e.target.value })} />
            </label>
            <label className={css.label}>Who signed it
              <input className={css.field} value={form.signer} maxLength={120} spellCheck={false} onChange={(e) => set({ signer: e.target.value })} />
            </label>
            <Quiet>On a PC that has it, right-click the .exe file, choose Properties, then Digital Signatures. Copy the name of the signer exactly. A program without a signature cannot be added.</Quiet>
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-1" checked={form.drawn} onChange={(e) => set({ drawn: e.target.checked })} />
              <span>It draws its own screen, like a drawing program<span className="block text-[13px] text-[color:var(--soft)]">A coworker may then ask to press a place in its picture. The person sees the place and says yes each time.</span></span>
            </label>
            <div><button type="submit" className={`${css.pill} ${css.solid}`} disabled={busy || !ready}>Add</button></div>
          </form>
        </Fold>
      )}
      <Problem words={failed} />
    </>
  )
}
