import css from './coworkers.module.css'

/** What a skill asks for before it can begin. */
export default function SkillBlanks({ blanks, values, onChange }: { blanks: readonly string[]; values: Readonly<Record<string, string>>; onChange: (v: Record<string, string>) => void }) {
  if (blanks.length === 0) return null
  return <div role="group" aria-label="For this skill" className="flex flex-wrap gap-3 pb-3">{blanks.map((b) => <label key={b} className={`${css.label} flex-1 basis-48`}>{b.charAt(0).toUpperCase() + b.slice(1)}<input required maxLength={300} className={css.field} value={values[b] ?? ''} onChange={(e) => onChange({ ...values, [b]: e.target.value })} /></label>)}</div>
}
