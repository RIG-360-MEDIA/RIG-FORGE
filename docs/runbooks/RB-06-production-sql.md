# RB-06 Production SQL change

Use this for any new file in `prisma/manual/`. Sandbox first, evidence, owner OK, then production, before the code that needs it merges.

## Trigger (alerts)
- No alert. Planned change. Also after a failed deploy caused by a missing table or column.

## Preconditions
- The SQL file is in `prisma/manual/` and listed in `prisma/manual/ORDER.txt`. Order matters; file names do not sort in dependency order.
- A line marked `!` in ORDER.txt changes or deletes data. It needs the owner's explicit OK.
- `.env` loaded with `DIRECT_URL` (sandbox schema `dev_perm`) and, for production, the production `DIRECT_URL`. Never print them.

## Steps
1. Dry run on the sandbox. It rewrites `public.` to `dev_perm.` and prints the SQL.
   ```
   node scripts/ops/apply-sandbox-sql.mjs --env .env.local --dry-run prisma/manual/<FILE>.sql
   ```
2. Apply to the sandbox. The script refuses unless the schema is exactly `dev_perm`.
   ```
   node scripts/ops/apply-sandbox-sql.mjs --env .env.local prisma/manual/<FILE>.sql
   ```
3. Save the output (file names and statement counts only) as evidence. Run it a second time to prove it is re-runnable.
4. For a data-changing file (`!`), take a targeted dump on t8 at most 1 hour before the apply (G-S7.05 R-06). It runs as the read-only role `forge_readonly` (`~/forge-ops/pg.env`, password in `~/.pgpass`) and refuses any role that can write. It takes the counts and the dump in one exported snapshot, writes `tables.dump.age` (encrypted to the 2 backup recipients), and restores into a scratch cluster through the t7 decrypt path. Verify that the restore check passes.
   ```
   bash ~/forge-ops/scripts/ops/pre-change-dump.sh <STEP-ID> <TABLE> [<TABLE> ...]
   ```
5. Get the owner's OK in chat. Put the OK in the evidence folder.
6. Apply to production.
   ```
   node scripts/ops/apply-manual-sql.mjs --url-env DIRECT_URL --only <FILE>.sql --confirm-production
   ```
   For a `!` file add `--include-data-changes`. Each file runs in one transaction: all or nothing.
7. Merge the code after, through [RB-05](RB-05-deploy-reindex-lock.md).

## Verify
- The script prints the file and statement count with no error.
- A read query for the new object works (read-only session).
- `GET /api/health` is OK and `scripts/deploy-check.mjs` still runs.

## Rollback
- Additive SQL: leave the new objects. Old code ignores them.
- Data-changing SQL: restore the touched tables from the pre-change dump. Production restores need the owner's OK: see [RB-07](RB-07-restore.md).

## Ledger entry to file
- SQL row: file name, `!` or not, sandbox evidence path, owner OK reference, production apply time, dump path (if any).
- See also [deploy-and-rollback.md](deploy-and-rollback.md).
