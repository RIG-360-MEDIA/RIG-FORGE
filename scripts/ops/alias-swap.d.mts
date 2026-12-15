export interface AliasSwapOptions {
  alias: string
  to?: string
  back?: boolean
  gate?: string
  verdict?: string
  dryRun?: boolean
  logFile: string
  lockFile?: string
  qdrantUrl: string
  apiKey: string
  envFile?: string
}
export interface AliasSwapDeps {
  fetch?: typeof fetch
  deployCheck?: () => Promise<{ ok: boolean; out: string }>
  now?: () => Date
  log?: (line: string) => void
}
export interface AliasSwapResult {
  action: 'swapped' | 'back' | 'dry-run'
  alias: string
  from: string | null
  to: string
  snapshots: string[]
  ms: number
}
export class SwapRefused extends Error {}
export function aliasSwap(opts: AliasSwapOptions, deps?: AliasSwapDeps): Promise<AliasSwapResult>
