export const HOW = ['open', 'press', 'fill', 'choose', 'tick', 'untick'] as const
/** One thing a person did on their computer. What they typed is never in it. */
export interface ShownStep { how: (typeof HOW)[number]; what: string; where: string }

const VERB: Record<ShownStep['how'], string> = { open: 'Opened', press: 'Pressed', fill: 'Filled in', choose: 'Chose something in', tick: 'Ticked', untick: 'Unticked' }
export const stepWords = (s: ShownStep): string => `${VERB[s.how]} ${s.what === '' ? s.where : `"${s.what}"${s.where && s.how !== 'open' ? ` (${s.where})` : ''}`}`
