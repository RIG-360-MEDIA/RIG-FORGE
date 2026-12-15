/**
 * Write `text` to stdout, then exit with `code` once the write has been
 * handed to the OS. A bare `process.stdout.write(big); process.exit(code)`
 * drops the unwritten tail when stdout is a pipe whose reader is slower
 * (t3 struct v2 build, 15 Dec: a 2 MB projection reply arrived cut at
 * 1.0-1.8 MB, so every large document failed with "reply is not JSON").
 */
export function writeAndExit(text: string, code: number): void {
  process.stdout.write(text, () => process.exit(code))
}
