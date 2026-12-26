// The practice-site banner: nothing at all unless NEXT_PUBLIC_PRACTICE_SITE is 1.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import PracticeBanner from '../../components/shared/PracticeBanner'

const render = (value: string | undefined) => {
  const before = process.env.NEXT_PUBLIC_PRACTICE_SITE
  if (value === undefined) delete process.env.NEXT_PUBLIC_PRACTICE_SITE
  else process.env.NEXT_PUBLIC_PRACTICE_SITE = value
  try {
    return renderToStaticMarkup(createElement(PracticeBanner))
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_PRACTICE_SITE
    else process.env.NEXT_PUBLIC_PRACTICE_SITE = before
  }
}

test('unset, empty or 0: renders nothing', () => {
  for (const value of [undefined, '', '0']) assert.equal(render(value), '')
})

test('set to 1: says it is made-up data', () => {
  assert.match(render('1'), /PRACTICE SITE - made-up data/)
})

test('the root layout carries it', () => {
  assert.match(readFileSync('app/layout.tsx', 'utf8'), /<PracticeBanner \/>/)
})
