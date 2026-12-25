/** A register as a sheet. Each column stays what it is: a tender number keeps its zeros, money is a figure Excel can add up. */
import type { LiveRow } from './register-find'
import { shown, type Column } from './register-values'
import { LAKH } from './table-book'

export type SheetCell = string | number | null | { number: number; style: string }
export interface RegisterSheet { name: string; rows: SheetCell[][] }

/** Excel wants a name of at most 31 letters without a few signs. */
export const sheetNameOf = (name: string): string => name.replace(/[:\\/?*[\]']/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31).trim() || 'Register'

export function sheetOf(name: string, columns: readonly Column[], ks: readonly number[], rows: readonly LiveRow[]): RegisterSheet {
  const closed = rows.some((r) => r.state === 'closed')
  const cell = (r: LiveRow, k: number): SheetCell => {
    const v = r.cells[k] ?? null
    if (typeof v === 'number') return columns[k]!.kind === 'money' ? { number: v, style: LAKH } : v
    const s = shown(columns[k]!.kind, v)
    return s === null ? null : String(s)
  }
  return { name: sheetNameOf(name), rows: [[...ks.map((k) => columns[k]!.name), ...(closed ? ['Open or closed'] : [])], ...rows.map((r) => [...ks.map((k) => cell(r, k)), ...(closed ? [r.state] : [])])] }
}
