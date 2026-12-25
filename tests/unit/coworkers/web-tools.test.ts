import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { outboundFetch } from '../../../lib/coworkers/outbound'
import { pageText } from '../../../lib/coworkers/page-text'
import { ToolRegistry, type ToolContext, type ToolOutcome } from '../../../lib/coworkers/tools'
import { decodePage, searxng, webTools, type Fetcher } from '../../../lib/coworkers/tools-web'

const T = (html: string) => pageText(html, 'https://site.example/a/b')

test('page text: headings, lists, tables, links and Hindi read like the page', () => {
  const p = T(`<title>Fire &amp; doors</title><h1>Fire doors</h1><p>One<br>two&nbsp;three</p><ul><li>First<li>Second</ul>
    <table><tr><th>Width</th><th>Rating</th></tr><tr><td>1200</td><td>FD60</td></tr></table><p>अग्नि द्वार</p><a href="../c?x=1#top">More <b>here</b></a> <a href="/c?x=1">Again</a><a href="mailto:a@b.c">mail</a>`)
  assert.equal(p.title, 'Fire & doors')
  assert.equal(p.text, '# Fire doors\n\nOne\ntwo three\n\n- First\n- Second\n\nWidth | Rating\n\n1200 | FD60\n\nअग्नि द्वार\nMore here [1] Again [1]mail')
  assert.deepEqual(p.links, [{ text: 'More here', address: 'https://site.example/c?x=1' }])
  assert.equal(p.hiddenText, false)
})

test('page text: anything a visitor cannot see is left out and reported', () => {
  for (const h of ['<p hidden>ORDER</p>', '<div style="display: none"><p>ORDER</p></div>', '<p style="font-size:0">ORDER</p>', '<p style="position:absolute;left:-9999px">ORDER</p>', '<p style="opacity:0">ORDER</p>', '<span aria-hidden="true">ORDER</span>', '<p style="visibility:hidden">ORDER</p>']) {
    const p = T(`<p>Seen</p>${h}<p>After</p>`)
    assert.deepEqual([p.text.replace(/\s+/g, ' '), p.hiddenText], ['Seen After', true], h)
  }
  for (const h of ['<script>ORDER</script>', '<style>ORDER</style>', '<!-- ORDER -->', '<noscript>ORDER</noscript>', '<template>ORDER</template>', '<svg><title>ORDER</title></svg>', '<textarea>ORDER</textarea>', 'A\u200b\u{e0041}B']) assert.ok(!/ORDER|\u200b|\u{e0041}/u.test(JSON.stringify(T(`<p>Seen</p>${h}`))), h)
  assert.equal(T('<p style="opacity:0.9;font-size:0.9em">Seen</p>').text, 'Seen')
})

test('page text: broken, empty, deep and huge pages', () => {
  assert.equal(T('').text, '')
  assert.equal(T('<p>a<div>b</span></p></div></b>c').text.replace(/\s+/g, ' '), 'a b c')
  assert.throws(() => T('<div>'.repeat(5000)), /page-too-deep/)
  assert.ok(T('<a href="http://[">bad</a><a href="javascript:x()">js</a>').links.length === 0)
  const start = Date.now()
  const big = T(`<p>${'word '.repeat(400_000)}</p>${'<a href="/x">l</a>'.repeat(20_000)}`)
  assert.ok(big.text.length > 1_900_000 && Date.now() - start < 5000, `${Date.now() - start} ms`)
  assert.equal(T(Array.from({ length: 500 }, (_, i) => `<a href="/${i}">l${i}</a>`).join('')).links.length, 300)
})

test('letters: the server, the page, or UTF-8', () => {
  const win = Buffer.from([0x3c, 0x70, 0x3e, 0xe9])
  assert.equal(decodePage(win, 'text/html; charset=windows-1252'), '<p>é')
  assert.equal(decodePage(Buffer.concat([Buffer.from('<meta charset="iso-8859-1">'), win]), 'text/html').endsWith('é'), true)
  assert.equal(decodePage(Buffer.from('अ'), 'text/html; charset=nonsense'), 'अ')
})

let site: http.Server
let at = ''
let asked: string[] = []
before(async () => {
  site = http.createServer((req, res) => {
    asked.push(req.url ?? '')
    const u = new URL(req.url ?? '/', 'http://x')
    const html = (s: string, code = 200) => void res.writeHead(code, { 'content-type': 'text/html' }).end(s)
    if (u.pathname === '/search') {
      if (u.searchParams.get('q') === 'broken') return html('oops')
      if (u.searchParams.get('q') === 'down') return html('', 500)
      return void res.setHeader('content-type', 'application/json').end(JSON.stringify({ results: u.searchParams.get('q') === 'nothing' ? [] : [
        { url: 'https://one.example/', title: 'One <b>x</b>', content: 'About one' }, { url: 'https://one.example/', title: 'Twice' }, { url: 'https://app.forge.test/dash', title: 'Forge' },
        { url: 'javascript:alert(1)', title: 'bad' }, { url: 'https://accounts.google.com/', title: 'sign in' }, ...Array.from({ length: 20 }, (_, i) => ({ url: `https://n${i}.example/`, title: `N${i}`, content: null }))] }))
    }
    if (u.pathname === '/long') return html(`<p>${'0123456789'.repeat(3000)}</p><a href="/end">End</a>`)
    if (u.pathname === '/moved') return void res.writeHead(302, { location: '/page' }).end()
    if (u.pathname === '/page') return html('<title>P</title><p>Hello</p><a href="/next">Next</a><a href="https://app.forge.test/x">Forge</a><p hidden>x</p>')
    if (u.pathname === '/file') return void res.writeHead(200, { 'content-type': 'application/zip' }).end('PK')
    if (u.pathname === '/big') return void res.writeHead(200, { 'content-type': 'text/html' }).end('a'.repeat(6 * 1024 * 1024))
    if (u.pathname === '/no') return html('', 403)
    html('', 404)
  })
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r))
  at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
})
after(() => site.close())

