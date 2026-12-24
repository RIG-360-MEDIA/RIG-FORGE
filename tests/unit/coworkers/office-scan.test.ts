// Pages that are only a picture: taken out of the PDF as a person sees them, whatever way a scanner wrote them.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LINES_ONLY, NO_TEXT, PART_TEXT, SCANNED } from '../../../lib/coworkers/file-parts'
import type { OfficeWork } from '../../../lib/coworkers/office'
import { putPage, scanNotes } from '../../../lib/coworkers/scans'
import { BLACK, colourAt, drawn, held, jpeg, paper, png, scanned, type Page } from '../../coworkers-lab/scan-made'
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
