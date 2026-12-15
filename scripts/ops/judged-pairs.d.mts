export interface JudgedPairEntry { code_tree_hash: string; config_hash: string; label: string; ledger: string; recorded_at: string }
export interface JudgedFile { version?: number; about?: string; pairs: unknown[] }
export function addJudgedPair<T extends JudgedFile>(file: T, pair: Partial<JudgedPairEntry>): T & { pairs: unknown[] }
export function pairFromStatus(status: unknown): { code_tree_hash: unknown; config_hash: unknown }
