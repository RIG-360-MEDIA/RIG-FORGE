export const TREE_EXCLUDE: string[]
export interface TreeEntry { mode: string; type: string; oid: string; path: string }
export function resolveCommit(ref: string, opts?: { cwd?: string }): string
export function lsTree(ref: string, opts?: { cwd?: string }): TreeEntry[]
export function closureEntries(ref: string, opts?: { cwd?: string }): TreeEntry[]
export function codeTreeHash(ref?: string, opts?: { cwd?: string }): { commit: string; hash: string; files: number; paths: string[] }
export function bakedBuildInfo(opts?: { cwd?: string }): { FORGE_CODE_TREE_HASH: string; FORGE_CODE_TREE_FILES: string; FORGE_CODE_TREE_COMMIT: string }
