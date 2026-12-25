/** Fields only the person may fill. The same words as in Forge itself (refusals.ts); a test compares the two. */
export const SECRET_AUTOCOMPLETE = '(^|\\s)(current-password|new-password|one-time-code|cc-[a-z-]+)(\\s|$)'
export const SECRET_WORDS = [
  'pass\\s?word', 'passwd', 'pass\\s?phrase', 'pass\\s?code', '\\bpwd\\b', '\\bm?pin\\b', '\\botp\\b', '\\bone[\\s-]?time\\b',
  '\\b(verification|security|authentication|auth|login)\\s?code\\b', '\\b2fa\\b', '\\bmfa\\b', '\\bcvv2?\\b', '\\bcvc\\b', '\\bcsc\\b',
  '\\bcard\\s?(no|num|number|holder)\\b', '\\b(credit|debit)\\s?card\\b', '\\bcc\\s?(num|number|csc|exp)\\b',
  '\\bexpiry\\s?(month|year)\\b', 'पासवर्ड', 'ओटीपी', 'गुप्त\\s?कोड', 'कार्ड\\s?(नंबर|संख्या)', 'पिन(?!\\p{L})',
].join('|')
/** Numbers of a person's identity: in single forms, and while the person shows how, these are the person's alone too. */
export const ID_WORDS = '\\baadh?aar\\b|\\bpan\\s?(no|number)\\b'
/** A postal code is the everyday innocent "PIN" in India. */
export const POSTAL = '\\bpin\\s?-?\\s?code\\b|\\bpostal\\s?code\\b|\\bzip\\s?code\\b|पिन\\s?कोड'
