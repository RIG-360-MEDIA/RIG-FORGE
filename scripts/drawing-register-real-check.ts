// Real-data check of the drawing register on the sandbox: measures the file-name parser on the
// firm's real index, imports sheets from a real NAS folder into a real project, adds revisions and
// two transmittals (one carrying a superseded revision), checks the matrix, then deletes every row
// it made. Usage: node --env-file=.env.local --import tsx scripts/drawing-register-real-check.ts "<NAS folder>"
// (a project folder whose files carry sheet numbers, e.g. Revit sheet exports in dated issue folders).
import { prisma } from '@/lib/db'
import { runWithOrg } from '@/lib/tenant-context'
import { COLLECTION, listDocumentPaths } from '@/lib/rag/qdrant'
import { groupForImport, looksLikeDrawing, parseDrawingFileName } from '@/lib/drawings/filename'
import { buildMatrix, validateRevision, validateTransmittal } from '@/lib/drawings/rules'
import { addRevision, createTransmittal, importSheets, loadRegister } from '@/lib/drawings/store'

const FOLDER = process.argv[2]
if (!FOLDER?.startsWith('/')) { console.error('Pass a NAS folder, e.g. "/Architecture/01RESIDENTIAL/<project>"'); process.exit(2) }
const must = <T>(r: { value: T } | { error: string }): T => { if ('error' in r) throw new Error(r.error); return r.value }
const check = (ok: boolean, what: string) => { console.log(ok ? 'PASS' : 'FAIL', what); if (!ok) process.exitCode = 1 }

