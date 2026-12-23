/**
 * Services Forge already knows how to describe, so an admin only gives a key. Nobody has one until an admin adds it, and
 * then it stays off until the admin switches it on. After that it is a described service like any other: same gate, same
 * questions, and its admin may change every line of it.
 */
import type { PluginAction, PluginTest } from './plugins'

export interface ReadyMade { id: string; name: string; about: string; address: string; secretHeader: string; /** How to get a key, for the admin. */ key: string; actions: PluginAction[]; test: PluginTest }

const text = (description: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'string', description, ...more })
const form = (properties: Record<string, unknown>, required: string[]): Record<string, unknown> => ({ type: 'object', properties, required, additionalProperties: false })
const REPO = { owner: text('The person or company the project belongs to', { maxLength: 100 }), repo: text('Name of the project (repository)', { maxLength: 100 }) }
const NUMBER = { type: 'integer', minimum: 1, description: 'Its number' }
const PAGE = { per_page: { type: 'integer', minimum: 1, maximum: 30, description: 'How many, 30 at most' }, page: { type: 'integer', minimum: 1, description: 'Which page of the list' } }
const STATE = { state: { type: 'string', enum: ['open', 'closed', 'all'] } }
const ISSUE = ['number', 'title', 'state', 'user.login', 'labels.name', 'assignees.login', 'comments', 'created_at', 'updated_at', 'html_url']
const PULL = ['number', 'title', 'state', 'draft', 'merged_at', 'user.login', 'head.ref', 'base.ref', 'created_at', 'updated_at', 'html_url']
const look = (name: string, describe: string, path: string, schema: Record<string, unknown>, keep: string[]): PluginAction => ({ name, describe, schema, risk: 'R', on: true, method: 'GET', path, ...(keep.length > 0 ? { keep } : {}) })

const GITHUB: ReadyMade = {
  id: 'github', name: 'GitHub', about: 'Read issues, files and pull requests. Write a comment or an issue, each one only after a yes.',
  address: 'https://api.github.com', secretHeader: 'authorization',
  key: 'On GitHub: Settings, Developer settings, Personal access tokens, Fine-grained tokens. Choose only the projects your coworkers need. Give "Contents", "Issues" and "Pull requests" the right to read, and "Issues" also the right to write if they should write there.',
  test: { action: 'projects', details: { per_page: 5 } },
  actions: [
    look('projects', 'List the projects (repositories) this connection can reach.', '/user/repos', form({ ...PAGE }, []), ['full_name', 'description', 'private', 'default_branch', 'updated_at']),
    look('issues', 'List the issues of a project. Pull requests are in this list too.', '/repos/{owner}/{repo}/issues', form({ ...REPO, ...STATE, labels: text('Only with these labels, with commas between'), ...PAGE }, ['owner', 'repo']), ISSUE),
    look('issue', 'Read one issue or pull request in full.', '/repos/{owner}/{repo}/issues/{number}', form({ ...REPO, number: NUMBER }, ['owner', 'repo', 'number']), [...ISSUE, 'body', 'closed_at']),
    look('comments', 'Read what people wrote under an issue or pull request.', '/repos/{owner}/{repo}/issues/{number}/comments', form({ ...REPO, number: NUMBER, ...PAGE }, ['owner', 'repo', 'number']), ['id', 'user.login', 'created_at', 'body', 'html_url']),
    look('search', 'Search issues and pull requests by words, for example: roof repo:owner/name is:open', '/search/issues', form({ q: text('The words to search for', { maxLength: 250 }), ...PAGE }, ['q']), ['total_count', ...ISSUE.map((k) => `items.${k}`)]),
    look('pull_requests', 'List the pull requests of a project.', '/repos/{owner}/{repo}/pulls', form({ ...REPO, ...STATE, ...PAGE }, ['owner', 'repo']), PULL),
    look('pull_request', 'Read one pull request.', '/repos/{owner}/{repo}/pulls/{number}', form({ ...REPO, number: NUMBER }, ['owner', 'repo', 'number']), [...PULL, 'body', 'mergeable', 'additions', 'deletions', 'changed_files']),
    look('pull_request_files', 'See which files a pull request changes, and how.', '/repos/{owner}/{repo}/pulls/{number}/files', form({ ...REPO, number: NUMBER, ...PAGE }, ['owner', 'repo', 'number']), ['filename', 'status', 'additions', 'deletions', 'patch']),
    look('top_files', 'List the files and folders at the top of a project.', '/repos/{owner}/{repo}/contents', form({ ...REPO, ref: text('Branch, only if not the main one') }, ['owner', 'repo']), ['name', 'path', 'type', 'size']),
    look('files', 'List the files in a folder of a project.', '/repos/{owner}/{repo}/contents/{path}', form({ ...REPO, path: text('The folder, for example docs/plans', { maxLength: 500 }), ref: text('Branch, only if not the main one') }, ['owner', 'repo', 'path']), ['name', 'path', 'type', 'size']),
    { ...look('file', 'Read one text file of a project.', '/repos/{owner}/{repo}/contents/{path}', form({ ...REPO, path: text('The file, for example docs/plan.md', { maxLength: 500 }), ref: text('Branch, only if not the main one') }, ['owner', 'repo', 'path']), []), accept: 'application/vnd.github.raw+json' },
    { name: 'write_comment', describe: 'Write a comment under an issue or pull request.', schema: form({ ...REPO, number: NUMBER, body: text('The comment', { maxLength: 20_000 }) }, ['owner', 'repo', 'number', 'body']), risk: 'S', on: true, method: 'POST', path: '/repos/{owner}/{repo}/issues/{number}/comments', keep: ['id', 'html_url'] },
    { name: 'write_issue', describe: 'Write a new issue in a project.', schema: form({ ...REPO, title: text('The title', { maxLength: 250 }), body: text('The text', { maxLength: 20_000 }), labels: { type: 'array', items: { type: 'string', maxLength: 50 }, maxItems: 10 } }, ['owner', 'repo', 'title']), risk: 'S', on: true, method: 'POST', path: '/repos/{owner}/{repo}/issues', keep: ['number', 'title', 'html_url'] },
  ],
}
export const READY_MADE: Readonly<Record<'github', ReadyMade>> = { github: GITHUB }

/**
 * Only the named parts of an answer: services send whole books about each thing, and a coworker has little room.
 * "user.login" goes into things and through lists. An answer in another form than expected is given as it is.
 */
export function onlyThese(text: string, keep: readonly string[]): string {
  let all: unknown
  try { all = JSON.parse(text) } catch { return text }
  const take = (v: unknown, paths: ReadonlyArray<readonly string[]>): unknown => {
    if (Array.isArray(v)) return v.map((x) => take(x, paths))
    if (v === null || typeof v !== 'object') return v
    const heads = [...new Set(paths.map((p) => p[0]!))]
    return Object.fromEntries(heads.filter((h) => Object.prototype.hasOwnProperty.call(v, h)).map((h) => {
      const below = paths.filter((p) => p[0] === h).map((p) => p.slice(1))
      return [h, below.some((p) => p.length === 0) ? (v as Record<string, unknown>)[h] : take((v as Record<string, unknown>)[h], below)]
    }))
  }
  const kept = take(all, keep.map((k) => k.split('.')))
  const empty = kept !== null && typeof kept === 'object' && !Array.isArray(kept) && Object.keys(kept).length === 0
  return empty ? text : JSON.stringify(kept)
}
