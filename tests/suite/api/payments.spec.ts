/**
 * Project payments: per sq ft and fixed fees, GST, TDS, area revisions,
 * receipts, allocation, reversal, duplicates, races, the append-only history
 * and the database guards behind it. Amounts are in paise (L = 100).
 */
import { expect, test } from '@playwright/test'

import { as, call } from '../support/api'
import { closeDb, db } from '../support/db'
import { SCHEMA } from '../support/env'
import { fx, tag } from '../support/fixtures'

test.afterAll(closeDb)
const ORG = 'trijya' as const
const L = 100
const P = (pid: string, sub = '') => `/api/projects/${pid}/payments${sub}`
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

const STD = [
  ['Architecture design', 'Advance, with Letter of Appointment', 10], ['Architecture design', 'At start of sanction drawings', 5],
  ['Architecture design', 'Sanction submitted', 5], ['Architecture design', 'Layout plans', 10], ['Architecture design', 'Exterior 3D', 5],
  ['Architecture design', 'Architectural drawings', 5], ['Structural design', 'Foundation drawings', 5], ['Structural design', 'Complete structural', 5],
  ['MEP design', 'Plumbing', 5], ['MEP design', 'Electrical, HVAC, fire', 5],
  ['Interior design', 'Interior views', 25], ['Interior design', 'Interior working drawings', 10], ['Interior design', 'On completion', 5],
].map(([group, name, rate]) => ({ group, name, rate: String(rate) }))

async function project(): Promise<string> {
  const f = fx(ORG)
  const r = await call(await as(ORG, 'admin'), 'POST', '/api/projects', { name: tag('pay'), status: 'ACTIVE', priority: 'MEDIUM', leadId: f.users.lead.id, memberIds: [f.users.emp.id] })
  expect(r.status).toBe(201)
  return r.data.id
}

test.describe('access', () => {
  test('only admins; the project lead and members are refused; unknown project is 404', async () => {
    const pid = fx(ORG).project.id
    expect((await call(null, 'GET', P(pid))).status).toBe(401)
    for (const who of ['lead', 'emp', 'client'] as const) {
      expect((await call(await as(ORG, who), 'GET', P(pid))).status, who).toBe(403)
      expect((await call(await as(ORG, who), 'POST', P(pid, '/receipts'), { receivedOn: today, amount: '1', mode: 'BANK' })).status, who).toBe(403)
    }
    expect((await call(await as(ORG, 'admin'), 'GET', P('cl0nope00000000000000000'))).status).toBe(404)
  })
})

