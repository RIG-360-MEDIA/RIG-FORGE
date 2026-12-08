/**
 * Identity and financial documents recognised by their TEXT (gap A1). Twin of
 * scripts/nas-connector/id_content.py (same rules, same test cases in
 * tests/unit/id-content.test.ts and test_id_content.py). Used by the Forge
 * indexer on short documents only: a long document with an ID page stays,
 * with its numbers masked when read.
 */
import { normaliseDigits, verhoeffValid } from './sensitive'

const AADHAAR_NUM = /(?<!\d)([2-9]\d{3})[ .-]?(\d{4})[ .-]?(\d{4})(?!\d)/g
const PAN_NUM = /\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b/
const PASSPORT_NUM = /\b[A-PR-WY][1-9]\d{6}\b/
// Strong: names Aadhaar itself. Hindi "आधार" alone also means "basis".
const AADHAAR_STRONG = /unique\s+identification\s+authority|uidai|\baadh?aa?r\b|mera\s+aadhaar|आधार\s*(?:संख्या|कार्ड|नं|नंबर|न०)|मेरा\s+आधार/i
const AADHAAR_WEAK = /आधार|भारत\s+सरकार|government\s+of\s+india/i
const AADHAAR_PERSON = /\b(dob|date\s+of\s+birth|year\s+of\s+birth|male|female|vid\b)|जन्म\s+तिथि|पुरुष|महिला/i
const PAN_HEAD = /income\s+tax\s+department|permanent\s+account\s+number|आयकर\s+विभाग|स्थायी\s+लेखा\s+संख्या/i
const PASSPORT_HEAD = /republic\s+of\s+india|भारत\s+गणराज्य/i
const PASSPORT_WORD = /passport|पासपोर्ट/i
const FINANCIAL_TITLE = /indian\s+income\s+tax\s+return\s+acknowledgement|itr-?v\b|form\s+no\.?\s*16\b|certificate\s+under\s+section\s+203|salary\s+slip|pay\s*slip|statement\s+of\s+account|account\s+statement/i
const ACCOUNT_NUM = /(?:a\/c|account\s*(?:no|number)|acct)[^\d\n]{0,20}\d[\d -]{7,20}\d/i

export const ID_DOC_MAX_PASSAGES = 10

export type IdentityReason = 'aadhaar' | 'pan_card' | 'passport' | 'financial_document'

export function identityReason(text: string): IdentityReason | null {
  if (!text) return null
  const head = normaliseDigits(text.slice(0, 6000))
  const nums = [...head.matchAll(AADHAAR_NUM)].filter((m) => verhoeffValid(m[1]! + m[2]! + m[3]!))
  const grouped = nums.some((m) => m[0].length > 12)
  const person = AADHAAR_PERSON.test(head)
  if (nums.length && AADHAAR_STRONG.test(head) && (person || grouped)) return 'aadhaar'
  // A weak header needs both the card layout (4-4-4 number) and a person's details.
  if (grouped && AADHAAR_WEAK.test(head) && person) return 'aadhaar'
  if (PAN_NUM.test(head) && PAN_HEAD.test(head)) return 'pan_card'
  if (PASSPORT_HEAD.test(head) && PASSPORT_WORD.test(head) && PASSPORT_NUM.test(head)) return 'passport'
  if (FINANCIAL_TITLE.test(head) && (PAN_NUM.test(head) || ACCOUNT_NUM.test(head))) return 'financial_document'
  return null
}
