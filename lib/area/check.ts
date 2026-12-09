/**
 * Area statement checker (feature 8). Reads an area statement spreadsheet as
 * the indexer stores it ("# Sheet: NAME" then CSV rows) and recomputes what
 * it states:
 *   - every TOTAL / GRAND TOTAL against the sum of the rows above it;
 *   - every square metre / square foot pair (1 sq m = 10.7639 sq ft);
 *   - the FAR and ground coverage arithmetic of a label-value statement:
 *     net plot area, FAR achieved, total permissible FAR, maximum and
 *     remaining FAR area, coverage achieved and remaining.
 * Deterministic arithmetic only; it never guesses a relation it was not
 * written to check, and says how many numbers it checked.
 */

export const SQFT_PER_SQM = 10.7639

export interface AreaCheck {
  sheet: string
  /** Row label (or column header for a total) the stated number belongs to. */
  label: string
  kind: 'column_total' | 'unit_conversion' | 'plot_area' | 'far_area_total' | 'far_achieved' | 'far_permissible_total' | 'far_area_max' | 'far_area_remaining' | 'coverage_achieved' | 'coverage_remaining' | 'coverage_area_remaining'
  stated: number
  computed: number
  /** ok: reconciles. wrong: a high-precision check that fails. unreconciled: a total no run of rows explains (layout too irregular to call it an error). */
  status: 'ok' | 'wrong' | 'unreconciled'
  ok: boolean
  /** How the computed value was obtained, in words. */
  how: string
  /** Where the stated number sits in the sheet's rows. */
  row: number
  col: number
}

export interface SheetRows { name: string; rows: string[][] }

/** One CSV line into cells (quotes, doubled quotes, commas inside quotes). */
export function csvLine(line: string): string[] {
  const out: string[] = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') q = false; else cur += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { out.push(cur); cur = '' } else cur += ch
  }
  out.push(cur)
  return out.map((c) => c.trim())
}

export function parseSheets(text: string): SheetRows[] {
  const sheets: SheetRows[] = []
  let cur: SheetRows | null = null
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^#\s*Sheet:\s*(.*)$/.exec(line)
    if (m) { cur = { name: m[1].trim() || 'Sheet', rows: [] }; sheets.push(cur); continue }
    if (!line.trim()) continue
    if (!cur) { cur = { name: 'Sheet', rows: [] }; sheets.push(cur) }
    cur.rows.push(csvLine(line))
  }
  return sheets
}

/** A cell as a number, or null: "1,186.62" -> 1186.62; text, blanks and percentages -> null. */
export function num(cell: string | undefined): number | null {
  if (!cell) return null
  const t = cell.replace(/,/g, '').trim()
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  return Number(t)
}

function close(a: number, b: number, rel: number, abs: number): boolean {
  return Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)))
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d

function firstLabel(row: string[]): string {
  return row.find((c) => c && num(c) === null) ?? ''
}

const isTotalRow = (row: string[]) => /\btotal\b/i.test(row.slice(0, 3).join(' '))

// ── Tables: column totals and unit pairs ─────────────────────────────────────

/** A serial-number column: header says so, or the values run 1, 2, 3 ... */
function isSerialColumn(header: string, values: number[]): boolean {
  if (/^(s\.?\s*no\.?|sr\.?\s*no\.?|serial( no\.?)?|no\.?)$/i.test(header.trim())) return true
  return values.length >= 3 && values.every((v, i) => v === i + 1)
}

/**
 * Whether a stated total equals the sum of some unbroken run of rows ending
 * just above it, in this column or the next one either side (merged label
 * cells shift a total row by a column). Real statements total a section, a
 * block, or everything above; any of those is a correct total.
 */
function totalExplained(stated: number, rows: string[][], dataIdx: number[], col: number): { ok: boolean; sum: number; n: number } {
  let best = { ok: false, sum: NaN, n: 0 }
  for (const c of [col, col - 1, col + 1]) {
    if (c < 0) continue
    let sum = 0, n = 0
    for (let k = dataIdx.length - 1; k >= 0; k--) {
      const v = num(rows[dataIdx[k]][c])
      if (v === null) continue
      sum += v; n++
      if (n >= 2 && (close(stated, sum, 0.001, 0.05) || close(stated, sum * SQFT_PER_SQM, 0.002, 0.5))) return { ok: true, sum: close(stated, sum, 0.001, 0.05) ? sum : sum * SQFT_PER_SQM, n }
    }
    if (c === col) best = { ok: false, sum, n }
  }
  return best
}

/** Share of rows that must show the sq m to sq ft ratio before two columns are treated as a pair (0.6 gave false pairs on real sheets). */
const PAIR_SHARE = 0.8
/** The same when the header says square feet at that column. */
const PAIR_SHARE_WITH_HEADER = 0.5

