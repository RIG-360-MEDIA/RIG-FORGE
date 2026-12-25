/**
 * Puts new text into a Word file that has its own look: the firm's letterhead, a template. The new lines take the fonts
 * and styles that the file has; its top and foot, logo, margins and everything else stay as they are.
 */
import { esc, no, short } from './parts.mjs'
import { treeOf } from './xml.mjs'
import { lineOf, wordsOf } from './word-text.mjs'
import { paragraphLike } from './word-change.mjs'
import { pictureSize } from './pixels.mjs'

/** A blank that stands for the whole text. */
const BODY = /^(?:\{\{|«|<<|\$\{|\{|\[)\s*(?:body|body text|text|letter|letter text|content|contents|matter|message|report|मज़मून|विषयवस्तु|पत्र)\s*(?:\}\}|»|>>|\}|\])$/i
const EMU = 9525

/** The styles of the file by what people call them. */
async function stylesOf(word) {
  const name = word.part('styles')
  const text = name && await word.parts.text(name)
  const out = new Map()
  if (!text) return out
  for (const s of treeOf(text).root.children('w:style')) out.set(`${s.attr('w:type')} ${(s.child('w:name')?.attr('w:val') ?? '').toLowerCase()}`, { id: s.attr('w:styleId'), numbered: Boolean(s.child('w:pPr')?.child('w:numPr')) })
  return out
}

/** Where the text goes: at its blank, after a named place, or below the last thing that is there. */
function spot(word, after) {
  const main = word.stories[0]
  const blank = main.order.filter((x) => x.kind === 'paragraph').filter((x) => BODY.test(wordsOf(x.node).trim()))
  if (blank.length > 1) no(`stands-more-than-once: the blank for the text stands at ${blank.map((b) => b.id).join(', ')}`)
  if (blank.length === 1 && !after) return { like: blank[0].node, from: blank[0].node.from, to: blank[0].node.to, where: `at the blank in ${blank[0].id}` }
  const body = main.tree.root.child('w:body')
  if (after) {
    const x = word.find(after.trim().toLowerCase())
    if (!x || x.story !== main || x.kind === 'cell') no(`no-such-place: ${after.slice(0, 40)}`)
    const next = main.order.filter((y) => y.kind === 'paragraph' && y.node.up === x.node.up && y.node.from > x.node.from).find((y) => wordsOf(y.node).trim() === '')
    return { like: next?.node ?? (x.kind === 'paragraph' ? x.node : null), from: x.node.to, to: x.node.to, where: `after ${x.id}` }
  }
  const kids = body.kids.filter((k) => k.name !== 'w:sectPr')
  const holds = (k) => k.name !== 'w:p' || wordsOf(k).trim() !== '' || lineOf(k).picture || Boolean(k.child('w:pPr')?.child('w:sectPr'))
  let last = kids.length - 1
  while (last >= 0 && !holds(kids[last])) last--
  const empty = kids[last + 1] ?? null
  const end = body.child('w:sectPr')?.from ?? body.close
  // The empty lines at the end made room for the text that comes now.
  return { like: empty, from: empty ? empty.from : end, to: kids.at(-1) && empty ? kids.at(-1).to : end, where: last < 0 ? 'at the start' : `below ${main.ids.get(kids[last]) ?? 'what stands there'}` }
}

export async function putText(work, { blocks, after, pictures }) {
  const { word } = work
  const main = word.stories[0]
  const at = spot(word, after)
  if (at.like && (work.edits.has(at.like) || work.used.has(at.like))) no('two-changes-at-one-place')
  if (at.like && at.from <= at.like.from && at.to >= at.like.to) work.used.add(at.like)
  const styles = await stylesOf(word)
  const w = main.tree.write
  const W = (name) => w(`w:${name}`)
  const plain = (text) => (at.like ? paragraphLike(at.like, text) : `<${W('p')}><${W('r')}>${text === '' ? '' : text.split('\n').map((x) => `<${W('t')} xml:space="preserve">${esc(x)}</${W('t')}>`).join(`<${W('br')}/>`)}</${W('r')}></${W('p')}>`)
  const run = (text, o = '') => `<${W('r')}>${o ? `<${W('rPr')}>${o}</${W('rPr')}>` : ''}${text.split('\n').map((x) => `<${W('t')} xml:space="preserve">${esc(x)}</${W('t')}>`).join(`<${W('br')}/>`)}</${W('r')}>`
  const line = (inside, pr = '') => `<${W('p')}>${pr ? `<${W('pPr')}>${pr}</${W('pPr')}>` : ''}${inside}</${W('p')}>`
  const out = []
  for (const b of blocks) {
    if (b.kind === 'heading') {
      const s = styles.get(`paragraph heading ${b.level}`)
      out.push(s ? line(run(b.text), `<${W('pStyle')} ${W('val')}="${esc(s.id)}"/>`) : line(run(b.text, `<${W('b')}/><${W('sz')} ${W('val')}="${{ 1: 30, 2: 26, 3: 23 }[b.level]}"/>`), `<${W('keepNext')}/><${W('spacing')} ${W('before')}="200" ${W('after')}="80"/>`))
    } else if (b.kind === 'text') out.push(plain(b.text))
    else if (b.kind === 'list') {
      const s = styles.get('paragraph list bullet')
      b.items.forEach((t, i) => out.push(!b.numbered && s?.numbered ? line(run(t), `<${W('pStyle')} ${W('val')}="${esc(s.id)}"/>`) : line(`<${W('r')}><${W('t')}>${b.numbered ? `${i + 1}.` : '•'}</${W('t')}><${W('tab')}/></${W('r')}>${run(t)}`, `<${W('tabs')}><${W('tab')} ${W('val')}="left" ${W('pos')}="426"/></${W('tabs')}><${W('spacing')} ${W('after')}="60"/><${W('ind')} ${W('left')}="426" ${W('hanging')}="426"/>`)))
    } else if (b.kind === 'page-break') out.push(line(`<${W('r')}><${W('br')} ${W('type')}="page"/></${W('r')}>`))
    else if (b.kind === 'picture') { const xml = await pictureLine(word, pictures[b.file], b, W, line); out.push(xml, ...(b.caption ? [line(run(b.caption, `<${W('i')}/><${W('sz')} ${W('val')}="18"/>`), `<${W('spacing')} ${W('after')}="160"/>`)] : [])) }
    else out.push(table(b.rows, W, run, line), line(''))
  }
  main.cuts.put(at.from, at.to, out.join(''))
  work.changed.push({ place: at.where, was: '', now: short(`${blocks.length} new part${blocks.length === 1 ? '' : 's'}: ${blocks.map((b) => b.text ?? b.items?.join('; ') ?? (b.rows ? 'a table' : b.kind === 'picture' ? 'a picture' : '')).filter(Boolean).join(' / ')}`, 300) })
}

function table(rows, W, run, line) {
  const side = (n) => `<${W(n)} ${W('val')}="single" ${W('sz')}="4" ${W('space')}="0" ${W('color')}="BFBFBF"/>`
  const cell = (t, i) => `<${W('tc')}><${W('tcPr')}><${W('tcW')} ${W('w')}="${Math.floor(5000 / rows[0].length)}" ${W('type')}="pct"/>${i === 0 ? `<${W('shd')} ${W('val')}="clear" ${W('color')}="auto" ${W('fill')}="F2F2F0"/>` : ''}</${W('tcPr')}>${line(run(t, i === 0 ? `<${W('b')}/>` : ''), `<${W('spacing')} ${W('before')}="40" ${W('after')}="40"/>`)}</${W('tc')}>`
  return `<${W('tbl')}><${W('tblPr')}><${W('tblW')} ${W('w')}="5000" ${W('type')}="pct"/><${W('tblBorders')}>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('')}</${W('tblBorders')}></${W('tblPr')}><${W('tblGrid')}>${rows[0].map(() => `<${W('gridCol')}/>`).join('')}</${W('tblGrid')}>${rows.map((r, i) => `<${W('tr')}><${W('trPr')}><${W('cantSplit')}/>${i === 0 ? `<${W('tblHeader')}/>` : ''}</${W('trPr')}>${r.map((t) => cell(t, i)).join('')}</${W('tr')}>`).join('')}</${W('tbl')}>`
}

/** How wide the text of the page is, in pixels at 96 to the inch. */
function roomOf(word) {
  const s = [...word.stories[0].tree.root.all('w:sectPr')].at(-1)
  const n = (el, a, other) => Number(s?.child(el)?.attr(`w:${a}`) ?? other)
  return Math.max(200, Math.round((n('w:pgSz', 'w', 11906) - n('w:pgMar', 'left', 1440) - n('w:pgMar', 'right', 1440)) / 15))
}
let count = 0
async function pictureLine(word, picture, b, W, line) {
  if (!picture) no(`no-such-picture: ${String(b.file).slice(0, 40)}`)
  const size = pictureSize(picture.bytes)
  const room = roomOf(word) * (b.width === 'half' ? 0.5 : 1)
  const wide = Math.min(room, size.width, (size.width / size.height) * 720)
  const ending = size.type === 'png' ? 'png' : 'jpeg'
  let n = 1
  while (word.parts.has(`word/media/forge${n}.${ending}`)) n++
  const name = `word/media/forge${n}.${ending}`
  word.parts.put(name, picture.bytes)
  await word.parts.kindOfEnding(ending, `image/${ending}`)
  const id = await word.parts.link(word.main, 'image', name.replace(/^word\//, ''))
  const [cx, cy] = [Math.round(wide * EMU), Math.round((wide * size.height / size.width) * EMU)]
  const no_ = 90_000 + ++count
  const about = esc(b.caption || 'Picture')
  return line(`<${W('r')}><${W('drawing')}><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${no_}" name="Picture ${no_}" descr="${about}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${no_}" name="Picture ${no_}" descr="${about}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`.replace('</w:drawing></w:r>', `</${W('drawing')}></${W('r')}>`), `<${W('keepNext')}/><${W('spacing')} ${W('after')}="60"/>`)
}
