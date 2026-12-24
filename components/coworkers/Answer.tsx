import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '@/components/ui/cn'

import { type AnswerParts, withMarks } from './answerParts'
import { Plain } from './bits'
import css from './coworkers.module.css'

const placeOf = (id: string, no: number): string => `source-${id}-${no}`
function goTo(id: string, no: number): void {
  const line = document.getElementById(placeOf(id, no))
  line?.scrollIntoView({ block: 'center' })
  line?.focus({ preventScroll: true })
}

/** The coworker's own words. A mark leads to its source. */
export function AnswerText({ id, parts }: { id: string; parts: AnswerParts }): ReactNode {
  return withMarks(parts.text, parts.sources.map((s) => s.no)).map((p, i) => ('text' in p ? <span key={i}>{p.text}</span> : <span key={i}>{p.marks.map((n) => <button key={n} type="button" className={css.mark} aria-label={`Source ${n}`} onClick={() => goTo(id, n)}>{n}</button>)}</span>))
}

const List = ({ name, lines }: { name: string; lines: readonly string[] }) => <ul aria-label={name} className="flex list-disc flex-col gap-1 pl-5">{lines.map((l, i) => <li key={i} className="break-words"><Plain text={l} /></li>)}</ul>

/** What the program found under an answer: what to look at yourself first, then the sources. */
export function UnderAnswer({ id, parts }: { id: string; parts: AnswerParts }) {
  const { sources, unsure, differ, unread, unreadSo, warning } = parts
  if (sources.length + unsure.length + differ.length + unread.length === 0 && !warning) return null
  return (
    <div className={css.under}>
      {warning && <div className={css.warn}><p className="flex gap-2"><TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /><span className="min-w-0 whitespace-pre-wrap break-words"><Plain text={warning} /></span></p></div>}
      {unsure.length > 0 && <div className={css.warn}><p className="font-medium">Please read this yourself</p><p>Forge is not sure that these say the same:</p><List name="Please read this yourself" lines={unsure} /></div>}
      {unread.length > 0 && <div className={css.warn}><p className="font-medium">Still open, not read</p><List name="Still open, not read" lines={unread} />{unreadSo && <p><Plain text={unreadSo} /></p>}</div>}
      {differ.length > 0 && (
        <div className="overflow-x-auto">
          <p className="font-medium text-[color:var(--ink)]">Different values came back</p>
          <table className={css.table}><tbody>{differ.map((d, i) => <tr key={i}><th scope="row"><Plain text={d.name} /></th>{d.values.map((v, n) => <td key={n}><Plain text={v} /></td>)}</tr>)}</tbody></table>
        </div>
      )}
      {sources.length > 0 && (
        <details open={sources.length <= 4}>
          <summary className={cn(css.fold, '-ml-2')}>{sources.length === 1 ? '1 source' : `${sources.length} sources`}</summary>
          <ol aria-label="Sources" className="flex flex-col gap-1.5 pt-1.5">
            {sources.map((s) => (
              <li key={s.no} id={placeOf(id, s.no)} tabIndex={-1} className={css.source}>
                <span className={css.mark} aria-hidden="true">{s.no}</span>
                <span className="min-w-0 break-words"><Plain text={s.words} />{s.address && <a href={s.address} target="_blank" rel="noopener noreferrer nofollow" className="block break-all underline underline-offset-2">{s.address}</a>}{s.note && <span className="block text-[color:var(--faint)]">{s.note}</span>}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  )
}
