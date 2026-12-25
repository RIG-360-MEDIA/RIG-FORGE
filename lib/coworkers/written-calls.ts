/**
 * A model now and then writes a tool call as text instead of making it. Nothing is done by that, and the person must never
 * read it. Such a block is cut out of what it said; an example inside ``` stays.
 */
const OPENS = /^[ \t]*<(function_calls|tool_calls?|invoke(?= name=)|function(?==))/
const NAME = /<invoke name=\\?"([\w.-]+)|<function=([\w.-]+)|"name"\s*:\s*"([\w.-]+)"/g

export function withoutWrittenCalls(said: string): { text: string; names: string[] } {
  if (!said.includes('<')) return { text: said, names: [] }
  const stay: string[] = []
  const cut: string[] = []
  let [fence, until] = [false, '']
  for (const line of said.split('\n')) {
    if (until === '' && /^\s*(```|~~~)/.test(line)) fence = !fence
    const opens = until === '' && !fence ? OPENS.exec(line) : null
    if (opens) until = `</${opens[1]}`
    if (until === '') { stay.push(line); continue }
    cut.push(line)
    if (line.includes(until)) until = ''
  }
  const names = [...cut.join('\n').matchAll(NAME)].map((m) => (m[1] ?? m[2] ?? m[3])!)
  // Without the name of a tool it was no call: then not one letter changes.
  if (names.length === 0) return { text: said, names: [] }
  return { text: stay.join('\n').replace(/(?:\s*\n[ \t]*(?:---+|\*\*\*+))?\s*$/, ''), names: [...new Set(names)] }
}
