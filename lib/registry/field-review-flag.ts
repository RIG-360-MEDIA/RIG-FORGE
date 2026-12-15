/**
 * The knowledge admin's "Field review" tab (plan P2 S2.03) reads RagFieldValue,
 * which exists only after the owner applies the registry v2 SQL. It is shown
 * only with NEXT_PUBLIC_REGISTRY_FIELD_REVIEW = 1 or true (red team RT-B-14),
 * so merging changes nothing an admin sees. Read literally so Next.js inlines it.
 */
export function fieldReviewTabOn(value: string | undefined = process.env.NEXT_PUBLIC_REGISTRY_FIELD_REVIEW): boolean {
  const v = (value ?? '').trim().toLowerCase()
  return v === '1' || v === 'true'
}

/** The tab keys to show, in order: 'fields' only when the flag is on. */
export function knowledgeTabKeys<K extends string>(keys: readonly K[], on: boolean = fieldReviewTabOn()): K[] {
  return keys.filter((k) => k !== 'fields' || on)
}
