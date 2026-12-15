// RT-B-14 (#49): the Field review tab errors until RagFieldValue exists, so it
// is shown only with NEXT_PUBLIC_REGISTRY_FIELD_REVIEW (default off); and the
// bylaws hot path loads the registry view with a static import, not a dynamic
// one that could fail every retrieve.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { fieldReviewTabOn, knowledgeTabKeys } from '../../lib/registry/field-review-flag'

test('Field review tab: hidden by default, shown with the flag (1/true)', () => {
  assert.equal(fieldReviewTabOn(undefined), false)
  assert.equal(fieldReviewTabOn(''), false)
  assert.equal(fieldReviewTabOn('0'), false)
  assert.equal(fieldReviewTabOn('1'), true)
  assert.equal(fieldReviewTabOn('true'), true)
  assert.deepEqual(knowledgeTabKeys(['registry', 'fields', 'rules'], false), ['registry', 'rules'])
  assert.deepEqual(knowledgeTabKeys(['registry', 'fields', 'rules'], true), ['registry', 'fields', 'rules'])
})

test('answer.ts imports the registry query view statically', () => {
  const src = readFileSync(join('lib', 'rag', 'answer.ts'), 'utf8')
  assert.doesNotMatch(src, /import\(\s*['"]@\/lib\/registry\/query-view['"]\s*\)/)
  assert.match(src, /^import \{[^}]*registryQueryView[^}]*\} from '@\/lib\/registry\/query-view'/m)
})
