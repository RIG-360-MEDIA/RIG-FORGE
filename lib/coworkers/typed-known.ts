/**
 * What counts as said by the person, from one text of theirs. Single words count only from the part they typed: a mail they
 * pasted is somebody else's, and its words could carry something out in a web search without a card. A whole web address
 * counts either way, because people paste addresses; it can only be opened exactly as it stands.
 */
import { typedAddresses } from './coverage'
import { split, type Part } from './memory-typed'
import { typedWords } from './typed-words'

/** `parts`: which part was typed, when the page said so. Without it a long text, or one that looks like a mail, counts as pasted. */
export const knownFrom = (text: string, parts: readonly Part[] | null): string[] => [...typedAddresses(text), ...typedWords(split(text, parts).typed.join('\n'))]
