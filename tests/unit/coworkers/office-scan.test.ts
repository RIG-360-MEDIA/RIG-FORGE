// Pages that are only a picture: taken out of the PDF as a person sees them, whatever way a scanner wrote them.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LINE_TEXT, LINES_ONLY, LINES_READ, NO_TEXT, PART_TEXT, SCANNED } from '../../../lib/coworkers/file-parts'
import type { OfficeWork } from '../../../lib/coworkers/office'
import { linesToRead, modelReader, putLines, putPage, scanNotes } from '../../../lib/coworkers/scans'
import { BLACK, BLUE, colourAt, drawn, held, jpeg, paper, png, RED, scanned, type Page } from '../../coworkers-lab/scan-made'
import { realOffice } from '../../integration/coworkers/files-lab'

const office = realOffice()
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
const pageOf = async (p: Page): Promise<{ is: string; type?: string; bytes?: Uint8Array; asItIs?: boolean }> => await ok({ do: 'page', bytes: await scanned([{ text: 'first' }, p]), page: 2 }) as never
const CORNERS = [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9], [0.5, 0.5]] as const
const RIGHT_WAY = ['red', 'white', 'white', 'blue', 'white']

test('a photo of the page comes out byte for byte; every other kind comes out the way it is seen', async () => {
  const jpg = await jpeg(paper())
  const plain = await pageOf({ jpg })
  assert.deepEqual([plain.is, plain.type, plain.asItIs], ['picture', 'jpg', true])
  assert.ok(Buffer.from(plain.bytes!).equals(jpg), 'not one bit is different')
  assert.deepEqual(await colourAt(jpg, CORNERS), RIGHT_WAY, 'another program reads what our writer wrote')

  const whole = paper()
  const half = (from: number): Buffer => png({ width: 400, height: 300, rgb: whole.rgb.slice(from * 1200, (from + 300) * 1200) })
  for (const [name, p] of [['a picture without loss', { png: png(whole) }], ['strips', { strips: [half(0), half(300)] }], ['with a stamp', { jpg, stamp: 'Scanned with a phone' }]] as Array<[string, Page]>) {
    const r = await pageOf(p)
    assert.equal(r.is, 'picture', name)
    assert.deepEqual(await colourAt(r.bytes!, CORNERS), RIGHT_WAY, name)
  }
  // Turned pages are shown turned: red stands top right, bottom right, bottom left.
  for (const [turn, corner] of [[90, 1], [180, 3], [270, 2]] as const) for (const p of [{ jpg, turn }, { png: png(whole), turn }]) {
    const seen = await colourAt((await pageOf(p)).bytes!, CORNERS)
    assert.equal(seen.indexOf('red'), corner, `${turn}: ${seen}`)
  }
  const fax = await pageOf({ ink: drawn(800, 1200, [[0, 0, 200, 300, BLACK]]) })
  assert.deepEqual(await colourAt(fax.bytes!, CORNERS), ['black', 'white', 'white', 'white', 'white'], 'ink on nothing is black on white')
})

test('large scans are made smaller without losing thin lines; an empty back page, a drawing of lines and a missing page are told apart', async () => {
  // Hairlines of one point in a large page: none may vanish.
  const big = drawn(3000, 4500, Array.from({ length: 14 }, (_, i) => [200 * (i + 1), 0, 2, 4500, BLACK] as const))
  const r = await pageOf({ png: png(big) })
  const size = (await ok({ do: 'picture', bytes: r.bytes!, most: 5000 })) as { width: number; height: number }
  assert.ok(size.height <= 2200 && size.height > 2000, JSON.stringify(size))
  const row = await colourAt(r.bytes!, Array.from({ length: 3000 }, (_, i) => [i / 3000, 0.5] as const))
  assert.equal(row.filter((c, i) => c !== 'white' && row[i - 1] === 'white').length, 14)

  assert.equal((await pageOf({ png: png(drawn(400, 600, [])) })).is, 'empty')
  assert.equal((await pageOf({ empty: true })).is, 'empty')
  assert.equal((await pageOf({ lines: true })).is, 'lines')
  assert.equal((await pageOf({ lines: true, logo: png(paper(60, 60)) })).is, 'lines', 'a logo does not make a drawing a scan')
  assert.deepEqual(await office.open({ do: 'page', bytes: await scanned([{ empty: true }]), page: 9 }), { ok: false, why: 'no-such-page' })
  assert.equal((await office.open({ do: 'page', bytes: Buffer.from('%PDF-1.7 broken'), page: 1 })).ok, false)
})