test.describe('per sq ft fee with GST, TDS and area revision', () => {
  test.describe.configure({ mode: 'serial' })
  let A = ''
  let s: any

  test('setup validation', async () => {
    A = await project()
    const adm = await as(ORG, 'admin')
    for (const body of [
      { basis: 'PER_SQFT', area: '0', gstPercent: '18', stages: STD },
      { basis: 'PER_SQFT', area: '12,500', gstPercent: '18', stages: [] },
      { basis: 'PER_SQFT', area: '12,500', gstPercent: '101', stages: STD },
      { basis: 'PER_SQFT', area: '12,500', gstPercent: '18', stages: [{ name: 'x', rate: '-1' }] },
      { basis: 'PER_SQFT', area: '12,500', gstPercent: '18', stages: [{ name: '', rate: '5' }] },
      { basis: 'PER_SQFT', area: '12,500', gstPercent: '18', stages: Array.from({ length: 101 }, (_, i) => ({ name: `s${i}`, rate: '1' })) },
      { basis: 'BARTER' },
    ]) {
      const r = await call(adm, 'POST', P(A), body)
      expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(400)
    }
  })

  test('Rs 100/sq ft x 12,500 + landscape 7,50,000, GST 18%', async () => {
    const r = await call(await as(ORG, 'admin'), 'POST', P(A), { basis: 'PER_SQFT', area: '12,500', gstPercent: '18', stages: [...STD, { group: 'Landscape', name: 'Landscape design', amount: '7,50,000' }] })
    expect(r.status, r.error ?? '').toBe(201)
    s = r.data
    expect(s.totals.fee).toBe(2000000 * L)
    expect(s.totals.gst).toBe(360000 * L)
    expect(s.totals.payable).toBe(2360000 * L)
    expect(s.phases).toHaveLength(14)
    expect(s.phases[0]).toMatchObject({ amount: 125000 * L, gst: 22500 * L, gross: 147500 * L })
    expect((await call(await as(ORG, 'admin'), 'POST', P(A), { basis: 'FIXED', fee: '1' })).status, 'second setup').toBe(409)
  })

  test('receipt with TDS pays a stage in full; over-payment and negative TDS refused', async () => {
    const adm = await as(ORG, 'admin')
    const adv = s.phases[0]
    expect((await call(adm, 'POST', P(A, '/receipts'), { receivedOn: today, amount: '1,35,000', tds: '-5', mode: 'BANK' })).status).toBe(400)
    expect((await call(adm, 'POST', P(A, '/receipts'), { receivedOn: today, amount: '1,35,000', tds: '12,500', mode: 'BANK', allocations: [{ phaseId: adv.id, amount: '1,47,501' }] })).status).toBe(400)
    const r = await call(adm, 'POST', P(A, '/receipts'), { receivedOn: today, amount: '1,35,000', tds: '12,500', mode: 'BANK', reference: 'UTR1', allocations: [{ phaseId: adv.id, amount: '1,47,500' }] })
    expect(r.status, r.error ?? '').toBe(201)
    s = r.data
    expect(s.phases[0].status).toBe('PAID')
    expect(s.totals).toMatchObject({ received: 135000 * L, tds: 12500 * L, credited: 147500 * L, outstanding: 2212500 * L })
  })

  test('area revision recomputes rate stages, keeps fixed ones, refuses cuts below what is paid', async () => {
    const adm = await as(ORG, 'admin')
    expect((await call(adm, 'POST', P(A, '/fee-changes'), { kind: 'AREA_REVISION', area: '10,000', reason: 'smaller' })).status).toBe(400)
    expect((await call(adm, 'POST', P(A, '/fee-changes'), { kind: 'AREA_REVISION', area: '12,500', reason: 'same' })).status).toBe(400)
    expect((await call(adm, 'POST', P(A, '/fee-changes'), { kind: 'AREA_REVISION', area: '15,000' })).status, 'reason required').toBe(400)
    const r = await call(adm, 'POST', P(A, '/fee-changes'), { kind: 'AREA_REVISION', area: '15,000', reason: 'Final drawings' })
    expect(r.status).toBe(201)
    s = r.data
    expect(s.totals.fee).toBe(2250000 * L)
    expect(s.phases.find((p: any) => p.group === 'Landscape').amount).toBe(750000 * L)
    expect(s.phases[0]).toMatchObject({ gross: 177000 * L, balance: 29500 * L, status: 'PART_PAID' })
  })

  test('history records every step in words', async () => {
    const hist = (await call(await as(ORG, 'admin'), 'GET', P(A))).data.history as Array<{ action: string; summary: string; userName: string }>
    expect(hist.some((h) => h.action === 'SETUP')).toBe(true)
    expect(hist.some((h) => h.summary.includes('TDS'))).toBe(true)
    expect(hist.some((h) => h.action === 'AREA_REVISION')).toBe(true)
    expect(hist.every((h) => h.userName && h.summary && !h.summary.includes('undefined'))).toBe(true)
  })
})

