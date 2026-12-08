// Client brief step 5: the tab's document list is newest first, superseded marked.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { documentEntries } from '../../lib/rag/document-list'
import { versionIndexFrom } from '../../lib/rag/versions'
import { documentDateText } from '../../components/workspace/BylawsDocumentList'

test('newest first; undated last; superseded marked; "latest" only in a family of two or more', () => {
  const index = versionIndexFrom([
    { path: '/a/2011.pdf', fileName: '2011.pdf', docId: 'a', familyId: 'f', status: 'superseded', effectiveFrom: '2011-04-12', superseded: true, supersededByName: '2025.pdf', latestInFamily: false, dateSource: 'title_page' },
    { path: '/a/2025.pdf', fileName: '2025.pdf', docId: 'b', familyId: 'f', status: 'notified', effectiveFrom: '2025-04-01', superseded: false, latestInFamily: true, dateSource: 'title_page' },
    { path: '/a/alone.pdf', fileName: 'alone.pdf', docId: 'c', familyId: 'c', status: 'unknown', year: 2019, latestInFamily: true, dateSource: 'file_name_estimated' },
  ])
  const list = documentEntries(['/a/2011.pdf', '/a/undated.pdf', '/a/alone.pdf', '/a/2025.pdf', '/a/named2016.pdf'], index, new Map([['/a/named2016.pdf', 2016]]))
  assert.deepEqual(list.map((d) => d.fileName), ['2025.pdf', 'alone.pdf', 'named2016.pdf', '2011.pdf', 'undated.pdf'])
  assert.equal(list[0]!.latest, true)
  assert.equal(list[1]!.latest, false)
  assert.equal(list[3]!.superseded, true)
  assert.equal(list[3]!.supersededBy, '2025.pdf')
  assert.equal(list[2]!.estimated, true) // a year from the name, no registry
  assert.equal(documentDateText(list[0]!), '01 Apr 2025')
  assert.equal(documentDateText(list[1]!), '2019 (estimated)')
  assert.equal(documentDateText(list[4]!), 'date not known')
})
