import { ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { BookLine, PartRow } from '@/lib/coworkers/library'

import { api, sendFile, type Choices, type Sent } from './api'
import { LINE, Plain, Small, SOFT, Trouble, useLoad, useShowOnce } from './bits'
import css from './coworkers.module.css'

type Book = Sent<BookLine>
const AGAIN_MS = 6000
const TYPES = '.pdf,.docx,.pptx,.txt,.md'
interface Form { fileId: string; file: string; name: string; useWhen: string; firm: boolean; modelId: string }

const stateOf = (b: Book): string => ({ reading: b.chapters > 0 ? `Reading: ${b.learned} of ${b.chapters} parts` : 'Reading', check: 'Read. Waits for a yes', 'in-use': 'In use', off: 'Put away', stuck: 'Reading stopped' })[b.state]

/** What was learned from each chapter, with the page it stands on. */
function Inside({ id, realPages }: { id: string; realPages?: boolean }) {
  const { data, error } = useLoad<{ realPages: boolean; parts: PartRow[] }>(`books?id=${encodeURIComponent(id)}`)
  const page = (data?.realPages ?? realPages) ? 'page' : 'part'
  if (!data) return error ? <Trouble words={error} /> : <p role="status" className={SOFT}>Opening</p>
  return (
    <ol className="flex flex-col gap-3 pt-2 text-sm">
      {data.parts.map((p) => <li key={p.no}><h4 className="break-words font-medium"><Plain text={p.chapter} />{p.pieces > 1 && ` (${p.piece} of ${p.pieces})`}</h4>{p.state === 'skipped' ? <p className={SOFT}>Not learned. Read this chapter yourself.</p> : p.state === 'open' ? <p className={SOFT}>Not read yet.</p> : <ul className="list-disc pl-5 text-[color:var(--soft)]">{p.points.map((x, i) => <li key={i} className="break-words"><Plain text={x.say} /> <span className="text-[color:var(--faint)]">({page} {x.page})</span></li>)}</ul>}</li>)}
    </ol>
  )
}

/** Documents coworkers learned, such as a standard or a bylaw. Nobody uses one before the yes. */
export default function Books({ models, isAdmin, first }: { models: Choices['models']; isAdmin: boolean; first?: string }) {
  const { data, busy, error, load, act } = useLoad<{ books: Book[] }>('books')
  const [form, setForm] = useState<Form | null>(null)
  const [open, setOpen] = useState<string | null>(first ?? null)
  const reads = data?.books.some((b) => b.state === 'reading') ?? false
  useEffect(() => { if (!reads) return; const t = setInterval(() => { if (!document.hidden) void load().catch(() => {}) }, AGAIN_MS); return () => clearInterval(t) }, [reads, load])
  useShowOnce(first, data !== null)
  const change = (id: string, what: 'use' | 'off' | 'remove' | 'go-on') => void act(() => api('books', { what, id }))
  const pick = (f: File | undefined) => { if (f) void act(async () => { const got = await sendFile(f); setForm({ fileId: got.id, file: got.name, name: got.name.replace(/\.[^.]+$/, ''), useWhen: '', firm: false, modelId: models[0]?.id ?? '' }) }) }
  const learn = async (f: Form) => { if (await act(() => api('books', { what: 'learn', fileId: f.fileId, name: f.name, useWhen: f.useWhen, scope: f.firm ? 'firm' : 'me', modelId: f.modelId }))) setForm(null) }
  return (
    <>
      <p className="mt-3 text-sm text-[color:var(--soft)]">Standards, bylaws and handbooks your coworkers have read. An answer from one names the page.</p>
      <Trouble words={error} />
      {!form && models.length > 0 && <label className={cn(css.pill, 'mt-5 cursor-pointer', busy && 'opacity-50')}>Teach them a document<input type="file" accept={TYPES} disabled={busy} className="sr-only" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} /></label>}
      {form && (
        <form aria-label="Teach them a document" className={cn(css.card, css.wide, 'mt-5 flex flex-col gap-3')} onSubmit={(e) => { e.preventDefault(); void learn(form) }}>
          <p className="break-words text-sm text-[color:var(--soft)]"><Plain text={form.file} /></p>
          <label className={css.label}>Name<input autoFocus required maxLength={200} className={css.field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className={css.label}>When should they look in it?<input required maxLength={500} className={css.field} value={form.useWhen} placeholder="Questions about stairs, ramps and exits" onChange={(e) => setForm({ ...form, useWhen: e.target.value })} /></label>
          {models.length > 1 && <label className={css.label}>Read by<select className={css.field} value={form.modelId} onChange={(e) => setForm({ ...form, modelId: e.target.value })}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
          {isAdmin && <label className="flex items-center gap-3 text-sm"><input type="checkbox" role="switch" className={css.switch} checked={form.firm} onChange={(e) => setForm({ ...form, firm: e.target.checked })} />For the whole company</label>}
          <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Read it</button><button type="button" className={css.pill} onClick={() => setForm(null)}>Cancel</button></span>
        </form>
      )}
      <ul className="mt-3">
        {data?.books.map((b) => (
          <li key={b.id} id={`at-${b.id}`} className={LINE}>
            <h3 className="break-words font-semibold"><Plain text={b.name} /></h3>
            <p className="text-sm text-[color:var(--soft)]"><Plain text={b.useWhen} />{b.scope === 'firm' && ' · Company'}</p>
            <p className={cn('text-[13px]', b.state === 'check' || b.state === 'stuck' ? 'font-medium' : 'text-[color:var(--soft)]')}>{stateOf(b)}{b.skipped > 0 && b.state !== 'reading' && ` · ${b.skipped} ${b.skipped === 1 ? 'part was' : 'parts were'} not learned`}</p>
            {b.mayDecide && b.state === 'check' && <button type="button" className={cn(css.pill, css.solid, 'my-2')} disabled={busy} onClick={() => change(b.id, 'use')}>Use it</button>}
            <span className="flex flex-wrap items-center gap-x-4 text-[13px]">
              {b.state !== 'reading' && <button type="button" className={cn(css.text, 'inline-flex items-center gap-1')} aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>What was learned<ChevronRight size={13} aria-hidden="true" /></button>}
              {b.mayDecide && b.state === 'in-use' && <Small off={busy} label={`Put away ${b.name}`} onClick={() => change(b.id, 'off')}>Put away</Small>}
              {b.mayDecide && b.state === 'off' && <Small off={busy} label={`Use ${b.name} again`} onClick={() => change(b.id, 'use')}>Use it again</Small>}
              {b.mayDecide && (b.state === 'stuck' || (b.state === 'check' && b.skipped > 0)) && <Small off={busy} label={`Read on in ${b.name}`} onClick={() => change(b.id, 'go-on')}>{b.state === 'stuck' ? 'Read on' : 'Try the missing parts again'}</Small>}
              {b.mayDecide && <Small off={busy} label={`Delete ${b.name}`} sure={`Delete "${b.name}" for good?`} onClick={() => change(b.id, 'remove')}>Delete</Small>}
            </span>
            {open === b.id && b.state !== 'reading' && <Inside id={b.id} />}
          </li>
        ))}
      </ul>
      {data?.books.length === 0 && !form && <p className="mt-4 text-[color:var(--soft)]">Nothing here yet.</p>}
    </>
  )
}