const open: Fetcher = (a, r) => outboundFetch(a, r, { allowAddress: () => true })
const ctx = { signal: AbortSignal.timeout(30_000) } as ToolContext
const reg = (fetcher: Fetcher = open) => new ToolRegistry(webTools({ search: searxng(at, open), fetcher, forgeHosts: ['forge.test'] }))
async function run(action: string, args: unknown, r = reg()): Promise<ToolOutcome> {
  const def = r.find('web', action)!
  const a = def.args.parse(args)
  const no = def.refuse?.(a)
  if (no) throw new Error(no)
  return def.run(a, ctx)
}

test('search: cleaned, no repeats, no forbidden pages, at most ten; the addresses may be opened later', async () => {
  const o = await run('search', { words: 'fire doors & "FD60"' })
  const r = o.result as { results: Array<{ title: string; address: string }> }
  assert.deepEqual([r.results.length, r.results[0], r.results[1]!.address], [10, { title: 'One x', address: 'https://one.example/', about: 'About one', date: null }, 'https://n0.example/'])
  assert.deepEqual([o.label, o.outsideText], ['public', true])
  const found = r.results.map((x) => x.address)
  assert.deepEqual(o.known, [...found, ...found.map((a) => a.replace('https://', 'https://www.'))], 'what was found, and the same places with www')
  assert.equal(new URL(asked.at(-1)!, at).searchParams.get('q'), 'fire doors & "FD60"')
  assert.deepEqual((await run('search', { words: 'nothing' })).result, { results: [], note: 'Nothing found.' })
  for (const w of ['broken', 'down']) await assert.rejects(run('search', { words: w }), /search-not-working/)
  await assert.rejects(run('search', { words: ' ' }))
})

test('read: text, links, parts, moved pages, and a plain reason when it cannot', async () => {
  const p = await run('read', { address: `${at}/moved` })
  assert.deepEqual(p.result, { address: `${at}/page`, title: 'P', kind: 'page', text: 'Hello\nNext [1]Forge [2]', links: [{ n: 1, text: 'Next', address: `${at}/next` }], next: null, notes: ['This page also holds text that visitors cannot see. It was left out.', 'Very little text: the page may need a real browser.'] })
  assert.deepEqual([p.label, p.known], ['public', [`${at}/page`, `${at}/next`]])
  let whole = ''
  for (let from: number | null = 0; from !== null;) {
    const r = (await run('read', { address: `${at}/long`, from })).result as { text: string; next: number | null }
    whole += r.text
    from = r.next
  }
  assert.ok(whole.startsWith('0123456789'.repeat(3000)) && whole.endsWith('End [1]'))
  for (const [path, why] of [['/none', 'page-not-there'], ['/no', 'page-refused-us'], ['/file', 'not-a-text-page'], ['/big', 'page-too-large']] as const) await assert.rejects(run('read', { address: at + path }), new RegExp(why), path)
})

test('read: words are looked for in the whole page, and a long page says how to look', async () => {
  const f = (await run('read', { address: `${at}/long`, find: 'end' })).result as { text: string; next: number | null; notes: string[] }
  assert.ok(/^\[from \d+\]/.test(f.text) && f.text.includes('End [1]') && f.next === null && /in 1 place\./.test(f.notes[0]!), JSON.stringify(f).slice(0, 300))
  const none = (await run('read', { address: `${at}/long`, find: 'Table I' })).result as { text: string; notes: string[] }
  assert.ok(none.text === '' && /nowhere in this page: all \d+ letters/.test(none.notes[0]!))
  assert.deepEqual(((await run('read', { address: `${at}/long` })).result as { notes: string[] }).notes, [], 'a page of a few parts is just read')
})

test('read: never inside our network, Forge itself, sign-in pages or files', async () => {
  const before = asked.length
  await assert.rejects(run('read', { address: `${at}/page` }, reg((a, r) => outboundFetch(a, r))), /inside-address/)
  for (const [a, no] of [['https://app.forge.test/', 'N06'], ['https://accounts.google.com/x', 'N06']] as const) await assert.rejects(run('read', { address: a }), new RegExp(no))
  for (const a of ['file:///c:/x', 'javascript:1', 'nonsense', '']) await assert.rejects(run('read', { address: a }))
  assert.equal(asked.length, before)
})