test.describe('fixed fee, duplicates, reversal, allocation', () => {
  test.describe.configure({ mode: 'serial' })
  let B = ''
  let phaseId = ''
  let rc = ''

  test('fixed 10,00,000 + 18% GST', async () => {
    B = await project()
    const adm = await as(ORG, 'admin')
    for (const fee of ['0', '-5', 'abc', '1,00,00,00,00,00,001', '10.123']) {
      expect((await call(adm, 'POST', P(B), { basis: 'FIXED', fee })).status, fee).toBe(400)
    }
    const r = await call(adm, 'POST', P(B), { basis: 'FIXED', fee: '10,00,000', gstPercent: '18' })
    expect(r.status).toBe(201)
    expect(r.data.totals.payable).toBe(1180000 * L)
    const ph = await call(adm, 'POST', P(B, '/phases'), { name: 'Half', amount: '5,00,000' })
    expect(ph.data.phases[0].gross).toBe(590000 * L)
    phaseId = ph.data.phases[0].id
    expect((await call(adm, 'POST', P(B, '/phases'), { name: 'x', rate: '5' })).status, 'rate stage on fixed fee').toBe(400)
    expect((await call(adm, 'POST', P(B, '/phases'), { name: 'bad date', amount: '1', dueDate: '2027-02-30' })).status).toBe(400)
  })

  test('receipts: future date, bad mode, another project’s stage are refused; duplicates need confirmation', async () => {
    const adm = await as(ORG, 'admin')
    const future = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10)
    expect((await call(adm, 'POST', P(B, '/receipts'), { receivedOn: future, amount: '1000', mode: 'BANK' })).status).toBe(400)
    expect((await call(adm, 'POST', P(B, '/receipts'), { receivedOn: today, amount: '1000', mode: 'BITCOIN' })).status).toBe(400)
    const other = (await call(adm, 'GET', P(fx(ORG).project.id))).data
    const foreignPhase = other?.phases?.[0]?.id ?? 'cl0nope00000000000000000'
    expect((await call(adm, 'POST', P(B, '/receipts'), { receivedOn: today, amount: '1000', mode: 'BANK', allocations: [{ phaseId: foreignPhase, amount: '1000' }] })).status).toBe(400)
    const first = await call(adm, 'POST', P(B, '/receipts'), { receivedOn: today, amount: '50,000', mode: 'BANK', reference: 'UTR-77', allocations: [{ phaseId, amount: '50,000' }] })
    expect(first.status).toBe(201)
    rc = first.data.receipts[0].id
    const dup = await call(adm, 'POST', P(B, '/receipts'), { receivedOn: today, amount: '50,000', mode: 'BANK', reference: 'utr-77' })
    expect(dup.status).toBe(409)
    expect(dup.json.code).toBe('DUPLICATE')
  })

  test('reversal needs a reason, removes the money, cannot be repeated or used again', async () => {
    const adm = await as(ORG, 'admin')
    expect((await call(adm, 'POST', P(B, `/receipts/${rc}/reverse`), {})).status).toBe(400)
    const r = await call(adm, 'POST', P(B, `/receipts/${rc}/reverse`), { reason: 'Entered by mistake' })
    expect(r.status).toBe(200)
    expect(r.data.totals.received).toBe(0)
    expect((await call(adm, 'POST', P(B, `/receipts/${rc}/reverse`), { reason: 'again' })).status).toBe(409)
    expect((await call(adm, 'POST', P(B, `/receipts/${rc}/allocate`), { allocations: [{ phaseId, amount: '1' }] })).status).toBe(409)
    expect((await call(adm, 'POST', P(fx(ORG).project.id, `/receipts/${rc}/reverse`), { reason: 'wrong project' })).status).toBe(404)
  })

  test('paise-exact: 3 x 3,33,333.33 + 0.01 = 10,00,000', async () => {
    const C = await project()
    const adm = await as(ORG, 'admin')
    await call(adm, 'POST', P(C), { basis: 'FIXED', fee: '10,00,000' })
    for (const a of ['3,33,333.33', '3,33,333.33', '3,33,333.33', '0.01']) await call(adm, 'POST', P(C, '/phases'), { name: `p ${a}`, amount: a })
    const r = await call(adm, 'GET', P(C))
    expect(r.data.totals.phasesTotal).toBe(1000000 * L)
    expect(r.data.warnings).toEqual([])
  })
})

