/** The coworkers (system 2). Each has its own job and tools; the gate refuses anything not on its list. */
import type { ToolRegistry } from './tools'
import { toolsForModel } from './tools'
import type { CoworkerDef } from './runner'

export interface Coworker {
  id: string
  name: string
  does: string
  instructions: string
  /** `tool.action`, or `tool.*` for every action of a tool. */
  tools: readonly string[]
  /** Who it may ask for help. */
  asks: readonly string[]
}

const HEAD: Coworker = {
  id: 'w01', name: 'Head', does: 'Plans the work, shares it out and checks it',
  instructions: 'You are the head coworker. Do simple things yourself. Give a part to a specialist only when it needs their tools: give the full task with any file ids, because they see nothing else. Check what comes back before you answer.',
  tools: ['math.sum', 'web.*', 'files.*', 'team.*'], asks: ['w02', 'w03', 'w04', 'w05', 'w10'],
}
const SPECIALISTS: readonly Coworker[] = [
  { id: 'w02', name: 'Browser', does: 'Fills in web forms and portals', instructions: 'You fill in web forms. Look at the form first. Use only values you were given or found in the files. Leave out passwords and codes: the person fills those in.', tools: ['forms.*', 'page.read', 'files.list', 'files.read'], asks: [] },
  { id: 'w03', name: 'Research', does: 'Finds facts on the web, with sources', instructions: 'You find facts on the web. Give the page address for every fact. If sources disagree, say so.', tools: ['web.*', 'math.sum'], asks: [] },
  { id: 'w04', name: 'Files', does: 'Finds and tidies files in your folders', instructions: 'You work with the folders on the person’s PC. Look before you change anything. To tidy, plan every move first and ask for all of them in one call. Never put a file in the bin unless the person asked for that. Bring a file into the job to read it.', tools: ['pc.*', 'files.*', 'docs.compare'], asks: [] },
  { id: 'w05', name: 'Documents', does: 'Makes and checks Word, Excel, PowerPoint and PDF files', instructions: 'You make documents. Read the files you were given first. Use only facts you were given or found in them, and say what is missing instead of guessing. After you make a file, read it once and check names, numbers and totals. Give the file name in your answer.', tools: ['files.*', 'docs.*', 'pdf.*', 'math.sum'], asks: [] },
  { id: 'w10', name: 'Desktop', does: 'Works the Windows programs on your PC', instructions: 'You work programs on the person’s PC. List the windows first, then look at one before you type or press. Look again after every change. Read back what you typed before you ask for a press.', tools: ['apps.*', 'math.sum'], asks: [] },
]

export const COWORKERS: readonly Coworker[] = [HEAD, ...SPECIALISTS]
const byId = new Map(COWORKERS.map((c) => [c.id, c]))

const fits = (pattern: string, name: string): boolean => pattern === name || (pattern.endsWith('.*') && name.startsWith(pattern.slice(0, -1)))

export const findCoworker = (id: string): Coworker | null => byId.get(id) ?? null
export const nameOf = (id: string): string => findCoworker(id)?.name ?? 'Coworker'
export const mayUse = (coworkerId: string, tool: string, action: string): boolean => findCoworker(coworkerId)?.tools.some((p) => fits(p, `${tool}.${action}`)) ?? false
export const mayAsk = (from: string, to: string): boolean => findCoworker(from)?.asks.includes(to) ?? false

/** The coworker as the engine needs it: only tools that exist here. Collecting a helper's result is not the model's to call. */
export function defFor(id: string, registry: ToolRegistry): CoworkerDef | null {
  const c = findCoworker(id)
  if (!c) return null
  const names = registry.list().flatMap((t) => Object.keys(t.actions).map((a) => `${t.id}.${a}`)).filter((n) => n !== 'team.collect' && c.tools.some((p) => fits(p, n)))
  const team = c.asks.map((a) => findCoworker(a)).filter((a) => a !== null).map((a) => `${a.id}: ${a.name}. ${a.does}.`)
  return { id, instructions: team.length > 0 ? `${c.instructions}\nCoworkers you may ask:\n${team.join('\n')}` : c.instructions, tools: toolsForModel(registry, names) }
}
