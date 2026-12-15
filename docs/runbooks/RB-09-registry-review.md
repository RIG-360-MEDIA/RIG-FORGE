# RB-09 Registry review queue and unknown status

Use this when documents with status `unknown` pile up, or the review queue holds proposals. A document's status decides whether it may be served. Never mark a document current just to clear the alert.

## Trigger (alerts)
- AL-08 unknown status: the count of registry documents with status `unknown` rose since yesterday (warn).
- Related: AL-07 registry drift (see [RB-02](RB-02-alias-swap-back.md)), AL-21 intake staleness ([RB-13](RB-13-out-of-band-intake.md)).

## Preconditions
- Reviewer: the architect or the owner. Approver of a status change: the owner (or the person named for the bylaws domain). The agent proposes. It never approves its own proposal.
- Read-only database access for checks (env `DATABASE_URL`, read-only role).
- Not yet built (plan): the review page `app/(admin)/rag-review`. Interim: the admin review screen and `scripts/ops/smoke-admin-review.ts` for a read check.

## Steps
1. List the new `unknown` documents. Compare today with yesterday from the AL-08 message and the registry (read-only query).
2. For each one, open the source file. Decide: current, superseded, draft, not a bylaw, or still unknown. Cite the document's own date or number.
3. Write the proposal with a reason. Do not change the status directly.
4. Send the proposals for approval. Approval is recorded with name and date.
5. After approval, the projection build picks up the change in the next scheduled window. Do not trigger a build outside the window. Content moves use [RB-13](RB-13-out-of-band-intake.md).
6. Anything you cannot decide in 7 days: leave it `unknown`. Unknown stays unserved or flagged, by design.
7. Never delete a registry row. Never edit the Qdrant payload by hand.

## Verify
- The `unknown` count is flat or falling in the next AL-08 check.
- Drift check: M-OPS-05 drift is 0 and unstamped points are 0 on the live alias.
- Each approved row shows the approver and the date.

## Rollback
- Return the status to its previous value through a new proposal. Both entries stay in history.

## Ledger entry to file
- Registry row: count before and after, the number approved and refused, approver name, dates. A refusal needs a short reason.
