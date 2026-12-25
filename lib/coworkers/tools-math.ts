/** Sums done by code, not by the model (T28). Its own small reader: nothing here can run anything. */
import { z } from 'zod'

import { list, N, T } from './gives'
import { defineAction, NotDoneError, type ToolDef } from './tools'

const TOKEN = /\s*(?:(\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)|(sqrt|round|floor|ceil)|([-+*/^()%×÷]))/y
const SAME: Record<string, string> = { '×': '*', '÷': '/' }
const FN: Record<string, (n: number) => number> = { sqrt: Math.sqrt, round: Math.round, floor: Math.floor, ceil: Math.ceil }

/** + - * / ^ and brackets in the usual order. `%` right after a number means "out of a hundred". */
export function workOut(sum: string): number {
  const parts: string[] = []
  TOKEN.lastIndex = 0
  const text = sum.trim()
  while (TOKEN.lastIndex < text.length) {
    const from = TOKEN.lastIndex
    const m = TOKEN.exec(text)
    if (!m) throw new NotDoneError(`cannot-read-the-sum at "${text.slice(from, from + 10).trim()}"`)
    parts.push(m[1]?.replace(/,/g, '') ?? m[2] ?? SAME[m[3]!] ?? m[3]!)
  }
  let at = 0
  const take = (...what: string[]): string | null => (what.includes(parts[at] ?? '') ? parts[at++]! : null)
  const bracket = (): number => {
    const v = plus()
    if (!take(')')) throw new NotDoneError('a-bracket-is-not-closed')
    return v
  }
  const one = (): number => {
    const p = parts[at++]
    if (p === '(') return bracket()
    if (p && FN[p]) {
      if (!take('(')) throw new NotDoneError(`${p}-needs-brackets`)
      return FN[p](bracket())
    }
    const n = p === undefined || !/^[\d.]/.test(p) ? NaN : Number(p)
    if (Number.isNaN(n)) throw new NotDoneError('the-sum-is-not-complete')
    return n
  }
  const percent = (): number => { let v = one(); while (take('%')) v /= 100; return v }
  const power = (): number => { const v = percent(); return take('^') ? v ** sign() : v }
  const sign = (): number => (take('-') ? -sign() : take('+') ? sign() : power())
  const times = (): number => { let v = sign(); for (let o = take('*', '/'); o; o = take('*', '/')) v = o === '*' ? v * sign() : v / sign(); return v }
  const plus = (): number => { let v = times(); for (let o = take('+', '-'); o; o = take('+', '-')) v = o === '+' ? v + times() : v - times(); return v }
  const v = plus()
  if (at < parts.length) throw new NotDoneError(`cannot-read-the-sum at "${parts[at]}"`)
  if (!Number.isFinite(v)) throw new NotDoneError('no-answer-to-that-sum')
  // 0.1 + 0.2 is 0.3 to a person.
  return Number(v.toPrecision(12))
}

export const mathTools = (): ToolDef[] => [{
  id: 'math', name: 'Sums', about: 'add up and work out figures',
  actions: {
    sum: defineAction({
      returns: list({ sum: T, answer: N }),
      risk: 'R', describe: 'Work out sums exactly, such as 0.6 * 1,200 or (45 - 3 - 3) * 28. Use + - * / ^ ( ) % sqrt() round(). No units and no words.',
      args: z.strictObject({ sums: z.array(z.string().min(1).max(500)).min(1).max(50) }), summary: () => 'Work out a sum',
      // Nothing new comes in with a sum: it is made only of what the job already holds, so the job stays as private as it was.
      run: async (a) => ({ result: a.sums.map((sum) => ({ sum, answer: workOut(sum) })), label: 'public', outsideText: false }),
    }),
  },
}]
