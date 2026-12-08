/**
 * Machine proposals for the document registry (gaps B1, B2, B6, B7; plan
 * S1.4.2). A proposal is never used for answers until a person approves it
 * (invariant I-5); its job is to make review fast. Every field carries its
 * evidence: what in the path or title page suggested it.
 *
 * Pure function: path + title-page text in, proposal out. The script
 * scripts/registry-propose.ts feeds it every document in the bylaws index.
 */
import { isCentralDocument, isModelRegulation, stateOfPath } from '@/lib/rag/regions'
import { isDraftDocument } from '@/lib/rag/query-match'
import { documentYear } from '@/lib/rag/years'

export type DocType =
  | 'bylaw' | 'master_plan' | 'zoning_regulation' | 'national_code' | 'model_regulation' | 'amendment'
  | 'government_order' | 'circular' | 'gazette' | 'act' | 'bill' | 'guidance' | 'other'

export type DocStatus = 'draft' | 'notified' | 'superseded' | 'withdrawn' | 'unknown'

export interface RegistryProposal {
  fileName: string
  title: string | null
  jurisdictionState: string | null
  authority: string | null
  docType: DocType
  status: DocStatus
  year: number | null
  languages: string[]
  evidence: Record<string, string>
}

// Authorities named in paths or title pages, by state (unambiguous ones only).
const AUTHORITIES: Array<[RegExp, string, string]> = [
  [/\bmdda\b|mussoorie\s*dehra\s*dun\s*development/i, 'MDDA', 'Uttarakhand'],
  [/\bhrda\b|haridwar\s*roorkee\s*development/i, 'HRDA', 'Uttarakhand'],
  [/\bnlrda\b|nainital\s*lake\s*region/i, 'NLRDA', 'Uttarakhand'],
  [/\blda\b|lucknow\s*development\s*authority/i, 'LDA', 'Uttar Pradesh'],
  [/\bdda\b|delhi\s*development\s*authority/i, 'DDA', 'Delhi'],
  [/\bbbmp\b/i, 'BBMP', 'Karnataka'],
  [/\bcmda\b/i, 'CMDA', 'Tamil Nadu'],
  [/\bhmda\b/i, 'HMDA', 'Telangana'],
  [/\bmmrda\b/i, 'MMRDA', 'Maharashtra'],
  [/\bgmada\b/i, 'GMADA', 'Punjab'],
  [/\bbis\b|bureau\s*of\s*indian\s*standards/i, 'BIS', ''],
]

const TYPE_RULES: Array<[RegExp, DocType, string]> = [
  [/(?<![a-z])bills?(?![a-z])|विधेयक/i, 'bill', 'name says Bill'],
  [/time-?saver|neufert|standards for building types|booklet|guide(?:line)?s?\b/i, 'guidance', 'reference book or guide'],
  [/\bnbc\b|national\s*building\s*code/i, 'national_code', 'National Building Code'],
  [/master\s*plan|\bmpd\b|\bmp\s*20\d\d|महायोजना/i, 'master_plan', 'master plan'],
  [/zonal|zoning\s*reg/i, 'zoning_regulation', 'zoning regulation'],
  [/amend|संशोधन/i, 'amendment', 'amendment'],
  [/\bg\.?\s*o\.?\b|government\s*order|शासनादेश/i, 'government_order', 'government order'],
  [/circular|परिपत्र/i, 'circular', 'circular'],
  [/gazette|राजपत्र/i, 'gazette', 'gazette'],
  [/\bact\b|अधिनियम/i, 'act', 'act'],
  [/bye?[\s_-]*laws?|building\s*(?:rules|regulations)|उपविधि|भवन\s*निर्माण/i, 'bylaw', 'bylaws'],
]

function languagesOf(text: string): string[] {
  const out: string[] = []
  if (/[A-Za-z]{4,}/.test(text)) out.push('en')
  if (/\p{Script=Devanagari}/u.test(text)) out.push('hi')
  return out
}

export function proposeRegistryEntry(path: string, titlePage = ''): RegistryProposal {
  const fileName = path.split('/').filter(Boolean).pop() ?? path
  const evidence: Record<string, string> = {}
  const head = titlePage.slice(0, 1500)
  const both = `${path}\n${head}`

  // State: the folder rule (regions.ts), else an authority's state.
  let jurisdictionState = stateOfPath(path)
  if (jurisdictionState) evidence.jurisdictionState = 'folder or city in the path'
  let authority: string | null = null
  for (const [re, name, state] of AUTHORITIES) {
    if (re.test(both)) {
      authority = name
      evidence.authority = re.test(path) ? `"${name}" in the path` : `"${name}" on the title page`
      if (!jurisdictionState && state) {
        jurisdictionState = state
        evidence.jurisdictionState = `authority ${name}`
      }
      break
    }
  }
  if (!jurisdictionState && isCentralDocument(path)) evidence.jurisdictionState = 'central folder: national'

  // Type.
  let docType: DocType = 'other'
  if (isModelRegulation(path)) {
    docType = 'model_regulation'
    evidence.docType = 'BIS SP 73 standardized regulations (a model)'
  } else {
    for (const [re, t, why] of TYPE_RULES) {
      if (re.test(fileName) || (t !== 'act' && re.test(head.slice(0, 400)))) {
        docType = t
        evidence.docType = `${why} (${re.test(fileName) ? 'file name' : 'title page'})`
        break
      }
    }
  }

  // Status: proposals are conservative. Only a draft or a bill is marked
  // from the name; "notified" needs a gazette or notification reference on
  // the title page; everything else is "unknown" for a person to decide.
  let status: DocStatus = 'unknown'
  if (isDraftDocument(fileName) || /प्रारूप|मसौदा|draft/i.test(head.slice(0, 300))) {
    status = 'draft'
    evidence.status = isDraftDocument(fileName) ? 'file name says draft' : 'title page says draft'
  } else if (docType === 'bill') {
    status = 'draft'
    evidence.status = 'a bill is not law in force'
  } else if (docType === 'model_regulation' || docType === 'guidance') {
    status = 'unknown'
    evidence.status = 'a model or guide is not in force anywhere by itself'
  } else if (/notification\s*no|अधिसूचना|gazette|राजपत्र|notified/i.test(head)) {
    status = 'notified'
    evidence.status = 'title page cites a notification or gazette (check the date)'
  } else {
    evidence.status = 'no draft marker and no notification reference found'
  }

  const year = documentYear(path, head)
  if (year) evidence.year = 'from the file or folder name, else the title page (plan years, sizes and bills excluded)'

  const titleLine = head.split('\n').map((l) => l.trim()).find((l) => l.length >= 8 && /[\p{L}]{3}/u.test(l)) ?? null

  return {
    fileName,
    title: titleLine ? titleLine.slice(0, 200) : null,
    jurisdictionState,
    authority,
    docType,
    status,
    year,
    languages: languagesOf(head || fileName),
    evidence,
  }
}
