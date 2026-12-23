/** `root` is the job the person started ($2 may be any helper in it); `family` is that job and every helper. */
export const JOB_FAMILY = `WITH RECURSIVE up AS (
    SELECT "id","parentJobId" FROM "CoworkerJob" WHERE "organizationId" = $1 AND "id" = $2
    UNION SELECT p."id", p."parentJobId" FROM "CoworkerJob" p JOIN up ON up."parentJobId" = p."id" WHERE p."organizationId" = $1
  ), root AS (SELECT "id" FROM up WHERE "parentJobId" IS NULL
  ), family AS (
    SELECT "id" FROM root UNION SELECT c."id" FROM "CoworkerJob" c JOIN family f ON c."parentJobId" = f."id" WHERE c."organizationId" = $1)`
