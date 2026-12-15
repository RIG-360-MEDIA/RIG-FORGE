export interface L6Side { commit: string; hash: string }
export interface L6Result { pass: boolean; reason: string; candidate: L6Side; prod: L6Side; answerPaths: string[] }
export function changedPaths(a: string, b: string, opts?: { cwd?: string }): string[]
export function l6DiffCheck(candidateRef: string, prodRef: string, opts?: { cwd?: string }): L6Result
