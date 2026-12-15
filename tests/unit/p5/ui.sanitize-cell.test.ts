// S5.11 / gap A7 (HARD): a table cell never carries a non-same-origin link or image.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cellText, sanitizeCellParts } from '../../../lib/ui/p5/sanitize-cell'

test('non-same-origin link is dropped, its text kept', () => {
  const parts = sanitizeCellParts('see [the rule](https://evil.example/x?d=1) now')
  assert.ok(parts.every((p) => p.kind === 'text'))
  assert.equal(cellText('see [the rule](https://evil.example/x?d=1) now'), 'see the rule now')
})

test('non-same-origin image is dropped entirely', () => {
  const parts = sanitizeCellParts('12 m ![x](https://evil.example/p.png?d=secret)')
  assert.deepEqual(parts, [{ kind: 'text', text: '12 m ' }])
})

test('same-origin link and image are kept', () => {
  const parts = sanitizeCellParts('[doc](/api/nas/download?server=a&path=b) ![i](/img/a.png)')
  assert.deepEqual(parts.map((p) => p.kind), ['link', 'image'])
})

test('javascript:, data:, protocol-relative and backslash URLs are dropped', () => {
  for (const u of ['javascript:alert(1)', 'data:text/html,x', '//evil.example/a', '/\\evil.example', 'JaVaScRiPt:alert(1)']) {
    const parts = sanitizeCellParts(`[a](${u}) ![b](${u})`)
    assert.ok(parts.every((p) => p.kind === 'text'), u)
  }
})

test('bare URLs and HTML tags do not survive as text', () => {
  assert.equal(cellText('go https://evil.example/a?b=1 <img src=x onerror=1>ok'), 'go ok')
})
