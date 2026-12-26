// Hindi kept in old ways inside a file has to come out as Hindi, and nothing else may be touched.
import '../../coworkers-lab/plain-ok'
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import JSZip from 'jszip'
import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib'

import type { OfficeWork } from '../../../lib/coworkers/office'
import { realOffice } from '../../integration/coworkers/files-lab'

const office = realOffice()
const ok = async (w: OfficeWork): Promise<Record<string, unknown>> => { const a = await office.open(w); assert.ok(a.ok, JSON.stringify(a)); return a.value }
interface Old { fromCodes: (t: string) => string; kindOf: (t: string, known?: boolean) => string | null; oldLines: (t: string) => string }
const old = import(pathToFileURL(path.join(process.cwd(), 'coworkers/office/old-hindi.mjs')).href) as Promise<Old>

const KRUTI = ['mÙkj izns\'k ljdkj ds v/khu Hkou dh Å¡pkbZ', 'dks fofHkUu {ks=ksa esa fu;r djus ds fy,', 'fnukad 13@12@2022 dks vuqefr iznku dh vkSj']
const HINDI = ['उत्तर प्रदेश सरकार के अधीन भवन की ऊँचाई', 'को विभिन्न क्षेत्रों में नियत करने के लिए', 'दिनांक 13/12/2022 को अनुमति प्रदान की और']

test('letters kept under other codes: joined letters, the ि that stands too early and the र् that stands too late', async () => {
  const { fromCodes, kindOf } = await old
  const mangal = 'स᭠दभᭅ ᳰकसी सि᭥मिलत कतᭅ᳞ᲂ ᳯरपोटᭅ आपूᳶत िन᳸द᳥ सूयᲃदय शतᲄ पूवᭅवतᱮ िवᱧ᳍ कायाᭅलय रा᳦ीय िनयुिᲦ उ᳎े᭫य व᭭तुᲐ सं᭎या िव᭄ापन'
  assert.equal(fromCodes(mangal), 'सन्दर्भ किसी सम्मिलित कर्तव्यों रिपोर्ट आपूर्ति निर्दिष्ट सूर्योदय शर्तों पूर्ववर्ती विरुद्ध कार्यालय राष्ट्रीय नियुक्ति उद्देश्य वस्तुओं संख्या विज्ञापन')
  const other = 'उȅर Ůदेश राǛ मŐ अिưशमन कायŊ İ̾थित Ȫारा अधीन̾थ मिजːŌेट ʩİƅ अंगीकृ त उDŽतर'
  assert.equal(fromCodes(other), 'उत्तर प्रदेश राज्य में अग्निशमन कार्य स्थिति द्वारा अधीनस्थ मजिस्ट्रेट व्यक्ति अंगीकृत उच्चतर')
  assert.deepEqual([kindOf(mangal), kindOf(other), kindOf('िकसी िनयम िविध के अधीन')], ['codes', 'codes', 'codes'])
})

test('what is no old Hindi stays as it is', async () => {
  const { kindOf, oldLines } = await old
  for (const t of [
    HINDI.join('\n'), 'The Director shall issue the certificate within thirty days; fees: 1,200/- (plus tax) & cess.',
    'if (x[i] === y) { z += f(a, b); } // <div class="k">', 'π = 3.14; α_i ≤ β; O(n log n); x\' = Ax + Bu; {w ∈ Σ*}', 'M25 | 415 | Fe500D | 12Ø @ 150 c/c', 'Übergröße Šejla Ōsaka naïve façade', '',
  ]) assert.equal(kindOf(t), null, t)
  const table = 'Item | Rate | Remarks\nEarth work | 1]200 | a@b.in'
  assert.equal(oldLines(table), table)
})

async function pdf(put: (line: (text: string, font: PDFFont, y: number, x?: number) => void, fonts: PDFFont[]) => void): Promise<Uint8Array> {
  const d = await PDFDocument.create()
  const fonts = await Promise.all([StandardFonts.Helvetica, StandardFonts.TimesRoman, StandardFonts.TimesRomanBold].map((f) => d.embedFont(f)))
  const p = d.addPage([600, 800])
  put((text, font, y, x = 40) => p.drawText(text, { x, y, size: 11, font }), fonts)
  return d.save()
}

test('a PDF: only the font that is an old one is turned, a word cut in two pieces comes out whole, and it is said', async () => {
  const bytes = await pdf((line, [english, kruti, bold]) => {
    line('Government Order No. 685', english!, 760)
    line('vf/klwpuk', bold!, 740)
    KRUTI.forEach((l, i) => line(l, kruti!, 700 - i * 20))
    // "f" is drawn before its letter: cut there, the sign would lose it.
    line('v/kf', kruti!, 620); line('fu;e gS', kruti!, 620, 40 + kruti!.widthOfTextAtSize('v/k', 11))
    line('Total 1]20 is it', english!, 600)
  })
  const r = await ok({ do: 'read', type: 'pdf', bytes }) as { text: string; notes: string[] }
  const lines = r.text.split('\n')
  assert.deepEqual([lines[1], lines[2], ...lines.slice(3, 6), lines.at(-1)], ['Government Order No. 685', 'अधिसूचना', ...HINDI, 'Total 1]20 is it'])
  assert.match(r.notes.join(' '), /old Hindi font/)
  const plain = await ok({ do: 'read', type: 'pdf', bytes: await pdf((line, [english]) => line('The rate is 5% of the cost.', english!, 700)) })
  assert.deepEqual(plain.notes, [])
})

test('Word: turned when the file names an old font, line by line and with the figures; otherwise not looked at', async () => {
  const file = async (font: string): Promise<Uint8Array> => {
    const z = await JSZip.loadAsync((await ok({ do: 'make', type: 'word', spec: { title: 'T', blocks: [{ kind: 'text', text: 'Office of the Director' }, ...KRUTI.map((text) => ({ kind: 'text', text })), { kind: 'table', rows: [['en', 'jkf\'k'], ['dqy ykxr', '1]20]000']] }] } })).bytes as Uint8Array)
    const x = await z.file('word/document.xml')!.async('string')
    z.file('word/document.xml', x.replace('<w:body>', `<w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="${font}"/></w:rPr><w:t>.</w:t></w:r></w:p>`))
    return z.generateAsync({ type: 'uint8array' })
  }
  const r = await ok({ do: 'read', type: 'docx', bytes: await file('Kruti Dev 010') }) as { text: string; notes: string[] }
  for (const w of ['Office of the Director', ...HINDI, 'राशि', 'कुल लागत', '1,20,000']) assert.ok(r.text.includes(w), `${w} is missing in ${r.text}`)
  assert.match(r.notes.join(' '), /old Hindi font/)
  const same = await ok({ do: 'read', type: 'docx', bytes: await file('Calibri') }) as { text: string; notes: string[] }
  assert.ok(same.text.includes(KRUTI[0]!))
})
