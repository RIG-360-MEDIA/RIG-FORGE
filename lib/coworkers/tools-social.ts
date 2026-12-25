/** Social media (T31): read, draft, publish, answer, delete. Publishing always shows the exact words and picture first. */
import { z } from 'zod'

import type { CoworkerDb } from './db'
import { openFile } from './files'
import { PLATFORMS, platformOf, type Picture, type SocialDoor } from './social'
import type { Plugin, Plugins } from './plugins'
import { all, list, N, T, YES } from './gives'
import { appeared, inList, LIST_MAX, sameText, since } from './look-back'
import { defineAction, NotDoneError, type ToolContext, type ToolDef, type ToolOutcome } from './tools'

const account = z.strictObject({ id: z.string().max(60), name: z.string().max(60) })
const post = z.strictObject({ id: z.string().max(80), text: z.string().max(5000).describe('Its words, exactly as posts gave them') })
const text = z.string().min(1).max(5000)
const outside = (result: unknown): ToolOutcome => ({ result, label: 'work', outsideText: true })
const plain = (s: string): string => s.replace(/\s+/g, ' ').trim()

export function socialTools(o: { plugins: Plugins; social: SocialDoor; db: CoworkerDb }): ToolDef[] {
  const accounts = async (c: ToolContext): Promise<Plugin[]> => (await o.plugins.usable(c.orgId)).filter((p) => p.kind === 'social')
  const pick = async (c: ToolContext, a: z.infer<typeof account>): Promise<Plugin> => {
    const p = (await accounts(c)).find((x) => x.id === a.id)
    if (!p) throw new NotDoneError('no-such-account')
    if (p.name !== a.name) throw new NotDoneError('name-does-not-match')
    return p
  }
  /** The person says yes to the words on the card, so they must be the words of this very post. */
  const thePost = async (p: Plugin, a: z.infer<typeof post>, c: ToolContext): Promise<string> => {
    const found = (await o.social.posts(p, 50, c.signal)).find((x) => x.id === a.id)
    if (!found) throw new NotDoneError('not-found')
    if (plain(found.text) !== plain(a.text)) throw new NotDoneError('name-does-not-match')
    return found.id
  }
  const fits = (p: Plugin, t: string): void => { const max = PLATFORMS[platformOf(p)].chars; if ([...t].length > max) throw new NotDoneError(`too long: ${[...t].length} of ${max} letters`) }
  return [{
    id: 'social', name: 'Social media', about: 'the company’s social media',
    actions: {
      accounts: defineAction({ returns: list({ id: T, name: T, platform: T, canPublish: YES, longest: N }), risk: 'R', describe: 'The company’s social media accounts, and what each allows.', args: z.strictObject({}), summary: () => 'Look at social media accounts', run: async (_a, c) => ({ result: (await accounts(c)).map((p) => ({ id: p.id, name: p.name, platform: PLATFORMS[platformOf(p)].name, canPublish: PLATFORMS[platformOf(p)].publish, longest: PLATFORMS[platformOf(p)].chars })), label: 'work', outsideText: false }) }),
      posts: defineAction({ returns: all({ posts: list({ id: T, text: T }) }), risk: 'R', describe: 'The newest posts with likes, comments and shares.', args: z.strictObject({ account, howMany: z.number().int().min(1).max(50) }), summary: (a) => `Look at posts on ${a.account.name}`, run: async (a, c) => outside({ posts: await o.social.posts(await pick(c, a.account), a.howMany, c.signal) }) }),
      comments: defineAction({ returns: all({ comments: list({ id: T, text: T }) }), risk: 'R', describe: 'Comments under one post.', args: z.strictObject({ account, post }), summary: (a) => `Read comments on ${a.account.name}`, run: async (a, c) => { const p = await pick(c, a.account); return outside({ comments: await o.social.comments(p, await thePost(p, a.post, c), c.signal) }) } }),
      draft: defineAction({
        returns: all({ fits: YES, letters: N, tags: N, publishFromHere: YES }),
        risk: 'D', describe: 'Check a post against one account’s limits. Nothing is published. Show the person the text in your answer.', args: z.strictObject({ account, text }), summary: (a) => `Draft a post for ${a.account.name}`,
        run: async (a, c) => { const p = await pick(c, a.account); fits(p, a.text); return { result: { fits: true, letters: [...a.text].length, tags: (a.text.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? []).length, publishFromHere: PLATFORMS[platformOf(p)].publish }, label: 'work', outsideText: false } },
      }),
      publish: defineAction({
        returns: all({ published: YES, id: T }),
        risk: 'S', once: true, describe: 'Publish a post for everyone to see. `picture` is a png or jpg file of this job, or null.',
        args: z.strictObject({ account, text, link: z.string().url().max(1000).regex(/^https:\/\//).nullable(), picture: z.strictObject({ file: z.string().max(60), name: z.string().max(200), describe: z.string().min(1).max(500).describe('What it shows, for people who cannot see it') }).nullable() }),
        summary: (a) => `Publish on ${a.account.name}`, outsideFirm: () => true,
        outgoing: (a) => [{ kind: 'message', value: a.text }, ...(a.link ? [{ kind: 'address' as const, value: a.link }] : []), ...(a.picture ? [{ kind: 'upload' as const, value: a.picture.file }] : [])],
        run: async (a, c) => {
          const p = await pick(c, a.account)
          fits(p, a.text)
          if (a.link && a.picture) throw new NotDoneError('a link or a picture, not both')
          let picture: Picture | null = null
          if (a.picture) {
            const f = await o.db.tx((q) => openFile(q, c.orgId, c.jobId, a.picture!.file))
            if (!f || f.name !== a.picture.name) throw new NotDoneError('no-such-file')
            if (f.type !== 'png' && f.type !== 'jpg') throw new NotDoneError('not-a-picture')
            picture = { name: f.name, type: f.type, bytes: f.bytes, describe: a.picture.describe }
          }
          const id = await o.social.publish(p, { text: a.text, link: a.link, picture }, c.signal)
          const at = await o.social.addressOf(p, id, c.signal)
          return { result: { published: true, id }, label: 'work', outsideText: false, proof: `${PLATFORMS[platformOf(p)].name} keeps it as ${id}${at ? `: ${at}` : ''}` }
        },
        check: async (a, c) => inList(await o.social.posts(await pick(c, a.account), LIST_MAX.posts, c.signal), LIST_MAX.posts, (x) => x.at, (x) => sameText(x.text, a.text), c),
      }),
      reply: defineAction({
        returns: all({ answered: YES, id: T }),
        risk: 'S', once: true, describe: 'Answer one comment, for everyone to see.', toWhom: (a) => [a.comment.id], args: z.strictObject({ account, post, comment: z.strictObject({ id: z.string().max(80), text: z.string().max(5000) }), text }), summary: (a) => `Answer a comment on ${a.account.name}`,
        outsideFirm: () => true, outgoing: (a) => [{ kind: 'message', value: a.text }],
        run: async (a, c) => {
          const p = await pick(c, a.account)
          fits(p, a.text)
          const found = (await o.social.comments(p, await thePost(p, a.post, c), c.signal)).find((x) => x.id === a.comment.id)
          if (!found) throw new NotDoneError('not-found')
          if (plain(found.text) !== plain(a.comment.text)) throw new NotDoneError('name-does-not-match')
          const id = await o.social.reply(p, found.id, a.text, c.signal)
          return { result: { answered: true, id }, label: 'work', outsideText: false, proof: `${PLATFORMS[platformOf(p)].name} keeps the answer as ${id}` }
        },
        // Answers are not always listed with the comments, so not seeing one is no proof.
        check: async (a, c) => { const p = await pick(c, a.account); const seen = (await o.social.comments(p, a.post.id, c.signal)).some((x) => sameText(x.text, a.text) && since(c, x.at)); return { happened: seen ? 'yes' : 'unknown' } },
      }),
      delete: defineAction({
        returns: all({ deleted: YES }),
        risk: 'X', describe: 'Delete a post for good.', args: z.strictObject({ account, post }), summary: (a) => `Delete a post on ${a.account.name}`, outsideFirm: () => true,
        run: async (a, c) => { const p = await pick(c, a.account); await o.social.remove(p, await thePost(p, a.post, c), c.signal); return { result: { deleted: true }, label: 'work', outsideText: false } },
        check: async (a, c) => { const all = await o.social.posts(await pick(c, a.account), LIST_MAX.posts, c.signal); return all.some((x) => x.id === a.post.id) ? appeared(false, c) : all.length < LIST_MAX.posts ? { happened: 'yes' } : { happened: 'unknown' } },
      }),
    },
  }]
}
