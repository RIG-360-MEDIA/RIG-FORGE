export interface Arrival { via: string; method: string; url: string; body: string }
export const PAGE_NAMES: string[]
export function startFakeSite(): Promise<{ origin: string; port: number; received: Arrival[]; liveConnections: () => number; close: () => Promise<void> }>
