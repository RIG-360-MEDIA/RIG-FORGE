// The add-on's questions to a part of a page from another site: that part may hang or go away, and then Chrome never answers.
import assert from 'node:assert/strict'
import path from 'node:path'
import { before, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'

interface Ask { send: (at: unknown, method: string, params?: object) => Promise<unknown>; ask: (at: unknown, method: string, params?: object) => Promise<unknown>; frameGone: (id: string) => void; isSilent: (id: string) => boolean }
let on: Ask
let answers: Array<(v: unknown) => void> = []
const asked: string[] = []
before(async () => {
  Object.assign(globalThis, { chrome: { debugger: { sendCommand: (_at: unknown, method: string) => { asked.push(method); return new Promise((yes) => { answers.push(yes) }) } } } })
  on = (await import(pathToFileURL(path.resolve('coworkers/extension/ask.js')).href)) as Ask
})
const settled = (p: Promise<unknown>): Promise<string> => p.then((v) => `yes ${String(v)}`, (e: Error) => `no ${e.message}`)
const soon = async (p: Promise<string>): Promise<string> => Promise.race([p, new Promise<string>((r) => { setImmediate(() => setImmediate(() => r('still open'))) })])

test('a part that goes away ends every question to it at once, and no question to another part or to the page', async () => {
  answers = []
  const [a, b, other, page] = [settled(on.send({ sessionId: 'x' }, 'A')), settled(on.ask({ sessionId: 'x' }, 'B')), settled(on.send({ sessionId: 'y' }, 'C')), settled(on.send(7, 'D'))]
  on.frameGone('x')
  assert.deepEqual([await soon(a), await soon(b), await soon(other), await soon(page)], ['no the frame went away', 'no the frame went away', 'still open', 'still open'])
  answers.forEach((yes, i) => yes(i))
  assert.deepEqual([await other, await page], ['yes 2', 'yes 3'])
  on.frameGone('x')
  on.frameGone('never seen')
})

test('a part that hangs is given five seconds, then left alone for twenty, then asked again', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    answers = []
    const slow = settled(on.ask({ sessionId: 'h' }, 'E'))
    mock.timers.tick(4_999)
    assert.equal(on.isSilent('h'), false)
    mock.timers.tick(1)
    assert.equal(await slow, 'no frame-silent')
    const before_ = asked.length
    assert.deepEqual([on.isSilent('h'), await settled(on.ask({ sessionId: 'h' }, 'F')), asked.length], [true, 'no frame-silent', before_], 'it is not even asked')
    mock.timers.tick(20_000)
    const again = settled(on.ask({ sessionId: 'h' }, 'G'))
    answers.at(-1)!('here')
    assert.deepEqual([on.isSilent('h'), await again], [false, 'yes here'])
  } finally { mock.timers.reset() }
})
