export const HOW = ['open', 'press', 'fill', 'choose', 'tick', 'untick', 'said'] as const
/** One thing a person did on their computer, or the reason they said for what follows. What they typed is never in it. */
export interface ShownStep {
  how: (typeof HOW)[number]; what: string; where: string
  /** The page it was done on, without what comes after "?". */
  address?: string
  /** Of a page that opened: by typing its address, by going back, by turning to another tab, or with the answer to words they searched for. Else a press led there. */
  came?: 'typed' | 'back' | 'tab' | 'asked'
}

const VERB: Record<ShownStep['how'], string> = { open: 'Opened', press: 'Pressed', fill: 'Filled in', choose: 'Chose something in', tick: 'Ticked', untick: 'Unticked', said: 'Said why:' }
export const stepWords = (s: ShownStep): string => `${VERB[s.how]} ${s.what === '' ? (s.how === 'open' && s.address) || s.where : `"${s.what}"${s.where && s.how !== 'open' ? ` (${s.where})` : ''}`}`
