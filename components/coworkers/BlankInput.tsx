import type { Blank } from '@/lib/coworkers/blanks'

import css from './coworkers.module.css'

interface BlankInputProps { field?: Pick<Blank, 'kind' | 'choices' | 'value'>; value: string; onChange: (v: string) => void; name?: string; required?: boolean; readOnly?: boolean; hint?: string }

/** One blank of a skill: a choice, a day, or words. What stands there already may be left as it is. */
export default function BlankInput({ field, value, onChange, name, required = true, readOnly, hint }: BlankInputProps) {
  const must = required && !field?.value
  if (field?.kind === 'choice' && field.choices.length > 0 && !readOnly) {
    return <select aria-label={name} required={must} className={css.field} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{field.value ? `${field.value} (as usual)` : 'Choose one'}</option>{field.choices.map((c) => <option key={c} value={c}>{c}</option>)}</select>
  }
  const day = field?.kind === 'date' && !readOnly && !field.value
  return <input aria-label={name} type={day ? 'date' : 'text'} inputMode={field?.kind === 'number' || field?.kind === 'amount' ? 'decimal' : undefined} required={must} maxLength={300} readOnly={readOnly} className={css.field} value={value} placeholder={field?.value ?? hint ?? (field?.kind === 'amount' ? '₹' : '')} onChange={(e) => onChange(e.target.value)} />
}