test.describe('races', () => {
  test('10 simultaneous payments into a 30,000 stage: exactly 3 are counted, never over-paid', async () => {
    test.setTimeout(240_000)
    const C = await project()
    const adm = await as(ORG, 'admin')
    const sup = await as(ORG, 'super')
    await call(adm, 'POST', P(C), { basis: 'FIXED', fee: '1,00,000' })
    const ph = await call(adm, 'POST', P(C, '/phases'), { name: 'Small', amount: '30,000' })
    const phaseId = ph.data.phases[0].id
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => call(i % 2 ? adm : sup, 'POST', P(C, '/receipts'), {
      receivedOn: today, amount: '10,000', mode: 'BANK', reference: `R${i}`, confirmDuplicate: true, allocations: [{ phaseId, amount: '10,000' }],
    })))
    const after = (await call(adm, 'GET', P(C))).data
    expect(rs.filter((x) => x.status === 201)).toHaveLength(3)
    expect(after.phases[0].received).toBe(30000 * L)
    expect(rs.filter((x) => x.status !== 201).every((x) => x.status === 400 || x.status === 503), rs.map((x) => x.status).join(',')).toBe(true)
  })

  test('3 simultaneous setups: one fee, the others 409', async () => {
    const C = await project()
    const adm = await as(ORG, 'admin')
    const rs = await Promise.all([1, 2, 3].map(() => call(adm, 'POST', P(C), { basis: 'FIXED', fee: '5000' })))
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409])
  })
})

test.describe('database guards (append-only money records)', () => {
  const S = `"${SCHEMA}"`
  async function attempt(sql: string): Promise<string | null> {
    try {
      await db().$transaction(async (tx) => { await tx.$executeRawUnsafe(sql); throw new Error('__ROLLBACK__') })
      return null
    } catch (e) {
      const m = (e as Error).message
      return m.includes('__ROLLBACK__') ? null : m
    }
  }
  const one = async (t: string, where = '') =>
    ((await db().$queryRawUnsafe(`SELECT id FROM ${S}."${t}" ${where} LIMIT 1`)) as Array<{ id: string }>)[0]?.id

  test('receipts, fee changes, allocations and history cannot be edited or deleted', async () => {
    const live = await one('PaymentReceipt', 'WHERE "reversedAt" IS NULL')
    const rev = await one('PaymentReceipt', 'WHERE "reversedAt" IS NOT NULL')
    const fc = await one('PaymentFeeChange')
    const al = await one('PaymentAllocation')
    const lg = await one('PaymentAuditLog')
    test.skip(!live || !rev || !fc || !al || !lg, 'needs payment rows; run the payment flows first')
    const blocked = [
      `UPDATE ${S}."PaymentReceipt" SET amount = 1 WHERE id = '${live}'`,
      `UPDATE ${S}."PaymentReceipt" SET tds = tds + 1 WHERE id = '${live}'`,
      `DELETE FROM ${S}."PaymentReceipt" WHERE id = '${live}'`,
      `UPDATE ${S}."PaymentReceipt" SET "reversedAt" = now() WHERE id = '${live}'`,
      `UPDATE ${S}."PaymentReceipt" SET "reversedAt" = NULL, "reversedById" = NULL, "reversalReason" = NULL WHERE id = '${rev}'`,
      `UPDATE ${S}."PaymentFeeChange" SET "amountDelta" = 1 WHERE id = '${fc}'`,
      `DELETE FROM ${S}."PaymentFeeChange" WHERE id = '${fc}'`,
      `UPDATE ${S}."PaymentAllocation" SET amount = amount + 1 WHERE id = '${al}'`,
      `DELETE FROM ${S}."PaymentAllocation" WHERE id = '${al}'`,
      `UPDATE ${S}."PaymentAuditLog" SET action = 'X' WHERE id = '${lg}'`,
      `DELETE FROM ${S}."PaymentAuditLog" WHERE id = '${lg}'`,
      `TRUNCATE ${S}."PaymentAuditLog"`,
    ]
    for (const sql of blocked) expect(await attempt(sql), sql).not.toBeNull()
    // The one legitimate change, a complete reversal, still works.
    expect(await attempt(`UPDATE ${S}."PaymentReceipt" SET "reversedAt" = now(), "reversedById" = "createdById", "reversalReason" = 'ok' WHERE id = '${live}'`)).toBeNull()
  })
})
