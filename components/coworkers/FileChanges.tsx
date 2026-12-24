import { useState } from 'react'

import type { FileChanges as Changes } from '@/lib/coworkers/step-result'

import { Plain, SOFT } from './bits'
import css from './coworkers.module.css'

const FIRST = 8
/** Old beside new, for a file that was changed in place. The words come from the file, so they are only text. */
export default function FileChanges({ changes: c }: { changes: Changes }) {
  const [all, setAll] = useState(false)
  const rows = all ? c.rows : c.rows.slice(0, FIRST)
  return (
    <div className={css.under}>
      {rows.length > 0 && (
        <div className="overflow-x-auto" role="region" aria-label="What was changed" tabIndex={0}>
          <table className={css.table}>
            <thead><tr><th scope="col">Where</th><th scope="col">Before</th><th scope="col">Now</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td className="text-[color:var(--soft)]"><Plain text={r.place} /></td><td>{r.was === '' ? <span className={SOFT}>empty</span> : <Plain text={r.was} />}</td><td className="font-medium">{r.now === '' ? <span className={SOFT}>taken out</span> : <Plain text={r.now} />}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {!all && c.rows.length > FIRST && <button type="button" className={`${css.text} mt-1 text-[13px]`} onClick={() => setAll(true)}>{c.rows.length - FIRST} more</button>}
      {(all || c.rows.length <= FIRST) && c.more > 0 && <p className={SOFT}>and {c.more} more in the file</p>}
      {c.open.length > 0 && <p className="mt-2 text-[13px]">Still empty: <Plain text={c.open.join(', ')} /></p>}
    </div>
  )
}
