/**
 * An added tool that by its own name or first words changes something can never be called a look. A look runs without a
 * card, so one wrong pick by an admin would let "send_message" or "delete_file" run without anybody being asked.
 * This only makes it stricter: what has a harmless name may change things too, and stays the admin's decision.
 */
const CHANGES = new Set([
  'send', 'reply', 'forward', 'publish', 'post', 'tweet', 'share', 'invite', 'notify', 'submit', 'create', 'add', 'insert', 'write', 'save', 'upload', 'update', 'edit', 'modify', 'patch', 'rename', 'replace',
  'move', 'delete', 'remove', 'erase', 'destroy', 'drop', 'purge', 'trash', 'archive', 'cancel', 'revoke', 'pay', 'refund', 'charge', 'transfer', 'buy', 'purchase', 'approve', 'reject', 'accept', 'merge', 'deploy', 'execute', 'install', 'uninstall', 'enable', 'disable', 'reset', 'book',
])
/** "get_post", "list_share_links", "search_book": the first word says that it only looks. */
const LOOKS = new Set(['get', 'list', 'search', 'find', 'read', 'fetch', 'show', 'view', 'count', 'check', 'describe', 'lookup', 'query', 'download', 'browse'])

const wordsOf = (name: string): string[] => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean)
/** "Sends", "Deleting" and "Creates" are the same words. */
const bare = (w: string): string[] => [w, w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ing$/, ''), w.replace(/ing$/, 'e')]
const isChange = (w: string | undefined): boolean => w !== undefined && bare(w).some((x) => CHANGES.has(x))

/** Does it say itself that it changes something? "chat_send" and "sendMessage" do, and so does "Deletes a file." */
export function saysItChanges(a: { name: string; describe: string }): boolean {
  const name = wordsOf(a.name)
  if (name.some((w) => LOOKS.has(w))) return name.some((w, i) => isChange(w) && /^(?:and|or|then)$/.test(name[i - 1] ?? ''))
  return name.some(isChange) || /\bplace order\b/.test(name.join(' ')) || isChange(wordsOf(a.describe)[0])
}
