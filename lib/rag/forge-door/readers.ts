/**
 * Who a person is for the door. It shows a paper only to the people and groups
 * the paper is open to. Everybody of the firm is "staff" today; office folders
 * get groups of their own later, and then only this function changes.
 *
 * Only for people of the firm: never call it for an external (client) account.
 */
export interface DoorReader {
  user: string
  groups: string[]
}

export function readerFor(user: { id: string }): DoorReader {
  return { user: user.id, groups: ['staff'] }
}
