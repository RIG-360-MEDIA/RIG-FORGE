// Gap A7: model and user text must never load outside images or open unknown links.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { isAllowedImage, isAllowedLink, isSameOriginPath } from '../../lib/security/safe-url'

test('A7: same-origin paths only, not protocol-relative or backslash tricks', () => {
  assert.equal(isSameOriginPath('/dashboard/source?c=x'), true)
  assert.equal(isSameOriginPath('//evil.example/x.png'), false)
  assert.equal(isSameOriginPath('/\\evil.example/x.png'), false)
  assert.equal(isSameOriginPath('https://evil.example/'), false)
})

test('A7: exfiltration images are never loaded', () => {
  for (const url of [
    'https://evil.example/p.png?d=SECRET',
    'http://evil.example/p.png',
    '//evil.example/p.png',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'javascript:alert(1)',
    '',
    undefined,
    null,
  ]) {
    assert.equal(isAllowedImage(url as string), false, String(url))
  }
  assert.equal(isAllowedImage('/api/chat/media/messages/c1/a.png'), true)
})

test('A7: links clickable only for this site and the allow-list', () => {
  assert.equal(isAllowedLink('/dashboard/source?c=bylaws&s=a&p=b&i=1&k=q'), true)
  assert.equal(isAllowedLink('https://github.com/org/repo/issues/1'), true)
  assert.equal(isAllowedLink('https://drive.google.com/file/d/1'), true)
  assert.equal(isAllowedLink('https://evil.example/?d=SECRET'), false)
  assert.equal(isAllowedLink('https://github.com.evil.example/'), false)
  assert.equal(isAllowedLink('https://user:pass@github.com/'), false)
  assert.equal(isAllowedLink('http://github.com/'), false)
  assert.equal(isAllowedLink('javascript:alert(1)'), false)
  assert.equal(isAllowedLink('mailto:a@b.c'), false)
})
