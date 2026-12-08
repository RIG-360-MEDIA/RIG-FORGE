'use client'

import { useState } from 'react'

import { Field, btn, inputCls } from './ui'

export interface RuleView {
  id: string
  ruleTableId: string | null
  parameter: string
  useType: string
  terrain: string | null
  plotAreaRange: string | null
  roadWidthRange: string | null
  value: string | null
  valueText: string | null
  unitPrinted: string | null
  unitSi: string
  page: number
  originalText: string
  originalLanguage: string | null
  effectiveFrom: string | null
  effectiveTo: string | null
  supersedesRuleId: string | null
  reviewStatus: string
  version: number
}

const PARAMS = ['far', 'ground_coverage', 'setback_front', 'setback_rear', 'setback_side1', 'setback_side2', 'height', 'floors', 'parking', 'other']
const UNITS = ['ratio', 'percent', 'm', 'count', 'storeys', 'none']

/** '[150,250)' -> {lo:'150', hi:'250'} for the form. */
function bandToForm(lit: string | null): { lo: string; hi: string } {
  const m = lit ? /^[[(]\s*([^,]*)\s*,\s*([^\])]*)\s*[\])]$/.exec(lit) : null
  return { lo: m?.[1]?.trim() ?? '', hi: m?.[2]?.trim() ?? '' }
}

export type RuleFormValues = Record<string, unknown>

/**
 * Add or edit a rule row. Bands are entered as "from" (included) and "to"
 * (not included): plot area in square metres, road width in metres.
 */
export default function RuleForm({ initial, tables, submitLabel, busy, onSubmit, onCancel }: {
  initial?: Partial<RuleView>
  tables: Array<{ id: string; title: string | null; pageFrom: number; pageTo: number }>
  submitLabel: string
  busy: boolean
  onSubmit: (values: RuleFormValues) => void
  onCancel: () => void
}) {
  const plot = bandToForm(initial?.plotAreaRange ?? null)
  const road = bandToForm(initial?.roadWidthRange ?? null)
  const [v, setV] = useState<Record<string, string>>({
    ruleTableId: initial?.ruleTableId ?? '',
    parameter: initial?.parameter ?? 'far',
    useType: initial?.useType ?? 'residential',
    terrain: initial?.terrain ?? '',
    plotLo: plot.lo, plotHi: plot.hi, roadLo: road.lo, roadHi: road.hi,
    value: initial?.value ?? '',
    valueText: initial?.valueText ?? '',
    unitPrinted: initial?.unitPrinted ?? '',
    unitSi: initial?.unitSi ?? 'ratio',
    page: initial?.page ? String(initial.page) : '',
    originalText: initial?.originalText ?? '',
    originalLanguage: initial?.originalLanguage ?? '',
    effectiveFrom: initial?.effectiveFrom ?? '',
    effectiveTo: initial?.effectiveTo ?? '',
  })
  const set = (k: string) => (e: { target: { value: string } }) => setV((s) => ({ ...s, [k]: e.target.value }))

  function submit() {
    onSubmit({
      ruleTableId: v.ruleTableId || null,
      parameter: v.parameter,
      useType: v.useType,
      terrain: v.terrain || null,
      plotAreaRange: { lo: v.plotLo, hi: v.plotHi },
      roadWidthRange: { lo: v.roadLo, hi: v.roadHi },
      value: v.value,
      valueText: v.valueText,
      unitPrinted: v.unitPrinted,
      unitSi: v.unitSi,
      page: v.page,
      originalText: v.originalText,
      originalLanguage: v.originalLanguage,
      effectiveFrom: v.effectiveFrom,
      effectiveTo: v.effectiveTo,
    })
  }

  return (
    <div className="rounded-card border border-border-default bg-background-primary p-3 space-y-3">
      <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
        <Field label="Parameter">
          <select className={inputCls} value={v.parameter} onChange={set('parameter')}>{PARAMS.map((p) => <option key={p} value={p}>{p.replace(/_/g, ' ')}</option>)}</select>
        </Field>
        <Field label="Use">
          <input className={inputCls} value={v.useType} onChange={set('useType')} placeholder="residential" />
        </Field>
        <Field label="Terrain">
          <select className={inputCls} value={v.terrain} onChange={set('terrain')}>
            <option value="">both</option><option value="plains">plains</option><option value="hills">hills</option>
          </select>
        </Field>
        <Field label="Table">
          <select className={inputCls} value={v.ruleTableId} onChange={set('ruleTableId')}>
            <option value="">(none)</option>
            {tables.map((t) => <option key={t.id} value={t.id}>{t.title || 'Table'} p.{t.pageFrom}{t.pageTo !== t.pageFrom ? `-${t.pageTo}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Plot from (sq m, incl.)"><input className={inputCls} inputMode="decimal" value={v.plotLo} onChange={set('plotLo')} placeholder="empty = any" /></Field>
        <Field label="Plot to (sq m, excl.)"><input className={inputCls} inputMode="decimal" value={v.plotHi} onChange={set('plotHi')} placeholder="empty = open" /></Field>
        <Field label="Road from (m, incl.)"><input className={inputCls} inputMode="decimal" value={v.roadLo} onChange={set('roadLo')} placeholder="empty = any" /></Field>
        <Field label="Road to (m, excl.)"><input className={inputCls} inputMode="decimal" value={v.roadHi} onChange={set('roadHi')} placeholder="empty = open" /></Field>
        <Field label="Value"><input className={inputCls} inputMode="decimal" value={v.value} onChange={set('value')} placeholder="1.75" /></Field>
        <Field label="Unit">
          <select className={inputCls} value={v.unitSi} onChange={set('unitSi')}>{UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
        </Field>
        <Field label="Unit as printed"><input className={inputCls} value={v.unitPrinted} onChange={set('unitPrinted')} placeholder="%" /></Field>
        <Field label="PDF page"><input className={inputCls} inputMode="numeric" value={v.page} onChange={set('page')} /></Field>
      </div>
      <Field label="Value as text (when not one number)"><input className={inputCls} value={v.valueText} onChange={set('valueText')} placeholder="as per NBC 2016" /></Field>
      <Field label="Original text (the row exactly as printed)">
        <textarea rows={2} className={inputCls} value={v.originalText} onChange={set('originalText')} />
      </Field>
      <div className="grid gap-2 grid-cols-3">
        <Field label="Language"><input className={inputCls} value={v.originalLanguage} onChange={set('originalLanguage')} placeholder="en / hi" /></Field>
        <Field label="Effective from"><input type="date" className={inputCls} value={v.effectiveFrom} onChange={set('effectiveFrom')} /></Field>
        <Field label="Effective to"><input type="date" className={inputCls} value={v.effectiveTo} onChange={set('effectiveTo')} /></Field>
      </div>
      <div className="flex gap-2">
        <button type="button" className={btn.primary} disabled={busy} onClick={submit}>{busy ? 'Saving…' : submitLabel}</button>
        <button type="button" className={btn.subtle} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}