/** Smallest square metre value used to detect or check a pair: hectare and acre columns hold small numbers that can fit the ratio by chance (seen on a real plotting sheet). */
const MIN_PAIR_SQM = 5

/**
 * A conversion slip is near the right value. A value far off (1 where 44,206
 * is due; 71,982,000 where 27,771 is due) or exactly double or half (two
 * square-foot columns read crossed) is some other quantity in that cell, not
 * a wrong conversion: seen on the firm's sheets, so those are left unreconciled.
 */
export function conversionSlip(stated: number, want: number): boolean {
  if (want <= 0 || stated <= 0) return false
  const r = stated / want
  if (r <= 0.5 || r >= 2) return false
  return !(Math.abs(r - 2) < 0.01 || Math.abs(r - 0.5) < 0.005)
}

const AREA_HEADER = /area|sq\.?\s*(m|ft)|sqm|sqft|carpet|built|super/i

function tableChecks(sheet: SheetRows): AreaCheck[] {
  const out: AreaCheck[] = []
  const rows = sheet.rows
  const firstData = rows.findIndex((r, i) => i > 0 && !isTotalRow(r) && r.some((c) => num(c) !== null))
  if (firstData < 1) return out
  const header = rows[firstData - 1]
  const dataRows: number[] = []
  for (let i = firstData; i < rows.length; i++) {
    const r = rows[i]
    if (!isTotalRow(r)) { if (r.some((c) => num(c) !== null)) dataRows.push(i); continue }
    for (let c = 1; c < r.length; c++) {
      const stated = num(r[c])
      if (stated === null) continue
      const colVals = dataRows.map((j) => num(rows[j][c])).filter((v): v is number => v !== null)
      if (colVals.length < 2 || isSerialColumn(header[c] ?? '', colVals)) continue
      const e = totalExplained(stated, rows, dataRows, c)
      const label = `${firstLabel(r) || 'TOTAL'}: ${header[c] || `column ${c + 1}`}`
      // Flag only an area column whose total matches no run of rows: a count or a note in a total row is not an area total.
      if (!e.ok && !AREA_HEADER.test(`${header[c] ?? ''} ${firstLabel(r)}`)) continue
      out.push({ sheet: sheet.name, row: i, col: c, label, kind: 'column_total', stated, computed: round(e.sum), status: e.ok ? 'ok' : 'unreconciled', ok: e.ok, how: e.ok ? `sum of the ${e.n} rows above it` : `the ${e.n} rows above it add up to ${round(e.sum, 2)}; no unbroken run of them gives the stated total` })
    }
  }
  // Unit pairs found from the data: column f is column m in square feet when
  // f = m x 10.7639 on most rows. Header text is not trusted (commas inside
  // unquoted header cells shift it in real statements).
  const width = Math.max(...rows.map((r) => r.length))
  for (let m = 0; m < width; m++) {
    for (let f = 0; f < width; f++) {
      if (m === f) continue
      const pairs = dataRows.map((i) => [num(rows[i][m]), num(rows[i][f]), i] as const).filter(([a, b]) => a !== null && b !== null && a >= MIN_PAIR_SQM) as Array<readonly [number, number, number]>
      if (pairs.length < 3) continue
      const hits = pairs.filter(([a, b]) => close(b, a * SQFT_PER_SQM, 0.002, 0.5)).length
      // A header that says square feet at (or next to) the column lets a pair with a few wrong rows still count.
      const saysFt = [f - 1, f, f + 1].some((k) => /sq\.?\s*f(ee)?t|sqft|ft2/i.test(header[k] ?? ''))
      if (hits < 2 || hits / pairs.length < (saysFt ? PAIR_SHARE_WITH_HEADER : PAIR_SHARE)) continue
      for (const [a, b, i] of pairs) {
        const want = a * SQFT_PER_SQM
        const ok = close(b, want, 0.002, 0.5)
        out.push({ sheet: sheet.name, row: i, col: f, label: `${firstLabel(rows[i])}: ${header[f] || `column ${f + 1}`}`, kind: 'unit_conversion', stated: b, computed: round(want, 2), status: ok ? 'ok' : conversionSlip(b, want) ? 'wrong' : 'unreconciled', ok, how: `${a} sq m x ${SQFT_PER_SQM}` })
      }
    }
  }
  return out
}

// ── Label-value statements: FAR and coverage arithmetic ──────────────────────

interface Entry { label: string; value: number; key: string; row: number; col: number }

