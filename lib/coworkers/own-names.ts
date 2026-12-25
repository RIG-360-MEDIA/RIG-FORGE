/** What our tools are called inside is nothing for a person to read: in an answer their names for people stand instead. */
const INSIDE = /(`?)\b([a-z]+)(__|\.)([a-z]+(?:_[a-z]+)*)\b(?!\.[a-z]|@|\/)\1/g

/** `titles`: by the first half of the name, as "forms". Anything that is no tool of this job stays as it is: a file, a site or a word of theirs. */
export function namesForPeople(text: string, tools: ReadonlyArray<{ gateName: string; title?: string }>): string {
  const titles = new Map(tools.flatMap((t) => (t.title ? [[t.gateName.slice(0, t.gateName.indexOf('.')), t.title] as const] : [])))
  const known = new Set(tools.map((t) => t.gateName))
  // With a dot it can also be a file or an address, so then the whole name must be one of ours.
  return text.replace(INSIDE, (all, _tick: string, group: string, sign: string, action: string) => (sign === '__' || known.has(`${group}.${action}`) ? titles.get(group) ?? all : all))
}