runWithOrg('trijya', async () => {
  // 1. Parser on the real index
  const all = await listDocumentPaths('trijya', COLLECTION)
  const files = all.filter((p) => /\.(pdf|dwg|dxf)$/i.test(p))
  const drawings = files.filter((p) => looksLikeDrawing(p.split('/').pop() ?? ''))
  const parsed = drawings.map((p) => parseDrawingFileName(p))
  const ok = parsed.filter((r) => r.ok)
  const withRev = ok.filter((r) => r.ok && r.value.revision)
  const pct = (n: number) => `${((100 * n) / Math.max(1, drawings.length)).toFixed(1)}%`
  console.log(`index: ${all.length} documents, ${files.length} pdf/dwg/dxf, ${drawings.length} look like drawings`)
  console.log(`parsed number+title: ${ok.length} (${pct(ok.length)}); with a revision code too: ${withRev.length} (${pct(withRev.length)})`)
  const reasons = parsed.reduce<Record<string, number>>((m, r) => (r.ok ? m : { ...m, [r.reason]: (m[r.reason] ?? 0) + 1 }), {})
  console.log('failures by reason:', JSON.stringify(reasons))

  // 2. Import a real folder into a real project
  const project = await prisma.project.findFirst({ where: { isActive: true }, select: { id: true } })
  const user = await prisma.user.findFirst({ where: { isActive: true }, select: { id: true } })
  if (!project || !user) throw new Error('no project/user in the trijya sandbox')
  const before = await loadRegister(project.id)
  const known = new Set(before.sheets.map((s) => s.number))
  const inFolder = all.filter((p) => p.toLowerCase().startsWith(FOLDER!.toLowerCase() + '/') && looksLikeDrawing(p.split('/').pop() ?? ''))
  const g = groupForImport(inFolder)
  const fresh = g.sheets.filter((s) => !known.has(s.number))
  console.log(`folder: ${inFolder.length} drawing files -> ${g.sheets.length} sheets (${fresh.length} new to this project), ${g.failed.length} not parsed`)
  if (fresh.length < 2) throw new Error('folder gives fewer than two new sheets; pass another folder')
  const madeSheets: string[] = []
  try {
    const res = await importSheets(project.id, user.id, fresh, new Date('2026-12-09T00:00:00.000Z'))
    const reg1 = await loadRegister(project.id)
    const mine = reg1.sheets.filter((s) => !known.has(s.number))
    madeSheets.push(...mine.map((s) => s.id))
    check(res.created === fresh.length && mine.length === fresh.length, `import created ${res.created} sheets`)
    const again = await importSheets(project.id, user.id, fresh, new Date('2026-12-09T00:00:00.000Z'))
    check(again.created === 0 && again.revisionsAdded === 0 && again.unchanged === fresh.length, 'second import changes nothing')

    // 3. Revisions and two transmittals, one with a superseded revision
    const [a, b] = mine
    const aR0 = reg1.revisions.find((r) => r.sheetId === a.id)!
    const d0 = aR0.date.toISOString().slice(0, 10)
    const t1 = await createTransmittal(project.id, user.id, must(validateTransmittal({ date: d0, toName: 'Client', toCompany: 'TEST client', purpose: 'for_approval', items: [{ sheetId: a.id, revision: aR0.code }, { sheetId: b.id, revision: b.currentRevision }] })))
    await addRevision(project.id, a.id, user.id, must(validateRevision({ code: 'R1', date: '2026-12-01', description: 'TEST: stair widened' })))
    const t2 = await createTransmittal(project.id, user.id, must(validateTransmittal({ date: '2026-12-05', toName: 'Site', toCompany: 'TEST contractor', purpose: 'for_construction', items: [{ sheetId: a.id, revision: aR0.code }] })))
    check(/^T-\d{3,}$/.test(t1.number) && Number(t2.number.slice(2)) === Number(t1.number.slice(2)) + 1, `transmittals numbered ${t1.number}, ${t2.number}`)
    let refused = false
    try { await createTransmittal(project.id, user.id, must(validateTransmittal({ date: '2026-12-06', toName: 'X', purpose: 'for_information', items: [{ sheetId: a.id, revision: 'R9' }] }))) } catch { refused = true }
    check(refused, 'a revision the register does not know is refused')

    // 4. The matrix
    const reg = await loadRegister(project.id)
    const sheets = reg.sheets.filter((s) => madeSheets.includes(s.id))
    const ts = reg.transmittals.filter((t) => t.id === t1.id || t.id === t2.id)
    const m = buildMatrix(sheets as never, reg.revisions.filter((r) => madeSheets.includes(r.sheetId)), ts as never, reg.items.filter((i) => i.transmittalId === t1.id || i.transmittalId === t2.id))
    const rowA = m.rows.find((r) => r.sheet.id === a.id)!
    check(rowA.latest === 'R1', `sheet ${a.number} latest is R1 (got ${rowA.latest})`)
    check(rowA.cells[t2.id]?.superseded === true && rowA.cells[t1.id]?.superseded === false, `${t2.number} flagged as sending superseded ${aR0.code}; ${t1.number} not`)
    check(m.supersededSent === 1, 'exactly one superseded issue')
    check(m.neverIssued === sheets.length - 2, `${m.neverIssued} sheets never issued`)
    const holds = Object.fromEntries(rowA.holdings.map((h) => [h.recipient, h.current]))
    check(holds['test client'] === false && holds['test contractor'] === false, 'both recipients hold an out-of-date revision of the changed sheet')
    console.log('matrix:', m.rows.map((r) => `${r.sheet.number}[${r.latest}] ${m.columns.map((c) => r.cells[c.id]?.revision ?? '.').join(' ')}${r.cells[t2.id]?.superseded ? ' (superseded sent)' : ''}`).join(' | '))
  } finally {
    const tids = (await prisma.transmittalItem.findMany({ where: { sheetId: { in: madeSheets } }, select: { transmittalId: true } })).map((i) => i.transmittalId)
    await prisma.transmittalItem.deleteMany({ where: { transmittalId: { in: tids } } })
    await prisma.transmittal.deleteMany({ where: { id: { in: tids } } })
    await prisma.drawingRevision.deleteMany({ where: { sheetId: { in: madeSheets } } })
    await prisma.drawingSheet.deleteMany({ where: { id: { in: madeSheets } } })
    const after = await loadRegister(project.id)
    check(after.sheets.length === before.sheets.length && after.transmittals.length === before.transmittals.length && after.revisions.length === before.revisions.length && after.items.length === before.items.length, 'cleaned: register back to how it was')
  }
}).catch((e) => { console.error('FAILED', e.message); process.exit(1) }).finally(() => prisma.$disconnect())
