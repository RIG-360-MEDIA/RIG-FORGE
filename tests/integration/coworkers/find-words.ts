import assert from 'node:assert/strict'

import type { TestDb } from './harness'

/** Every column of every coworker table that can hold words, asked from the database itself, and where the words stand. */
export async function findWords(t: TestDb, words: RegExp, skipTables: readonly string[] = []): Promise<string[]> {
  const cols = await t.q<{ t: string; c: string }>(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND (table_name LIKE 'Coworker%' OR table_name = 'Notification') AND (data_type IN ('text','character varying','json','jsonb','bytea') OR data_type = 'ARRAY')`)
  assert.ok(cols.length > 80, `${cols.length} columns looked at`)
  const out: string[] = []
  for (const { t: table, c } of cols.filter((x) => !skipTables.includes(x.t))) {
    const rows = await t.q<{ v: string }>(`SELECT ${c === 'bytes' ? `encode("${c}", 'escape')` : `"${c}"::text`} AS v FROM "${table}" WHERE "${c}" IS NOT NULL`)
    for (const r of rows) if (words.test(r.v)) out.push(`${table}.${c}: ${r.v.slice(0, 160)}`)
  }
  return out
}
