/**
 * One harmless reading call to a connected tool, for the admin who connected it. No coworker has this tool. It works on a
 * tool that is not switched on yet: a wrong key is found here, not in the middle of somebody's job.
 */
import { z } from 'zod'

import { all, T } from './gives'
import { callPlugin, type PluginFetcher } from './plugin-client'
import { argsOf, changedActions, type Plugins } from './plugins'
import type { SocialDoor } from './social'
import type { WithKey } from './sign-in-run'
import { defineAction, NotDoneError, type ToolDef } from './tools'

/** The name a check's own job runs under. It is no coworker: nobody can choose it. */
export const CHECKER = 'forge-check'
export const CHECK_TOOL = 'connections'

export function checkTools(o: { plugins: Plugins; fetcher: PluginFetcher; social: SocialDoor; withKey?: WithKey }): ToolDef[] {
  const withKey: WithKey = o.withKey ?? ((p, call) => call(p))
  return [{
    id: CHECK_TOOL, name: 'Test of a connection', about: 'tests for the admin',
    actions: {
      try: defineAction({
        returns: all({ answer: T }), risk: 'R', describe: 'Try one reading action of a connected tool.',
        args: z.strictObject({ tool: z.strictObject({ id: z.string().max(60), name: z.string().max(60) }), action: z.string().max(80), details: z.record(z.string().max(100), z.unknown()) }),
        summary: (a) => `Test of ${a.tool.name}: ${a.action}`,
        run: async (a, c) => {
          const p = await o.plugins.forCheck(c.orgId, a.tool.id)
          if (!p) throw new NotDoneError('no-such-tool')
          if (p.kind === 'social') return { result: { answer: (await o.social.posts(p, 1, c.signal)).map((x) => x.text).join('\n') || 'It answered. There are no posts yet.' }, label: 'private', outsideText: true }
          const action = p.actions.find((x) => x.name === a.action && x.on && x.risk === 'R')
          if (!action) throw new NotDoneError('no-such-action')
          if (!argsOf(action.schema)!.safeParse(a.details).success) throw new NotDoneError('wrong details')
          const text = await withKey(p, (key) => callPlugin(key, action, a.details, {
            fetcher: o.fetcher, signal: c.signal, idempotencyKey: c.idempotencyKey,
            check: async (now) => {
              const changed = changedActions(p.actions, now.actions)
              if (changed.length === 0) return
              await o.plugins.looked(p, now.actions, `changed: ${changed.join(', ')}`.slice(0, 300), 'changed', now.notes)
              throw new NotDoneError('tool-changed')
            },
          }))
          return { result: { answer: text }, label: 'private', outsideText: true }
        },
      }),
    },
  }]
}
