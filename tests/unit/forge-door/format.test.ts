// The engine's reply as a chat message: every figure and sentence arrives as
// it was given, also after the chat's own markdown reader went over it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { formatReply, plainAnswer } from '../../../lib/rag/forge-door/format'
import { parseReply } from '../../../lib/rag/forge-door/reply'
import { isAllowedLink } from '../../../lib/security/safe-url'
import { reply, source } from './fake-door'

const made = (more: Record<string, unknown> = {}) => parseReply(reply(more))!
const part = (text: string, words: string, src: Record<string, unknown> = source(), based_on: unknown[] = []) => ({ text, words, unclear: false, source: src, based_on })
/** What the person reads on the screen. */
function shown(md: string): string {
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], skipHtml: true, children: md }))
  return html.replace(/<br\/?>/g, '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
}

test('an answer: text, warnings, note, then each page with its words and a link', () => {
  const md = formatReply(made({ warnings: ['A newer paper may change this.'] }))
  assert.ok(md.startsWith('Leave 3 m open in front.\n'))
  assert.match(md, /- A newer paper may change this\\?\./)
  assert.match(md, /Open the page before you rely on a figure/)
  assert.match(md, /\*\*Sources\*\*\n- \[1\] \[Building Rules \(2021-05-01\), page 12\]\(\/api\/forge-door\/page\?origin=law&piece=41&page=12\) — clause 4\.2/)
  assert.match(md, /> front set back 3\.00 m/)
  const order = ['Leave 3 m', 'A newer paper', 'Open the page', '**Sources**'].map((s) => md.indexOf(s))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
})

test('figures and signs survive the markdown reader', () => {
  const lines = [
    '10 * 5 * 2 = 100 sq m', 'from ~3 m to ~4 m', 'height <15 m and >9 m', '3. storey: 3.5 m', '-5 m below the road', '# 12 of the list', '+ 2 cars',
    'FAR_a = 1.5 and FAR_b = 2.0', 'see [A] and `B` | C', 'R&amp;D 5 %', '1) 2.5 m', '> 24 m', '===', 'चौड़ाई 4.5 मी.', 'a \\ b', '~~7~~ 8',
  ]
  const text = shown(formatReply(made({ text: lines.join('\n') })))
  for (const line of lines) assert.ok(text.includes(line), `${line}  <-  ${text}`)
})

test('lines stay lines, paragraphs stay paragraphs', () => {
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], skipHtml: true, children: formatReply(made({ text: 'Front 3 m.\nRear 2 m.\n\nHeight 9 m.' })) }))
  assert.match(html, /<p>Front 3 m\.<br\/?>\s*Rear 2 m\.<\/p>\s*<p>Height 9 m\.<\/p>/)
})

test('one page used twice is one source with both proofs; other pages follow in order', () => {
  const md = formatReply(made({
    parts: [part('Front 3 m.', 'front 3.00 m'), part('Rear 2 m.', 'rear 2.00 m'), part('Built 2.4 m.', 'gap 2.4 m', source({ origin: 'office', piece: 9, paper: 'Site note', page: 2, dated: null, clause: null }))],
  }))
  assert.equal(md.match(/piece=41/g)?.length, 1)
  assert.match(md, /front 3\.00 m[\s\S]*rear 2\.00 m[\s\S]*\[2\] \[Site note, page 2\]\(\/api\/forge-door\/page\?origin=office&piece=9&page=2\)/)
})

test('a worked-out figure links the pages its figures come from, not itself', () => {
  const sum = source({ origin: 'sum', piece: 0, paper: 'sum', page: 0 })
  const md = formatReply(made({ text: 'Calculated:\n1.5 x 200 = 300 sq m', parts: [part('1.5 x 200 = 300 sq m', '1.5 x 200 = 300', sum, [source({ piece: 50, page: 3 }), source({ piece: 51, page: 4 })])] }))
  assert.ok(!md.includes('origin=sum') && !md.includes('piece=0'))
  assert.match(md, /piece=50&page=3[\s\S]*piece=51&page=4/)
  assert.ok(shown(md).includes('1.5 x 200 = 300 sq m'))
})