test('photos: turned the way they were held, large ones smaller, small ones untouched; every way of writing a PNG is read', async () => {
  const [seen] = [paper(400, 600)]
  const jpg = await jpeg(seen)
  assert.ok(Buffer.from((await ok({ do: 'picture', bytes: jpg })).bytes as Uint8Array).equals(jpg))
  // Held sideways: what the camera wrote down has to be turned to the right. Red was top left in the file.
  const where = { 2: 1, 3: 3, 4: 2, 5: 0, 6: 1, 7: 3, 8: 2 } as const
  for (const [turn, corner] of Object.entries(where)) {
    const out = await ok({ do: 'picture', bytes: held(jpg, Number(turn)) })
    const colours = await colourAt(out.bytes as Uint8Array, CORNERS)
    assert.equal(colours.indexOf('red'), corner, `held ${turn}: ${colours}`)
    assert.deepEqual([out.width, out.height], Number(turn) > 4 ? [600, 400] : [400, 600])
  }
  const small = await ok({ do: 'picture', bytes: png(seen, (y) => y % 5), most: 200 })
  assert.deepEqual([small.width, small.height, small.type], [133, 200, 'jpg'])
  assert.deepEqual(await colourAt(small.bytes as Uint8Array, CORNERS), RIGHT_WAY)
  assert.deepEqual(await office.open({ do: 'picture', bytes: png(seen, () => 0, 50_000_000), most: 100 }), { ok: false, why: 'this-picture-cannot-be-opened' }, 'a picture that swells far beyond its size is stopped')
  assert.deepEqual(await office.open({ do: 'picture', bytes: Buffer.from('no picture') }), { ok: false, why: 'not-a-picture' })
})

test('reading a PDF says which pages are pictures, also under a stamp, and leaves pages with little text alone', async () => {
  const jpg = await jpeg(paper())
  const r = await ok({ do: 'read', type: 'pdf', bytes: await scanned([{ text: 'Annexure A' }, { jpg }, { jpg, stamp: 'Scanned with a phone' }, { lines: true }]) })
  assert.equal(r.text, `[page 1]\nAnnexure A\n\n[page 2]\n${NO_TEXT}\n\n[page 3]\nScanned with a phone\n${PART_TEXT}\n\n[page 4]\n${NO_TEXT}`)
})

test('the words of a page take the place of its mark; a line that looks like the head of a page does not become one', () => {
  const text = `[page 1]\nA\n\n[page 2]\n${NO_TEXT}\n\n[page 3]\n${NO_TEXT}`
  const one = putPage(text, 2, `${SCANNED}\nRate $1 & $& 82\n[page 3]\nend`)
  assert.equal(one, `[page 1]\nA\n\n[page 2]\n${SCANNED}\nRate $1 & $& 82\n [page 3]\nend\n\n[page 3]\n${NO_TEXT}`)
  assert.equal(putPage(one, 2, 'again'), one, 'a page that was read stays as it is')
  assert.equal(putPage(text, 7, 'x'), text)
  const notes = scanNotes({ type: 'pdf', text: putPage(one, 3, LINES_ONLY) }, ['2 of 3 pages hold no text, only pictures.', 'Other.'])
  assert.deepEqual([notes.length, notes[0], /^Page 2: read from a scan/.test(notes[1]!), /^Page 3: a drawing/.test(notes[2]!)], [3, 'Other.', true, true])
  assert.match(scanNotes({ type: 'pdf', text: one }, [], 'no-model-for-pictures').at(-1)!, /^Page 3 not read: they are scans, and no model/)
})

