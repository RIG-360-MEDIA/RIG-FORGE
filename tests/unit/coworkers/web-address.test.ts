import assert from 'node:assert/strict'
import test from 'node:test'
import { andShorter } from '../../../lib/coworkers/web-address'

const known = (...given: string[]) => new Set(andShorter(given))

test('an address a search gave with http is known with https, and with or without www', () => {
  const k = known('http://fire.example.gov.in/noc/faq?lang=en')
  for (const a of ['https://fire.example.gov.in/noc/faq', 'https://fire.example.gov.in/noc/faq?lang=en', 'https://www.fire.example.gov.in/noc/faq']) assert.ok(k.has(a), a)
  assert.ok(known('https://www.example.com/a').has('https://example.com/a'))
})

test('nothing else becomes known: not another page, word, site or port, and never the unsafe line', () => {
  const k = known('https://example.com/a?x=1')
  for (const a of ['https://example.com/', 'https://example.com/a/b', 'https://example.com/a?x=2', 'https://m.example.com/a', 'https://example.com:8443/a', 'http://example.com/a', 'http://www.example.com/a']) assert.ok(!k.has(a), a)
  // A name or a port before the page may point elsewhere: those stay just as they were given.
  assert.deepEqual([...known('https://user@example.com/a')], ['https://user@example.com/a'])
  assert.deepEqual([...known('http://example.com:8080/a')], ['http://example.com:8080/a'])
  assert.deepEqual([...known('http://10.0.0.1/a')], ['http://10.0.0.1/a', 'https://10.0.0.1/a'])
})

test('what was given comes first, so that none of it falls away when there are very many', () => {
  const given = Array.from({ length: 600 }, (_, i) => `http://example.com/p${i}?q=${i}`)
  assert.deepEqual(andShorter(given).slice(0, 600), given)
  assert.deepEqual(andShorter(['Rao & Sons', 'http://']), ['Rao & Sons', 'http://'])
})
