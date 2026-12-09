// Registry status 'model' (9 Dec 2026): a model text (BIS SP 73:2023 and its
// state copies, the TCPO Model Building Bye-Laws) is never a family's edition
// in force, the admin may set it once the SQL is applied, and the SQL allows it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { registryPayloads, type RegistryRow } from '../../lib/registry/payload'
import { DOC_STATUSES, VERSIONED_STATUSES, parseFilters, validatePatch, type DocValues } from '../../lib/registry/review'

const row = (id: string, over: Partial<RegistryRow>): RegistryRow => ({
  id, server: 'WD', path: `/b/${id}.pdf`, fileName: `${id}.pdf`, status: 'notified', familyId: null, supersedesId: null, amendsId: null,
  effectiveFrom: null, year: null, dateSource: null, reviewStatus: 'approved', ...over,
})

test('a model text is never the edition in force of its family', () => {
  const p = registryPayloads([
    row('model2023', { familyId: 'f', status: 'model', effectiveFrom: '2023-06-01', dateSource: 'title_page' }),
    row('state2017', { familyId: 'f', status: 'notified', effectiveFrom: '2017-03-07', dateSource: 'title_page' }),
  ])
  assert.equal(p.get('state2017')?.latestInFamily, true)
  assert.equal(p.get('model2023')?.latestInFamily, false)
  assert.equal(p.get('model2023')?.status, 'model')
})

test('copies of a model text: one stands for the group, the others carry copyOf', () => {
  const p = registryPayloads([
    row('master', { status: 'model', year: 2023, dateSource: 'title_page', indexedPassages: 900 }),
    row('statecopy', { status: 'model', year: 2023, dateSource: 'title_page', duplicateOfPath: '/b/master.pdf', indexedPassages: 900 }),
  ])
  assert.equal(p.get('master')?.copyOf, null)
  assert.equal(p.get('statecopy')?.copyOf, 'master')
})

test('model is a status the admin may set only with the later SQL; the SQL allows every status', () => {
  const d = { id: 'sp73', title: 'SP 73', jurisdictionState: null, jurisdictionCity: null, authority: 'BIS', docType: 'model_regulation', status: 'unknown', notificationNo: null, gazetteDate: null, effectiveFrom: null, effectiveTo: null, year: 2023, supersedesId: null, inheritsFromId: null, authoritativeLanguage: null, languages: [], reviewNote: null } as unknown as DocValues
  assert.equal(validatePatch({ status: 'model' }, d, ['familyId', 'dateSource', 'amendsId']).ok, true)
  assert.equal(validatePatch({ status: 'model' }, d, []).ok, false)
  assert.equal(parseFilters(new URLSearchParams('status=model')).status, 'model')
  const sql = readFileSync('prisma/manual/2026-12-09-rag-registry-model-status.sql', 'utf8')
  for (const s of [...DOC_STATUSES, ...VERSIONED_STATUSES]) assert.ok(sql.includes(`'${s}'`), s)
  assert.ok(readFileSync('prisma/manual/ORDER.txt', 'utf8').includes('2026-12-09-rag-registry-model-status.sql'))
})
