/**
 * "Unconfirmed figure" label (plan S5.11; verify v2 writes
 * `_(unconfirmed figure: reason)_`, or the Hindi form). Returns the reason
 * when an emphasised text is that label, else null.
 */
const RE = /^\(\s*(?:unconfirmed figure|अपुष्ट[^:)]*)\s*:\s*([\s\S]*?)\s*\)$/u

export function unconfirmedReason(text: string): string | null {
  const m = text.normalize('NFC').trim().match(RE)
  return m ? m[1]! : null
}
