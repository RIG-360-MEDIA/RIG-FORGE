// Two things that only showed on screen: words that could not be read, and menu entries out of sight.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const source = (file: string) => readFileSync(file, 'utf8')

test('an answer of the chat has the light text colours in the dark theme', () => {
  assert.match(source('components/assistant/Message.tsx'), /"prose prose-sm [^"]*\bdark:prose-invert\b/)
})

test('the new pages also stand in the user menu, because the row of tabs can scroll them out of sight', () => {
  assert.match(source('components/shared/Topbar.tsx'), /doorOn && !user\.isExternal && DOOR_NAV\.map/)
})
