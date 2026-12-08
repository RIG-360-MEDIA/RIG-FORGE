// Gold set files (eval/data/*.jsonl) stay valid as architects add items (S0.9, G1).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const schema = JSON.parse(readFileSync(join('eval', 'schema.json'), 'utf8')) as {
  required: string[]
  properties: Record<string, { enum?: string[]; pattern?: string }>
  allOf: Array<{ if: { properties: { type: { const: string } } }; then: { required: string[] } }>
}

const MASKABLE = /\b[2-9]\d{3}[ .-]?\d{4}[ .-]?\d{4}\b|\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b/

function check(item: Record<string, unknown>, where: string): string[] {
  const errs: string[] = []
  for (const k of schema.required) if (item[k] === undefined) errs.push(`${where}: missing ${k}`)
  for (const k of Object.keys(item)) if (!(k in schema.properties)) errs.push(`${where}: unknown field ${k}`)
  for (const k of ['type', 'language', 'expected_behaviour', 'expected_route', 'split'] as const) {
    const allowed = schema.properties[k]?.enum
    if (item[k] !== undefined && allowed && !allowed.includes(String(item[k]))) errs.push(`${where}: ${k} "${String(item[k])}" not allowed`)
  }
  const idPattern = schema.properties.id?.pattern
  if (idPattern && typeof item.id === 'string' && !new RegExp(idPattern).test(item.id)) errs.push(`${where}: bad id ${item.id}`)
  for (const rule of schema.allOf) {
    if (item.type === rule.if.properties.type.const) {
      for (const k of rule.then.required) if (item[k] === undefined) errs.push(`${where}: ${String(item.type)} item needs ${k}`)
    }
  }
  // Guideline section 6: no identity numbers in items.
  if (MASKABLE.test(JSON.stringify(item))) errs.push(`${where}: looks like an Aadhaar or PAN number`)
  return errs
}

test('gold set: every item in eval/data is valid and ids are unique', () => {
  const files = readdirSync(join('eval', 'data')).filter((f) => f.endsWith('.jsonl'))
  assert.ok(files.includes('TEMPLATE.jsonl'))
  const ids = new Set<string>()
  const errs: string[] = []
  for (const f of files) {
    readFileSync(join('eval', 'data', f), 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return
      const where = `${f}:${i + 1}`
      let item: Record<string, unknown>
      try { item = JSON.parse(line) } catch { errs.push(`${where}: not JSON`); return }
      errs.push(...check(item, where))
      const id = String(item.id)
      if (ids.has(id)) errs.push(`${where}: duplicate id ${id}`)
      ids.add(id)
    })
  }
  assert.deepEqual(errs, [])
})
