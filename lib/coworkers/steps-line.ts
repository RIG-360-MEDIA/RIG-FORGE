/** "Read 5 files, searched the web twice": what was done, by kind, in words this program owns. */
export interface KindOfStep { tool: string; action: string; summary: string }

const times = (n: number): string => (n === 1 ? '' : n === 2 ? ' twice' : ` ${n} times`)
const some = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`)
/** `things`: five steps on the same file are one file. `turns`: each step counts. */
const KIND: Record<string, { by: 'things' | 'turns'; say: (n: number) => string }> = Object.fromEntries([
  ...([
    ['files.read', 'read', 'a file', 'files'], ['web.read', 'read', 'a web page', 'web pages'], ['page.read', 'read', 'an open page', 'open pages'], ['pictures.look', 'looked at', 'a picture', 'pictures'], ['mail.read', 'read', 'an email', 'emails'],
    ['drive.read', 'read', 'a Drive file', 'Drive files'], ['onedrive.read', 'read', 'a OneDrive file', 'OneDrive files'], ['onedrive.bring', 'took', 'a file from OneDrive', 'files from OneDrive'], ['onedrive.create', 'saved', 'a file in OneDrive', 'files in OneDrive'], ['onedrive.update', 'changed', 'a file in OneDrive', 'files in OneDrive'], ['autodesk.download', 'took', 'a file from Autodesk', 'files from Autodesk'], ['autodesk.comment', 'wrote', 'a comment at Autodesk', 'comments at Autodesk'], ['pc.get', 'took', 'a file from the PC', 'files from the PC'], ['forms.look', 'looked at', 'a form', 'forms'], ['docs.word', 'made', 'a Word file', 'Word files'], ['docs.excel', 'made', 'an Excel file', 'Excel files'],
    ['docs.slides', 'made', 'a slide file', 'slide files'], ['docs.pdf', 'made', 'a PDF', 'PDFs'], ['tasks.create', 'made', 'a task', 'tasks'], ['tickets.create', 'made', 'a ticket', 'tickets'], ['mail.send', 'sent', 'an email', 'emails'], ['chats.send', 'sent', 'a Forge message', 'Forge messages'],
    ['forms.submit', 'sent', 'a form', 'forms'], ['calendar.add', 'added', 'a calendar entry', 'calendar entries'], ['calendar.invite', 'sent', 'an invitation', 'invitations'], ['proposals.create', 'made', 'a proposal', 'proposals'], ['proposals.read', 'read', 'a proposal', 'proposals'], ['skills.read', 'looked up', 'a skill', 'skills'],
  ] as const).map(([k, did, one, many]) => [k, { by: 'things' as const, say: (n: number) => `${did} ${some(n, one, many)}` }] as const),
  ...([
    ['web.search', 'searched the web'], ['mail.search', 'searched the email'], ['drive.search', 'searched Drive'], ['onedrive.search', 'searched OneDrive'], ['pc.search', 'searched the folders'], ['bylaws.search', 'searched the bylaws'], ['contacts.search', 'searched the contacts'], ['knowledge.search', 'looked in the company knowledge'], ['memory.recall', 'looked in its notes'],
    ['autodesk.projects', 'looked at the Autodesk projects'], ['autodesk.files', 'looked in a folder at Autodesk'], ['autodesk.issues', 'looked at Autodesk issues'], ['math.sum', 'did a sum'], ['calendar.list', 'looked at the calendar'], ['calendar.free', 'looked for a free time'], ['files.list', 'looked at the files'], ['pc.list', 'looked in a folder'], ['projects.list', 'looked at the projects'], ['projects.get', 'looked at a project'], ['tasks.list', 'looked at the tasks'],
    ['tickets.list', 'looked at the tickets'], ['people.list', 'looked at the team'], ['docs.compare', 'compared two files'],
  ] as const).map(([k, did]) => [k, { by: 'turns' as const, say: (n: number) => `${did}${times(n)}` }] as const),
])
const MOST_KINDS = 3

/** In the order they were first done. What it has no words for is only counted. */
export function stepsLine(steps: readonly KindOfStep[]): string {
  const groups = steps.reduce<Array<{ kind: string; steps: KindOfStep[] }>>((out, s) => {
    const kind = Object.hasOwn(KIND, `${s.tool}.${s.action}`) ? `${s.tool}.${s.action}` : ''
    return out.some((g) => g.kind === kind) ? out.map((g) => (g.kind === kind ? { ...g, steps: [...g.steps, s] } : g)) : [...out, { kind, steps: [s] }]
  }, [])
  const told = groups.filter((g) => g.kind !== '').slice(0, MOST_KINDS)
  const left = steps.length - told.reduce((n, g) => n + g.steps.length, 0)
  if (told.length === 0) return steps.length === 1 ? '1 step done' : `${steps.length} steps done`
  const said = told.map((g) => { const k = KIND[g.kind]!; return k.say(k.by === 'turns' ? g.steps.length : new Set(g.steps.map((s) => s.summary)).size) })
  const line = left > 0 ? `${said.join(', ')} and ${left} more ${left === 1 ? 'step' : 'steps'}` : said.length < 2 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`
  return line.charAt(0).toUpperCase() + line.slice(1)
}
