// Everything a person can do on the coworkers page, numbered. The numbers stay; a new thing on the page gets a new one.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'
import { z } from 'zod'

import { ASK, TEAM } from './scene-ask'
import { CARDS } from './scene-cards'
import { FIRST_VISIT } from './scene-first'
import { KNOW, SKILLS } from './scene-know'
import { LIST } from './scene-list'
import { MATES, REPEAT } from './scene-repeat'
import { SETTINGS, TOOLS } from './scene-settings'
import { START } from './scene-start'
import { WORK } from './scene-work'
import type { Line, Scene } from './walker'

export const SCENES: readonly Scene[] = [START, WORK, CARDS, ASK, TEAM, LIST, KNOW, SKILLS, REPEAT, MATES, SETTINGS, TOOLS, FIRST_VISIT]
export const HERE = 'tests/coworkers-lab/walk'

/** The list as plain text, for a person to read or to walk by hand. */
export const listText = (scenes = SCENES): string => scenes.map((s) => [`${s.id}. ${s.title}`, ...s.lines.map((l: Line) => `  ${l.n}  ${l.way}: ${l.act}. → ${l.must}.`)].join('\n')).join('\n\n')

/**
 * What each number expects, as one short mark. Who changes a part of the page must not also decide alone that the
 * expectation was wrong: the new mark is written into agreed.json by somebody else, after reading the change.
 */
export function marksOf(root = '.'): Map<string, string> {
  const dir = path.resolve(root, HERE)
  const found = new Map<string, string>()
  for (const f of readdirSync(dir).filter((x) => /^scene-.*\.ts$/.test(x)).sort()) {
    const tree = ts.createSourceFile(f, readFileSync(path.join(dir, f), 'utf8'), ts.ScriptTarget.Latest, true)
    const look = (n: ts.Node): void => {
      const own = ts.isObjectLiteralExpression(n) ? n.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(tree) === 'n' && ts.isStringLiteral(p.initializer)) : undefined
      if (own && ts.isPropertyAssignment(own) && ts.isStringLiteral(own.initializer) && /^[A-Z]\d+$/.test(own.initializer.text)) {
        const name = own.initializer.text
        if (found.has(name)) throw new Error(`the number ${name} is given twice`)
        found.set(name, createHash('sha256').update(n.getText(tree).replace(/\s+/g, ' ')).digest('hex').slice(0, 10))
      }
      ts.forEachChild(n, look)
    }
    look(tree)
  }
  return found
}

const agreedSchema = z.strictObject({ note: z.string(), marks: z.record(z.string(), z.string()), /** A number whose thing has left the page, and why. It is never used again. */ gone: z.record(z.string(), z.string().min(5)) })
export const readAgreed = (root = '.'): z.infer<typeof agreedSchema> => agreedSchema.parse(JSON.parse(readFileSync(path.resolve(root, HERE, 'agreed.json'), 'utf8')))

/** Empty when all is agreed. */
export function notAgreed(marks: ReadonlyMap<string, string>, agreed: z.infer<typeof agreedSchema>): string[] {
  return [
    ...[...marks].filter(([n, m]) => agreed.marks[n] !== m).map(([n, m]) => (agreed.marks[n] ? `${n}: what is expected was changed. Somebody who did not change it reads it and writes "${m}" into agreed.json` : agreed.gone[n] ? `${n} was used before and is gone: take a new number` : `${n} is new: write "${m}" into agreed.json`)),
    ...Object.keys(agreed.marks).filter((n) => !marks.has(n)).map((n) => `${n} is missing. If its thing has left the page, move the number to "gone" and say why`),
  ]
}