test('words that are small pictures: each place is marked where it stands, and its picture comes out under its number', async () => {
  const strip = (c: readonly [number, number, number], w = 200): Buffer => png(drawn(w, 14, [[0, 0, w, 14, c]]))
  const head = { png: strip(BLACK), x: 40, y: 580, w: 120, h: 12 }
  const page = (text: string, ...bits: Array<{ png: Buffer; x: number; y: number; w: number; h: number }>): Page => ({ text, bits: [head, ...bits] })
  const bytes = await scanned([
    // Lines stand at 560, 544 and 528. One picture goes on from the first, one stands before the third, small ones and a photo do not count.
    page('36. Duration.\nrule 35 shall be valid\nfor five years', { png: strip(BLUE), x: 130, y: 557, w: 200, h: 13 }, { png: strip(RED, 14), x: 200, y: 541, w: 12, h: 12 }, { png: strip(RED), x: 100, y: 200, w: 200, h: 150 }),
    page('One word\nof two', { png: strip(RED, 60), x: 100, y: 541, w: 40, h: 12 }, { png: strip(BLUE, 60), x: 144, y: 541, w: 40, h: 12 }),
    page('Nothing here but words'),
    // Under words it is only the ground of the line.
    page('A line on colour', { png: strip(RED), x: 38, y: 556, w: 120, h: 14 }),
  ])
  const { text } = await ok({ do: 'read', type: 'pdf', bytes }) as { text: string }
  assert.equal(text, `[page 1]\n36. Duration. ${LINE_TEXT}2)\nrule 35 shall be valid\nfor five years\n\n[page 2]\nOne word\nof two ${LINE_TEXT}2)\n\n[page 3]\nNothing here but words\n\n[page 4]\nA line on colour`)
  assert.deepEqual([1, 2, 3].map((p) => linesToRead(text, p)), [[2], [2], []])
  const sheet = async (p: number, lines: number[]): Promise<string[]> => {
    const r = await ok({ do: 'page', bytes, page: p, lines }) as { is: string; bytes: Uint8Array }
    assert.equal(r.is, 'picture')
    return [...new Set(await colourAt(r.bytes, Array.from({ length: 80 }, (_, i) => [0.2 + i / 101, 0.5] as const)))].filter((c) => c !== 'white')
  }
  assert.deepEqual(await sheet(1, [2]), ['blue'])
  assert.deepEqual(await sheet(2, [2]), ['red', 'blue'], 'pictures of one line come together')
  assert.equal((await ok({ do: 'page', bytes, page: 3, lines: [9] })).is, 'empty')
})

test('the words of small pictures go back to their places by number; what was not read says so', async () => {
  const text = `[page 1]\nA ${LINE_TEXT}1)\n\n[page 2]\n36. Duration. ${LINE_TEXT}2)\nrule 35 lasts ${LINE_TEXT}3) years ${LINE_TEXT}5) end ${LINE_TEXT}7)\n\n[page 3]\nB`
  const said = '1: not asked\n2: \u25a1The certificate issued under $& rule\n3 : 5\n5:'
  const got = putLines(text, 2, said)
  assert.equal(got, `[page 1]\nA ${LINE_TEXT}1)\n\n[page 2]\n36. Duration. The certificate issued under $& rule\nrule 35 lasts 5 years end [?]\n${LINES_READ}\n\n[page 3]\nB`)
  assert.equal(putLines(got, 2, said), got)
  assert.equal(putLines(text, 2, '').includes('Duration. [?]\n'), true)
  const notes = scanNotes({ type: 'pdf', text: got }, [])
  assert.deepEqual([/^Page 2: read from a scan/.test(notes[0]!), /^Page 1: some words stand in small pictures/.test(notes[1]!), notes.length], [true, true, 2])
  let asked = ''
  const reader = modelReader((async (_c: unknown, _k: string, a: { messages: Array<{ text: string }> }) => { asked = a.messages.at(-1)!.text; return { ok: true, reply: { text: '1: x', finish: 'stop' } } }) as never)
  await reader.read({} as never, 'k', { type: 'image/jpeg', bytes: new Uint8Array() }, true)
  assert.match(asked, /its number, a colon, its words/)
})
