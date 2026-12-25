// Stands alone and loads nothing: the parts that forget and the parts that keep registers load each other in a circle, and
// this is needed while they are still loading. In one of those files it was not there yet when a register was opened first.
/**
 * The registers whose history may hold words of this person. The number of its last change stands in the name, so that what
 * is changed after something was forgotten is looked at too: the value that stood there until then goes into the history.
 * The person stands in it as well, because two people can have written into one register.
 */
export const REGISTERS_WITH_HISTORY = `SELECT $2::text || ':' || r."id" || ':' || (extract(epoch FROM r."changedAt") * 1000)::bigint AS "id" FROM "CoworkerRegister" r WHERE r."organizationId" = $1
  AND ((r."scope" = 'me' AND r."userId" = $2) OR (r."scope" <> 'me' AND EXISTS (SELECT 1 FROM "CoworkerRegisterChange" c WHERE c."organizationId" = $1 AND c."registerId" = r."id" AND c."byUserId" = $2)))`
