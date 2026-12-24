import type { Blank } from '@/lib/coworkers/blanks'

import BlankInput from './BlankInput'
import css from './coworkers.module.css'

/** What a skill asks for before it can begin. */
export default function SkillBlanks({ fields, values, onChange }: { fields: readonly Blank[]; values: Readonly<Record<string, string>>; onChange: (v: Record<string, string>) => void }) {
  if (fields.length === 0) return null
  return <div role="group" aria-label="For this skill" className="flex flex-wrap gap-3 pb-3">{fields.map((b) => <label key={b.name} className={`${css.label} flex-1 basis-48`}>{b.name.charAt(0).toUpperCase() + b.name.slice(1)}<BlankInput field={b} value={values[b.name] ?? ''} onChange={(v) => onChange({ ...values, [b.name]: v })} /></label>)}</div>
}
/** Only what was filled in is sent: an empty one with a usual value keeps that value. */
export const filledIn = (values: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''))
export const stillOpen = (fields: readonly Blank[], values: Readonly<Record<string, string>>): boolean => fields.some((b) => !b.value && !values[b.name]?.trim())
