/** A note as it is kept, and once more as it is handed over: letters nobody sees could carry an order past the person who says yes. Letters that only one font knows show as a box: a note needs none. */
import { noHidden } from './letters'

export const tidy = (s: string): string => noHidden(s.normalize('NFC').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2028\u2029]/g, ' ')).replace(/\p{Co}/gu, '').trim()