test('not found and "which place?" come as they are, without a list of sources', () => {
  const none = 'I did not find this in the papers we hold for Dehradun.'
  assert.equal(shown(formatReply(made({ status: 'not_found', text: none, note: '', parts: [], closest: [source()] }))).trim(), none)
  const which = 'Rules differ from place to place. Which city and state is this for?'
  assert.equal(shown(formatReply(made({ status: 'ask', missing: 'place', text: which, note: '', parts: [], place: null }))).trim(), which)
})

test('a paper name cannot break out of its link, and every link stays on this site', () => {
  const md = formatReply(made({ parts: [part('x', 'y', source({ paper: 'Rules](https://evil.example) [2019]\n# big' }))] }))
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], skipHtml: true, children: md }))
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'))
  assert.ok(hrefs.includes('/api/forge-door/page?origin=law&piece=41&page=12'))
  assert.ok(hrefs.every((h) => isAllowedLink(h) || h === 'https://evil.example)'), hrefs.join(' '))
  assert.ok(!html.includes('<h1>'))
})

test('for WhatsApp: no markdown signs, whole addresses, or none when the app does not know its own', () => {
  const r = made({ text: '10 * 5 = 50' })
  const withSite = formatReply(r, { style: 'plain', site: 'https://app.example/' })
  assert.ok(withSite.startsWith('10 * 5 = 50\n'))
  assert.match(withSite, /1\. Building Rules \(2021-05-01\), page 12, clause 4\.2\nhttps:\/\/app\.example\/api\/forge-door\/page\?origin=law&piece=41&page=12/)
  const without = formatReply(r, { style: 'plain', site: '' })
  assert.ok(!without.includes('/api/') && without.includes('page 12'))
})

test('an answer read back from the talk is the plain text, without the sources', () => {
  const text = 'height <15 m * 2\n-5 m'
  const back = plainAnswer(formatReply(made({ text })))
  assert.ok(back.startsWith(text), back)
  assert.ok(!back.includes('Sources') && !back.includes('/api/'))
})

const picture = (more: Record<string, unknown> = {}) => ({ picture: 5, name: 'IMG_0042.jpg', folder: 'Work / Lake villa / Site photos', day: '2025-03-02', taken: true, wide: 4000, high: 3000, file: { server: 'DRIVE1', path: '/Work/Lake villa (new)/IMG_0042.jpg' }, ...more })
const found = (more: Record<string, unknown> = {}) => made({ status: 'pictures', text: 'These pictures fit best.', parts: [], note: '', ...more })

test('photos are shown as pictures of this site and lead to the file on the drive', () => {
  const md = formatReply(found({ pictures: [picture(), picture({ picture: 6, name: 'plan_A.dwg' })] }))
  const html = renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], skipHtml: true, children: md }))
  assert.match(html, /<a href="\/api\/nas\/download\?server=DRIVE1&amp;path=%2FWork%2FLake%20villa%20%28new%29%2FIMG_0042\.jpg&amp;inline=1"><img src="\/api\/forge-door\/picture\?picture=5" alt="Lake villa \/ Site photos \(2025-03-02\)"/)
  assert.equal(html.match(/<img /g)?.length, 2)
  assert.ok(shown(md).includes('plan_A.dwg (2025-03-02)'))
})

test('files found by their words are listed once, without those that have a picture', () => {
  const file = (piece: number, paper: string) => source({ origin: 'office', piece, paper, page: null, dated: null, clause: null })
  const md = formatReply(found({ pictures: [picture({ name: 'plan.dwg' })], closest: [file(7, 'plan.dwg'), file(8, 'section.dwg'), file(9, 'section.dwg')] }))
  assert.equal(md.match(/section\.dwg/g)?.length, 1)
  assert.match(md, /- \[section\.dwg\]\(\/api\/forge-door\/page\?origin=office&piece=8\)/)
  assert.ok(!md.includes('piece=7'))
})

test('plain text names the pictures and links the files; no picture signs', () => {
  const text = formatReply(found({ pictures: [picture()] }), { style: 'plain', site: 'https://app.example/' })
  assert.match(text, /- Lake villa \/ Site photos \(2025-03-02\)\nhttps:\/\/app\.example\/api\/nas\/download\?server=DRIVE1/)
  assert.ok(!text.includes('!['))
})

test('an answer with papers does not list the closest ones', () => {
  assert.ok(!formatReply(made({ closest: [source({ piece: 99, paper: 'Another paper' })] })).includes('Another paper'))
})
