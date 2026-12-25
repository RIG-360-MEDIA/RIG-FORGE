import { useState } from 'react'

import { cn } from '@/components/ui/cn'
import type { RepeatForm } from '@/lib/coworkers/repeat-job'

import { api, sendFile } from './api'
import BlankInput from './BlankInput'
import { Plain, Trouble, useAct, useLoad } from './bits'
import css from './coworkers.module.css'

type Kind = RepeatForm['values'][number]['kind']
const KIND: Record<Kind, string> = { project: 'Project', person: 'Person', name: 'Name', date: 'Date', amount: 'Amount', number: 'Number', address: 'Address', words: 'Words', blank: 'For the skill' }
const TYPES = '.pdf,.docx,.xlsx,.pptx,.txt,.csv,.md,.json,.xml,.png,.jpg,.jpeg'

/** A good job once more, with new values. Every word that belonged to the first time is asked for; nothing is taken over quietly. */
export default function AgainForm({ jobId, projects, onJob, onClose }: { jobId: string; projects: Array<{ id: string; name: string }>; onJob: (id: string) => void; onClose: () => void }) {
  const at = `jobs/${encodeURIComponent(jobId)}/again`
  const { data: form, error: notThere } = useLoad<RepeatForm>(`${at}?form=1`)
  const [now, setNow] = useState<Record<string, string>>({})
  const [more, setMore] = useState({ was: '', now: '' })
  const [project, setProject] = useState<string | null>(null)
  const [files, setFiles] = useState<Array<{ id: string; name: string }>>([])
  const { busy, error, act } = useAct(() => {})
  if (!form) return <><Trouble words={notThere} />{!notThere && <p role="status" className="mt-3 text-sm text-[color:var(--soft)]">Opening</p>}</>
  const add = (list: FileList | null) => { if (list) void act(async () => { for (const f of [...list]) { const got = await sendFile(f); setFiles((all) => [...all, got]) } }) }
  const start = () => void act(async () => onJob((await api<{ id: string }>(at, {
    what: 'repeat', projectId: (project ?? form.projectId ?? '') || null, files: files.map((f) => f.id),
    values: [...form.values.map((v) => ({ was: v.was, now: now[v.was] ?? '' })), ...(more.was.trim() && more.now.trim() ? [{ was: more.was.trim(), now: more.now.trim() }] : [])],
  })).id))
  return (
    <form aria-label="Do this again" className={cn(css.card, css.come, 'mt-3 flex flex-col gap-3.5')} onSubmit={(e) => { e.preventDefault(); start() }}>
      <div><h2 className="font-semibold">Do this again</h2><p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-[color:var(--soft)]"><Plain text={form.goal} /></p>{form.skill && <p className="text-[13px] text-[color:var(--soft)]">Skill: <Plain text={form.skill} /></p>}</div>
      {form.values.map((v, i) => {
        const same = v.kind !== 'blank' && now[v.was] === v.was
        return (
          <div key={`${v.kind}:${v.was}`} className="flex flex-wrap items-end gap-x-3 gap-y-1.5">
            <label className={cn(css.label, 'flex-1 basis-52')}><span>{KIND[v.kind]}: <span className="text-[color:var(--ink)]"><Plain text={v.was} /></span></span><BlankInput field={form.fields[i]} readOnly={same} value={now[v.was] ?? ''} hint={v.kind === 'blank' ? '' : 'What is it this time?'} onChange={(x) => setNow({ ...now, [v.was]: x })} /></label>
            {v.kind !== 'blank' && <label className="flex min-h-[42px] items-center gap-2 text-sm"><input type="checkbox" className={css.box2} style={{ marginTop: 0 }} aria-label={`${v.was}: the same`} checked={same} onChange={(e) => setNow({ ...now, [v.was]: e.target.checked ? v.was : '' })} />The same</label>}
          </div>
        )
      })}
      <fieldset className="flex flex-wrap gap-3"><legend className="pb-1 text-[13px] text-[color:var(--soft)]">Is there another name or word that must change?</legend>
        <input aria-label="The old word" placeholder="The old word" maxLength={500} className={cn(css.field, 'flex-1 basis-40')} value={more.was} onChange={(e) => setMore({ ...more, was: e.target.value })} />
        <input aria-label="The new word" placeholder="The new word" maxLength={500} className={cn(css.field, 'flex-1 basis-40')} value={more.now} onChange={(e) => setMore({ ...more, now: e.target.value })} />
      </fieldset>
      {(form.projectId || projects.length > 0) && <label className={css.label}>Project<select className={css.field} value={project ?? form.projectId ?? ''} onChange={(e) => setProject(e.target.value)}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {form.files > 0 && (
        <div className="text-sm"><p>{form.files === 1 ? 'You gave one file then. It is not used again.' : `You gave ${form.files} files then. They are not used again.`} Add the new ones:</p>
          <label className={cn(css.pill, 'mt-2 cursor-pointer')}>Add files<input type="file" multiple accept={TYPES} className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = '' }} /></label>
          {files.map((f) => <p key={f.id} className="mt-1 break-words"><Plain text={f.name} /> <button type="button" className={css.text} onClick={() => setFiles(files.filter((x) => x.id !== f.id))}>Remove</button></p>)}
        </div>
      )}
      <Trouble words={error} />
      <span className="flex gap-2"><button type="submit" className={cn(css.pill, css.solid)} disabled={busy}>Start</button><button type="button" className={css.pill} onClick={onClose}>Cancel</button></span>
    </form>
  )
}
