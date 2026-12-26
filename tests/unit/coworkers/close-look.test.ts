// Two looks at a picture: small things are found where they really are, and small print is read from close up. The pretend
// model here is short-sighted like a real one: of a whole window it knows only roughly where something is.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

import { findPlace, lookClosely, wantsCloser, type AskEyes } from '../../../lib/coworkers/close-look'
import { BLUE, drawn, held, jpeg, RED } from '../../coworkers-lab/scan-made'
import { realOffice } from '../../integration/coworkers/files-lab'

const office = realOffice()
type Seen = { width: number; height: number; at: (x: number, y: number, out: number[]) => void }
const opened = async (b: Buffer): Promise<Seen> => ((await import(pathToFileURL(path.join(process.cwd(), 'coworkers/office/scan.mjs')).href)) as { opened: (b: Buffer) => Promise<Seen> }).opened(b)
/** The middle of what is red, from 0 to 1000 each way, and how much of the picture it is. */
async function redIn(b: Buffer): Promise<{ x: number; y: number; share: number } | null> {
  const p = await opened(b)
  let [n, sx, sy] = [0, 0, 0]
  for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) { const o = [0, 0, 0, 0]; p.at(x, y, o); if (o[0]! > 150 && o[1]! < 90 && o[2]! < 90) { n++; sx += x; sy += y } }
  return n === 0 ? null : { x: ((sx / n + 0.5) * 1000) / p.width, y: ((sy / n + 0.5) * 1000) / p.height, share: n / (p.width * p.height) }
}
/** Off by 60 of 1000 while the thing is tiny in what it sees. */
const shortSighted = (asked: number[] = []): AskEyes => async (_rule, _q, picture, nth) => {
  asked.push(nth)
  const r = await redIn(picture)
  if (!r) return 'none'
  const off = r.share < 0.001 ? 60 : 0
  return `${Math.round(r.x + (r.x < 500 ? off : -off))} ${Math.round(r.y)}`
}

test('a tiny button in a large window: the first look is beside it, the second one hits it, also at an edge', async () => {
  for (const [x, y] of [[700, 300], [4, 4], [1376, 880], [30, 860]] as const) {
    const jpg = await jpeg(drawn(1400, 900, [[x, y, 20, 14, RED], [600, 700, 300, 100, BLUE]]))
    const asked: number[] = []
    const alone = await shortSighted()('', '', jpg, 1)
    const p = await findPlace({ ask: shortSighted(asked), office, of: 'one window' }, jpg, 'the red button')
    assert.ok(p, `${x},${y}`)
    const at = [(p.x * 1400) / 1000, (p.y * 900) / 1000] as const
    assert.ok(at[0] >= x && at[0] <= x + 20 && at[1] >= y && at[1] <= y + 14, `${at} for ${x},${y}`)
    assert.ok(Math.abs((Number(alone.split(' ')[0]) * 1400) / 1000 - (x + 10)) > 20, 'one look alone misses it')
    assert.deepEqual(asked, [1, 2])
  }
})

test('not there is not there: in the first look, and when the close-up shows that the first look was wrong', async () => {
  const jpg = await jpeg(drawn(1400, 900, [[600, 700, 300, 100, BLUE]]))
  assert.equal(await findPlace({ ask: shortSighted(), office, of: 'one window' }, jpg, 'the red button'), null)
  const guess: AskEyes = async (_r, _q, _p, nth) => (nth === 1 ? '500 500' : 'none')
  assert.equal(await findPlace({ ask: guess, office, of: 'one window' }, jpg, 'the red button'), null)
})

test('buttons that look alike are told apart by the start of their row, which a tight close-up cuts off', async () => {
  // Red: the button. Blue at the far left: the name of its row. The reader answers only where it sees both.
  const jpg = await jpeg(drawn(1400, 900, [[1100, 600, 60, 30, RED], [20, 600, 120, 30, BLUE]]))
  const asked: number[] = []
  const reader: AskEyes = async (_r, _q, picture, nth) => {
    asked.push(nth)
    const [p, red] = [await opened(picture), await redIn(picture)]
    let blue = 0
    for (let y = 0; y < p.height; y += 3) for (let x = 0; x < p.width; x += 3) { const o = [0, 0, 0, 0]; p.at(x, y, o); if (o[2]! > 150 && o[0]! < 90 && o[1]! < 120) blue++ }
    return red && blue > 20 ? `${Math.round(red.x)} ${Math.round(red.y)}` : 'none'
  }
  const at = await findPlace({ ask: reader, office, of: 'one window' }, jpg, 'the button in the blue row')
  assert.ok(at && Math.abs(at.x - 807) < 6 && Math.abs(at.y - 683) < 6, JSON.stringify(at))
  assert.deepEqual(asked, [1, 2, 3])
})

test('a small picture is looked at once, and without the program for close-ups the first look counts', async () => {
  const asked: number[] = []
  const small = await jpeg(drawn(400, 300, [[100, 100, 60, 60, RED]]))
  assert.ok(await findPlace({ ask: shortSighted(asked), office, of: 'one window' }, small, 'red'))
  assert.deepEqual(asked, [1])
  const big = await jpeg(drawn(1400, 900, [[700, 300, 200, 140, RED]]))
  assert.deepEqual(await findPlace({ ask: async () => '571 411', office: { open: async () => ({ ok: false, why: 'away' }) }, of: 'one window' }, big, 'red'), { x: 571, y: 411 })
})

