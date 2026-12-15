'use client'

import { useState } from 'react'

interface Preview {
  folder: string; files: number; hidden: number; truncated: boolean; failedCount: number
  sheets: Array<{ number: string; title: string; revision: string; revisionDate: string | null; files: number; nasPath: string }>
  failed: Array<{ path: string; reason: string }>
  result?: { created: number; revisionsAdded: number; unchanged: number }
}

const REASON: Record<string, string> = {
  no_sheet_number: 'no sheet number in the name',
  no_title: 'number but no title',
  sequence_number_reused: 'same sequence number on different drawings',
  not_drawing_file: 'not a drawing file',
}

const input = 'bg-surface-raised border border-border-default rounded-card px-2 py-1 text-xs text-text-primary'
const btn = 'h-7 px-3 rounded-card border border-border-default text-[10px] font-mono uppercase tracking-widest text-text-secondary hover:text-text-primary disabled:opacity-40'

/**
 * Import sheets from the file names in a NAS folder (read from the search
 * index; folder access rules apply). Shows what parses and what does not
 * before anything is written.
 */
export default function DrawingImportPanel({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const [folder, setFolder] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(commit: boolean) {
    setBusy(true); setError(null)
    const r = await fetch(`/api/projects/${projectId}/drawings/import`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder, commit }),
    }).then((x) => x.json()).catch(() => null)
    setBusy(false)
    if (!r || r.error) { setError(r?.error ?? 'Could not read the folder'); return }
    setPreview(r.data)
    if (commit) onDone()
  }

  const reasons = (preview?.failed ?? []).reduce<Record<string, number>>((m, f) => ({ ...m, [f.reason]: (m[f.reason] ?? 0) + 1 }), {})
  return (
    <div className="border border-border-default rounded-card p-3 space-y-2 text-xs">
      <p className="text-text-secondary">Sheets are read from file names such as <span className="font-mono text-text-primary">A-101_R2_Ground Floor Plan.pdf</span> or Revit&apos;s <span className="font-mono text-text-primary">… - Sheet - A102 - FIRST FLOOR PLAN.pdf</span>. Most office files carry no sheet number; those are listed, not guessed.</p>
      <div className="flex gap-2">
        <input className={`${input} flex-1 font-mono`} value={folder} onChange={(e) => { setFolder(e.target.value); setPreview(null) }} placeholder="/01 ARCHITECTURE/04 RESIDENTIAL/Project name" />
        <button className={btn} disabled={busy || !folder.trim()} onClick={() => void run(false)}>{busy && !preview ? 'Reading' : 'Read folder'}</button>
      </div>
      {error && <p className="text-status-danger">{error}</p>}
      {preview && (
        <div className="space-y-2">
          <p className="text-text-primary">
            {preview.files} drawing file{preview.files === 1 ? '' : 's'} · <b>{preview.sheets.length}</b> sheet{preview.sheets.length === 1 ? '' : 's'} found · {preview.failedCount} not parsed
            {preview.hidden > 0 && <span className="text-text-muted"> · {preview.hidden} hidden by folder access</span>}
            {preview.truncated && <span className="text-status-warning"> · only the first 2000 files were read</span>}
          </p>
          {preview.sheets.length > 0 && (
            <ul className="max-h-48 overflow-auto font-mono text-[11px] divide-y divide-border-default">
              {preview.sheets.map((s) => (
                <li key={s.number} className="py-0.5 flex gap-3" title={s.nasPath}>
                  <span className="w-20 text-text-primary">{s.number}</span><span className="w-10">{s.revision}</span>
                  <span className="w-24 text-text-muted">{s.revisionDate ?? 'no date'}</span><span className="flex-1 font-sans truncate">{s.title}</span>
                  {s.files > 1 && <span className="text-text-muted">{s.files} files</span>}
                </li>
              ))}
            </ul>
          )}
          {preview.failedCount > 0 && (
            <details className="text-text-secondary">
              <summary className="cursor-pointer">{Object.entries(reasons).map(([k, n]) => `${n} ${REASON[k] ?? k}`).join(' · ')}</summary>
              <ul className="mt-1 max-h-32 overflow-auto font-mono text-[10px]">{preview.failed.map((f) => <li key={f.path} className="truncate" title={f.path}>{f.path.split('/').pop()}</li>)}</ul>
            </details>
          )}
          {preview.result
            ? <p className="text-text-primary">Imported: {preview.result.created} new sheet{preview.result.created === 1 ? '' : 's'}, {preview.result.revisionsAdded} new revision{preview.result.revisionsAdded === 1 ? '' : 's'}, {preview.result.unchanged} already in the register.</p>
            : preview.sheets.length > 0 && <button className={btn} disabled={busy} onClick={() => void run(true)}>{busy ? 'Importing' : `Import ${preview.sheets.length} sheet${preview.sheets.length === 1 ? '' : 's'}`}</button>}
        </div>
      )}
    </div>
  )
}
