/**
 * Gold-set items for an approved new version (bylaws freshness, step 5).
 * When a person approves a watched file that supersedes or amends an older
 * document, the version questions it settles are added to the test set
 * (D:\dev\_output\rig-forge\<day>\testset, accepted/watch-versions.jsonl), in
 * the gold.jsonl format, so the eval checks that answers use the new version
 * and still find the old one for history questions.
 *
 * Only registry facts a person approved go in: names, dates, which replaces
 * which. No clause values are invented (those need a reader of the text).
 */
import { formatDate } from './dates'

export interface GoldDoc {
  id: string
  fileName: string
  title: string | null
  jurisdictionState: string | null
  authority: string | null
  docType: string
  effectiveFrom: string | null
  year: number | null
  notificationNo: string | null
}

export interface GoldItem {
  id: string
  type: 'text'
  category: 'version'
  difficulty: { level: number; features: string[] }
  question: string
  language: 'en'
  case: { state: string; parameter: string }
  expected: { value: string; unit: 'text'; answer: string }
  expected_behaviour: 'answer'
  source: { file: string; status: string; date: string | null; same_content: string[] }
  older_source: { file: string; date: string | null }
  asks_history: boolean
  author: string
  created: string
  code_check: 'registry'
  gold_source: 'registry_approved'
  registry: { newId: string; oldId: string; link: 'supersedes' | 'amends' }
}

const KIND: Record<string, string> = {
  bylaw: 'building bye-laws', master_plan: 'master plan', zoning_regulation: 'zoning regulations', national_code: 'National Building Code',
  amendment: 'amendment', government_order: 'government order', circular: 'circular', gazette: 'gazette notification', act: 'act',
}

const name = (d: GoldDoc) => (d.title && d.title.length <= 120 ? d.title : d.fileName.replace(/\.pdf$/i, ''))
const when = (d: GoldDoc) => (d.effectiveFrom ? formatDate(d.effectiveFrom) : d.year ? String(d.year) : 'an undated issue')
const subject = (d: GoldDoc) => `${d.authority ? `${d.authority} ` : ''}${KIND[d.docType] ?? 'document'}`

/** The items one approval adds. `today`: YYYY-MM-DD. */
export function goldItemsFor(next: GoldDoc, old: GoldDoc, link: 'supersedes' | 'amends', today: string): GoldItem[] {
  const state = next.jurisdictionState ?? old.jurisdictionState ?? 'National'
  const base = {
    type: 'text' as const, category: 'version' as const, language: 'en' as const, expected_behaviour: 'answer' as const,
    author: 'bylaws watcher (registry approval)', created: today, code_check: 'registry' as const, gold_source: 'registry_approved' as const,
    registry: { newId: next.id, oldId: old.id, link },
  }
  const src = (d: GoldDoc, status: string) => ({ file: d.fileName, status, date: d.effectiveFrom, same_content: [] as string[] })
  const older = { file: old.fileName, date: old.effectiveFrom }
  const key = `watch-${next.id.slice(0, 8)}`
  if (link === 'supersedes') {
    return [
      {
        ...base, id: `${key}-current`, difficulty: { level: 2, features: ['older_version_conflict', 'new_version'] },
        question: `Which ${subject(old)} are in force in ${state} now?`,
        case: { state, parameter: 'current_version' },
        expected: { value: name(next), unit: 'text', answer: `${name(next)} (${when(next)}), which supersedes ${name(old)} (${when(old)}).` },
        source: src(next, 'notified'), older_source: older, asks_history: false,
      },
      {
        ...base, id: `${key}-history`, difficulty: { level: 3, features: ['older_version', 'history'] },
        question: `Before ${name(next)} (${when(next)}), which ${subject(old)} applied in ${state}?`,
        case: { state, parameter: 'previous_version' },
        expected: { value: name(old), unit: 'text', answer: `${name(old)} (${when(old)}); it was superseded by ${name(next)}.` },
        source: src(old, 'superseded'), older_source: older, asks_history: true,
      },
    ]
  }
  return [
    {
      ...base, id: `${key}-amended`, difficulty: { level: 2, features: ['amendment', 'new_version'] },
      question: `Has ${name(old)} of ${state} been amended? By what?`,
      case: { state, parameter: 'amended_by' },
      expected: { value: name(next), unit: 'text', answer: `Yes: ${name(next)} (${when(next)}${next.notificationNo ? `, ${next.notificationNo}` : ''}) amends it; the amended text applies from then.` },
      source: src(next, 'notified'), older_source: older, asks_history: false,
    },
  ]
}

/** Lines to append: items whose id is not in the file yet (the file is append-only and re-runnable). */
export function newLines(existing: string, items: GoldItem[]): string[] {
  const have = new Set(existing.split('\n').filter(Boolean).map((l) => { try { return (JSON.parse(l) as { id?: string }).id } catch { return null } }))
  return items.filter((i) => !have.has(i.id)).map((i) => JSON.stringify(i))
}