/** Label-value rows, split into blocks where a label repeats (one block per scheme: hotel, group housing). */
function labelBlocks(sheet: SheetRows): Entry[][] {
  const blocks: Entry[][] = [[]]
  for (const [ri, r] of sheet.rows.entries()) {
    const nums = r.map(num).filter((v): v is number => v !== null)
    const label = firstLabel(r)
    if (!label || nums.length !== 1 || r.findIndex((c) => num(c) !== null) < r.indexOf(label)) {
      if (label && nums.length === 0 && blocks[blocks.length - 1].length) blocks.push([])
      continue
    }
    const key = label.toLowerCase().replace(/\s+/g, ' ').trim()
    if (blocks[blocks.length - 1].some((e) => e.key === key)) blocks.push([])
    blocks[blocks.length - 1].push({ label, value: nums[0], key, row: ri, col: r.findIndex((c) => num(c) !== null) })
  }
  return blocks.filter((b) => b.length >= 3)
}

function labelChecks(sheet: SheetRows): AreaCheck[] {
  const out: AreaCheck[] = []
  for (const block of labelBlocks(sheet)) {
    const find = (re: RegExp, not?: RegExp) => block.find((e) => re.test(e.key) && !(not && not.test(e.key)))
    const all = (re: RegExp, not?: RegExp) => block.filter((e) => re.test(e.key) && !(not && not.test(e.key)))
    const push = (e: Entry | undefined, kind: AreaCheck['kind'], computed: number | null, how: string, rel = 0.005, abs = 0.001) => {
      if (!e || computed === null || !Number.isFinite(computed)) return
      const ok = close(e.value, computed, rel, abs)
      out.push({ sheet: sheet.name, row: e.row, col: e.col, label: e.label, kind, stated: e.value, computed: round(computed, 4), status: ok ? 'ok' : 'wrong', ok, how })
    }
    const gross = find(/total (plot )?area.*(registry|deed|record)|gross plot area/)
    const minus = find(/subtract|deduct|road widening|surrender/)
    const plot = find(/(final|net) plot area|^plot area$/)
    if (gross && minus) push(plot, 'plot_area', gross.value - minus.value, `${gross.label} minus ${minus.label}`)
    const p = plot?.value ?? null

    const parts = all(/total far area of|far area of .*block/)
    const achievedArea = find(/far area achieved|total far area$|total built.?up area/)
    if (parts.length >= 2) push(achievedArea, 'far_area_total', parts.reduce((a, b) => a + b.value, 0), `sum of ${parts.map((x) => x.label).join(', ')}`, 0.001, 0.05)
    if (p) push(find(/^far achieved|far achieved$/), 'far_achieved', achievedArea ? achievedArea.value / p : null, `${achievedArea?.label} / ${plot!.label}`)

    const farParts = all(/(permissible|additional|green|purchasable|premium|incentive).*far|far.*(permissible|additional)/, /total|maximum|remaining|area/)
    const farTotal = find(/total far permissible|total permissible far|max(imum)? far$/)
    if (farParts.length >= 2) push(farTotal, 'far_permissible_total', farParts.reduce((a, b) => a + b.value, 0), `sum of ${farParts.map((x) => x.label).join(', ')}`)
    const maxArea = find(/maximum far area|max(imum)? (permissible )?built.?up area/)
    if (p && farTotal) push(maxArea, 'far_area_max', farTotal.value * p, `${farTotal.label} x ${plot!.label}`, 0.001, 0.05)
    if (maxArea && achievedArea) push(find(/far area remaining|remaining far area|balance far area/), 'far_area_remaining', maxArea.value - achievedArea.value, `${maxArea.label} minus ${achievedArea.label}`, 0.001, 0.05)

    const covArea = find(/total coverage|ground coverage area$|footprint/, /remaining|permissible/)
    const covAchieved = find(/ground coverage achieved|coverage achieved/)
    if (p && covArea) push(covAchieved, 'coverage_achieved', covArea.value / p, `${covArea.label} / ${plot!.label}`)
    const covPermissible = find(/permissible (ground )?coverage/)
    const covRemaining = find(/remaining (ground )?coverage$/)
    if (covPermissible && covAchieved) push(covRemaining, 'coverage_remaining', covPermissible.value - covAchieved.value, `${covPermissible.label} minus ${covAchieved.label}`)
    if (p && covRemaining) push(find(/remaining (ground )?coverage area/), 'coverage_area_remaining', covRemaining.value * p, `${covRemaining.label} x ${plot!.label}`, 0.002, 0.5)
  }
  return out
}

export interface AreaReport {
  sheets: Array<{ name: string; rows: string[][]; checks: AreaCheck[] }>
  checked: number
  wrong: number
  unreconciled: number
}

export function checkAreaStatement(text: string): AreaReport {
  const sheets = parseSheets(text).map((s) => ({ name: s.name, rows: s.rows, checks: [...tableChecks(s), ...labelChecks(s)] }))
  const all = sheets.flatMap((s) => s.checks)
  return { sheets, checked: all.length, wrong: all.filter((c) => c.status === 'wrong').length, unreconciled: all.filter((c) => c.status === 'unreconciled').length }
}
