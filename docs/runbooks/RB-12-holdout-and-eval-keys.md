# RB-12 Holdout key and eval signing key handling (owner only)

Only the owner does this runbook. An agent or operator who is not the owner stops after step 1 and tells the owner. Never print, paste, log or commit a key. Env and secret NAMES only.

## Trigger (alerts)
- AL-26 eval signature abuse (page): more than 5 rejected signed requests in 1 hour, or a security-audit row from an unexpected source IP.
- AL-13 holdout leak (from [RB-10](RB-10-drift-leak-anchor-gold.md)). A suspected leak. A person with access leaving. Per-phase rotation of `EVAL_SIGNING_KEY`.

## Preconditions
- The holdout `age` key lives only in the `forge-holdout` repository `holdout` environment secret, and the owner's offline copy. No key on the laptop, t3, t7, t8, or with the judge. The judge recomputes from published counts (JR-4).
- `MONPROD_AGE_KEY` lives only in the `forge-mon` environment (no approval step; rotated together with the holdout key).
- NAS-HOLD key (decision D-24 = no): offline with the owner. Used only in the owner-only OS account on t3.
- `EVAL_SIGNING_KEY`: set in Render and in t8 `~/forge-ops/monitor.env`.

## Steps
1. Not the owner? Stop. Tell the owner the alert id and time.
2. Rotating the holdout key (after a canary hit, a suspected leak, or a person leaving):
   - The owner generates a new `age` key on an offline machine. The private part never goes into chat.
   - A `forge-holdout` workflow re-encrypts the tranches with the new public key (not yet built, plan; interim: the owner re-encrypts offline and uploads).
   - Update the `holdout` environment secret. Delete the old secret. Revoke the old key offline.
   - Rotate `MONPROD_AGE_KEY` in `forge-mon` in the same sitting.
3. Rotating `EVAL_SIGNING_KEY` (per phase, and after AL-26):
   - Create a new value in a password manager.
   - Set it in the Render environment (restart follows) and in t8 `monitor.env` (mode 600). Do both in one sitting, then run the answer probe to confirm.
   - Revoke the old value everywhere. Requests signed with it must now be rejected.
4. AL-26 triage: read the audit rows (time, source IP, reason). A replay or expired nonce from one IP is probing. Rotate. An unexpected source IP on a valid key means the key leaked: rotate at once.
5. Record each rotation in `forge-holdout/ACCESS.md` (repo not yet built; interim: a dated line in the owner's offline log).
6. Check that no key sits on builder hosts: search by file name only, never print contents.

## Verify
- The old key fails, the new key works (nightly run and probes pass).
- AL-26 stops firing within one hour. Rejected requests are back near zero.

## Rollback
- Keys have no rollback. If the new key fails, generate another. Never restore a key suspected of leaking.

## Ledger entry to file
- Row with date, which secret NAMES rotated, reason, owner confirmation. No values. Link to the `ACCESS.md` line.
