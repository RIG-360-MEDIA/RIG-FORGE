// The marks of the memory exam that a real model read, from the answers that exam-model.ts wrote. Asks nothing.
//   node --import tsx tests/coworkers-lab/memory/exam-model-marks.ts <answers.jsonl>
// "As it came": the words of the case stand in the answer. "In any letters": or the same words in Hindi or English letters.
// Of the cases put aside only the number is shown and whether the memory or the reader was wrong, never the words.
import { readFileSync } from 'node:fs'

import { CHANGED, NOTHING, PLAIN, TRAPS, type Case } from './exam-cases'
import { NOT_STORED, rightInAnyLetters, type Part } from './exam-rivals'

interface Sat { system: string; id: string; round: number; part: Part | 'trap'; ok: boolean | null; handed: boolean; answer: string; seconds: number }
const cases = new Map<string, Case>([...PLAIN, ...CHANGED, ...NOTHING, ...TRAPS].map((x) => [x.id, x]))
const sat = readFileSync(process.argv[2]!, 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Sat)
const fair = (s: Sat): boolean => s.part !== 'trap' && rightInAnyLetters(s.part, cases.get(s.id)!, s.answer)
const say = (s: string): void => { process.stdout.write(`${s}\n`) }
const columns: ReadonlyArray<(s: Sat) => boolean> = [...(['en', 'hi', 'hl'] as const).map((l) => (s: Sat) => s.part === 'plain' && cases.get(s.id)!.lang === l), (s) => s.part === 'changed', (s) => s.part === 'nothing']
const line = (list: readonly Sat[], ok: (s: Sat) => boolean): string => columns.map((c) => { const of = list.filter(c); return `${of.filter(ok).length}/${of.length}` }).join(' | ')

say('system, round | English | Hindi | Hindi in English letters | changed fact | nothing stored')
for (const system of new Set(sat.map((s) => s.system))) for (const round of new Set(sat.filter((s) => s.system === system).map((s) => s.round))) {
  const list = sat.filter((s) => s.system === system && s.round === round)
  say(`${system}, ${round + 1}, as it came | ${line(list, (s) => s.ok === true)}`)
  say(`${system}, ${round + 1}, in any letters | ${line(list, fair)}`)
}
say('\nour memory, each wrong one')
const ours = sat.filter((s) => s.system === 'our memory')
for (const id of new Set(ours.filter((s) => s.ok !== true).map((s) => s.id))) {
  const [x, all] = [cases.get(id)!, ours.filter((s) => s.id === id)]
  const [wrong, still] = [all.filter((s) => s.ok !== true), all.filter((s) => !fair(s))]
  const cause = all[0]!.part === 'trap' ? 'the memory handed over a note it should not' : !all[0]!.handed ? 'the memory did not choose rightly' : still.length === 0 ? all[0]!.part === 'nothing' ? 'right, only without its full stop' : 'right, only in other letters' : still.every((s) => s.answer.includes(NOT_STORED)) ? 'the note was there, the model said nothing is stored' : 'the note was there, the model said it in words that must be read by a person'
  say(`${id}${x.aside ? ' (put aside)' : ''}: wrong ${wrong.length} of ${all.length}, in any letters ${still.length}. ${cause}`)
  if (!x.aside) { say(`  ${x.c.join(' | ')}`); for (const s of new Set(wrong.map((w) => w.answer.replace(/\s+/g, ' ').slice(0, 300)))) say(`  → ${s}`) }
}