test('a close-up shows the part that was asked for, larger, also of a photo that was held sideways', async () => {
  const p = drawn(1200, 800, [[600, 400, 60, 40, RED]])
  const plain = await jpeg(p)
  for (const [name, jpg, part] of [['plain', plain, { x: 450, y: 450, w: 150, h: 150 }], ['turned', held(plain, 6), { x: 400, y: 450, w: 150, h: 150 }]] as const) {
    const r = await office.open({ do: 'closeup', bytes: jpg, part })
    assert.ok(r.ok, name)
    const seen = await redIn(Buffer.from(r.value.bytes as Uint8Array))
    assert.ok(seen && seen.share > 0.08, `${name}: ${JSON.stringify(seen)}`)
    const g = r.value.region as { x: number; y: number; w: number; h: number }
    const whole = [g.x + (seen.x * g.w) / 1000, g.y + (seen.y * g.h) / 1000]
    const want = name === 'plain' ? [525, 525] : [475, 525]
    assert.ok(Math.abs(whole[0]! - want[0]!) < 3 && Math.abs(whole[1]! - want[1]!) < 3, `${name}: ${whole}`)
  }
  for (const part of [{ x: 990, y: 990, w: 5, h: 5 }, { x: 900, y: 0, w: 200, h: 100 }, { x: -10, y: 0, w: 100, h: 100 }]) assert.deepEqual(await office.open({ do: 'closeup', bytes: plain, part }), { ok: false, why: 'no-such-part' })
})

test('small print: the model asks for a close-up itself, at most three times, and then has to answer', async () => {
  const jpg = await jpeg(drawn(1400, 900, [[700, 300, 20, 14, RED]]))
  const reader: AskEyes = async (_r, _q, picture) => ((await redIn(picture))!.share < 0.004 ? 'ZOOM 480 300 100 100' : 'It is red.')
  assert.deepEqual(await lookClosely({ ask: reader, office, rule: 'Look.' }, jpg, 'Which colour?'), { text: 'It is red.', closeups: 1 })
  const asked: Array<{ rule: string; question: string; nth: number }> = []
  const never: AskEyes = async (rule, question, _p, nth) => { asked.push({ rule, question, nth }); return 'ZOOM 0 0 100 100' }
  assert.deepEqual(await lookClosely({ ask: never, office, rule: 'Look.' }, jpg, 'Which colour?'), { text: 'It is too small to read, also from close up.', closeups: 3 })
  assert.deepEqual(asked.map((a) => a.nth), [1, 2, 3, 4, 5])
  assert.equal(asked.at(-1)!.rule, 'Look.', 'no more close-ups are offered at the end')
  assert.ok(asked.every((a) => a.question.startsWith('Which colour?')))
  assert.equal((await lookClosely({ ask: async (_r, _q, _p, n) => (n === 1 ? 'ZOOM 1 1 100 100' : 'Blue.'), office: { open: async () => ({ ok: false, why: 'away' }) }, rule: 'Look.' }, jpg, 'x')).text, 'Blue.')
})

test('after the last close-up it sees the whole picture again, with what it wrote down', async () => {
  const jpg = await jpeg(drawn(1400, 900, [[700, 300, 20, 14, RED]]))
  const seen: Array<{ width: number; question: string }> = []
  const doors: AskEyes = async (_r, question, picture, nth) => {
    seen.push({ width: (await opened(picture)).width, question })
    return nth <= 3 ? `I read ${nth} doors here.\nZOOM ${nth * 100} 0 100 100` : nth === 4 ? 'One more door.' : 'There are 6 doors.'
  }
  assert.deepEqual(await lookClosely({ ask: doors, office, rule: 'Look.' }, jpg, 'How many doors?'), { text: 'There are 6 doors.', closeups: 3 })
  assert.deepEqual(seen.map((x) => x.width === 1400), [true, false, false, false, true])
  for (const w of ['I read 2 doors here.', 'I read 3 doors here.', 'One more door.']) assert.ok(seen.at(-1)!.question.includes(w), w)
  assert.ok(!seen.at(-1)!.question.includes('ZOOM'))
})

test('what counts as asking for a close-up', () => {
  assert.deepEqual(wantsCloser('ZOOM 400 300 200 150'), { x: 400, y: 300, w: 200, h: 150 })
  assert.deepEqual(wantsCloser('**zoom(990, 10, 900, 5)**'), { x: 950, y: 10, w: 50, h: 50 }, 'brought inside the picture')
  for (const s of ['The total is small, so I\u2019ll zoom in on that row.ZOOM 400 300 200 150', 'I will look closer:\nZOOM 400 300 200 150', 'Too small to be sure. **ZOOM 400 300 200 150**']) assert.deepEqual(wantsCloser(s), { x: 400, y: 300, w: 200, h: 150 }, s)
  for (const s of ['The button says ZOOM 400 300 200 150 in blue', 'The sign reads ZOOM 400 300 200 150', 'ZOOM', 'ZOOM 1 2 3', 'It shows a plan.', '400 300 200 150']) assert.equal(wantsCloser(s), null, s)
})
