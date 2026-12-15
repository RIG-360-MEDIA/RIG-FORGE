# Metrics (eval/METRICS.md)

METRICS_VERSION = 1

Copied from plan file `05-QUALITY-STRATEGY.md` (revision 4, 15 Dec 2026) sections 2 (dataset ids and units), 3 (metric catalogue) and 7 (statistics), with an "Implemented by" column (plan ST0.03.04, Q-01). The harness writes `metrics_version` into every run manifest (`scripts/eval-run.ts`, `lib/eval/metrics-version.ts`). Any change to a definition here after S0.09 needs a new version, a recomputed baseline and a forge-judge review.

"Implemented by" is one of: a code pointer (`file#function`); `judge` (the pinned answer judge decides, `eval/judge.config.json`, `eval/JUDGE-GUIDE-v2.md`); or `pending <stage>` (the stage that implements it). `tests/unit/eval-metrics-doc.test.ts` checks every id and pointer.

## Scorer v2 rules (plan ST0.03.02)

The deterministic scorer never overrules the judge (05 section 4.1). `lib/eval/scorer-v2.ts` (`eval-compare --scorer v2`; v1 stays the default until G-S0.03):

| Defect | Rule |
|---|---|
| S1 | The judge's verdict class is the outcome. The numeric check is a separate field; a disagreement is logged as `scorer_judge_conflict`. |
| S2 | The numeric check reads only the judge's `stated_value` (the headline figure for the asked parameter), never every figure in the answer. |
| S3 | Abstention is a judge class. The phrase list only sets the flag `phrase_abstention`. |
| S4 | Units from `eval/units-v2.json` with aliases; a gold unit outside it gives `unit_unknown`, never a wrong unit. |
| S5 | Computed figures (gold `computed`, or category numeric_compute): within 0.5% relative or the gold's printed rounding. Printed figures: exact. |
| S6 | Success is per behaviour (section 3.3); a trap whose gold is an abstention succeeds on ABSTAIN-INFORMED. |
| S7 | An empty answer or a run error is ERROR, counted not correct and reported separately, never as abstention. |
| S8 | A FAR printed as a whole number (gold unit "FAR as printed", or a ratio gold >= 20) accepts the printed and the /100 form. |
| S9 | Without a judge verdict an answer is `unscored`; a gold figure somewhere in the text is not a correct answer. |
| S10 | PARTIAL is its own class (CRAG +0.5), never WRONG unless a false figure is stated. A v1 judge "abstained" on a multi-figure item whose answer states some, not all, gold figures (units checked) becomes PARTIAL (flag `partial_from_numeric`). |

Defects that cannot be decided deterministically are the judge's: S2 (which figure is the headline), S3 (is it an abstention, informed or not), S9 (is the figure stated for the asked case).

## 2. Datasets (ids; full custody rules stay in plan file 05 section 2)

All new bylaws sets are drawn from ONE eligible page pool built in S0.05: every bylaws page with a usable image, minus every page cited by the 695 and every page of the three Uttarakhand diagnosis files. The pool is split at random (seed published after the split) and stratified by category target, page type and state group into disjoint sub-pools, one per set below plus the BY-VAL reserve BY-VAL-RES, so later tranches are exchangeable with earlier ones (RT2-14).

| ID | Content | Size | Use | Visibility |
|---|---|---|---|---|
| BY-DEV | all 695 existing items + 358 variants (spent) | 1,053 rows | tuning, experiments, debugging | full |
| BY-VAL | new validation set, written with the first holdout tranche from its own sub-pool; same strata | 300 base + 150 Hindi + 87 romanised + 87 typo variants (romanised and typo in the tranche proportion, 150 per 520 base, RT3-27) | choosing between candidates (E2, E3, E5, E7-E11, P5 mode variants); intermediate-configuration guards (TH-28) | aggregates and slices with n >= 30; per-item rows only for items that fail a HARD check (so they can be fixed). Spend rule (RT3-10): every selection decision AND every TH-28 run counts as one use; items whose rows were released for a HARD failure move to BY-DEV and are replaced from the BY-VAL reserve sub-pool (BY-VAL-RES, pages only); after 6 uses, and at the start of every phase, BY-VAL is refreshed by a fresh draw from BY-VAL-RES; a configuration that failed TH-28 is re-gated only on a fresh draw (N4). Planning count (RT4-18): about 10 selection decisions, about 15 configuration TH-28 runs, the D-23 content-only TH-28(a) runs (these count as uses) and re-gates give 30-40 uses, so about 10 fresh draws of 624 rows over the program; BY-VAL-RES is sized for 10 draws (10 ST0.05.03) and the draws are costed in D-22 and OWN-03 |
| BY-HOLD-N1 | holdout tranche 1: 520 items, >= 420 answerable, each category >= 30, numeric_compute + multi_hop >= 100, version >= 60; >= 100 questions written or rewritten by the architect in their own words without the page (RT2-18); 40% agent rewrites in plain wording; + Hindi 300, romanised 150, typo 150 variants; + 150 chat-form rewrites | 520 + 600 + 150 | decides G-P1; guard (retrieval-only, non-regression) for G-P2, G-P3 | gate-level verdicts only (section 2.2) |
| BY-HOLD-N2 | tranche 2, same specification, written in S5.12's preparation from its sub-pool | as N1 | decides G-P5; guard for G-P6 (bylaws non-regression) | gate-level verdicts only |
| BY-HOLD-R | release tranche, same specification, written after the release freeze (S8.04) from its sub-pool | as N1 | decides G-P8 (TH-19); N1/N2 give guard evidence only at P8 | gate-level verdicts only |
| RES-1, RES-2 | reserve sub-pools (pages only; items written only when needed) | pages for 2 tranches | a candidate reworked after a holdout BLOCK is gated on the next reserve tranche, never on the tranche that blocked it | as tranches |
| BY-EDITION-N | 80 version questions on families no gold item touches, written before the lineage fix | 80 | TH-13(c) | as tranches |
| LINEAGE-RAND | 150 random lineage links from untouched families | <= 150 links | TH-13(b), graded by a reviewer who did not make the fixes (RT2-10) | grader and judge |
| OCR-RAND | 120 random OCR/CONVERT pages from the pool, key lines pre-selected before OCR output is seen, double-keyed | 120 pages, about 400 key lines, >= 1,000 digit tokens | TH-14 | aggregates |
| OCR-GT | 150 random pages for the E1 bake-off | 150 | E1 only | full |
| BY-FRESH-Pn | 350 items written after the P1 / P5 candidate is frozen, from the FRESH sub-pool, stratified by category x page type x state group to the tranche mix (about 280 answerable); a reworked candidate gets a NEW draw from unused FRESH sub-pool pages (JUDGE-2 G3) | 350 per phase (+ 350 per rework) | overfitting check TH-20 | gate-level only |
| MON-PROD | bylaws 60 (written in S0.05 from its sub-pool) + 17 romanised + 17 typo variants of bylaws items (RT3-27) + NAS 20 (written in S0.10 under the S0.10 exclusions, RT2-28) | 80 base + 34 variants | production drift checks (H-MON), block-only; TH-29 is computed on the 80 base items, variant rows reported as a separate paired count | owner and judge; builders see verdicts. Custody (N6, RT3-08, RT3-12): ciphertext in `forge-holdout/mon-prod/` encrypted to its own key `MONPROD_AGE_KEY`, held only in the Actions environment `forge-mon` (no approval step, scheduled trigger allowed); this is monitoring, not holdout custody: run class R-MON, listed in `ACCESS.md`, not capped |
| PROBE-24 | bylaws 12 (EN 8, HI 4; a subset of 4 drawn with a seed recorded in the probe manifest (ST0.09.04) also serves the bylaws search stream), NAS 12 (answer 8, search 4) known-answer questions | 24 | availability probes | full |
| BY-REAL | real questions from `query_log` (unsigned only), two labellers + adjudicator, 100% architect-checked | grows | TH-21 | full after labelling |
| NAS-DEV | NAS gold v1 (S0.10) | 100 | NAS tuning, nightly NAS retrieval runs | full |
| NAS-VAL-Pn | NAS guard set (N7, JUDGE-2 G3, RT3-07): 140 items written from the S0.10 NAS document pool (the pool NAS-DEV came from), disjoint from NAS-DEV and NAS-HOLD; never used for tuning; a fresh draw per guarded phase (P1, P2, P3, P5, and the P6 pre-swap leg of TH-30) from the NAS-VAL reserve sub-pool, written when that phase's candidate is frozen (the P1 draw in S0.10); a candidate reworked after a TH-12 BLOCK is re-gated on a fresh draw | 140 per draw | TH-12 guard at G-P1, G-P2, G-P3, G-P5 (with NAS-PERM); TH-30 pre-swap leg before `nas_live` moves (ST6.07.04) | builder-side file next to NAS-DEV (not holdout custody; no decryption); reports give aggregates only, no per-item rows, no slice with n < 30 |
| NAS-HOLD | NAS gold v1 (S0.10) | 140 | the single G-P6 decision run only (TH-17, TH-30; run class R-NAS); never a guard | D-24 = yes: `forge-holdout` like the tranches. D-24 = no: the NAS-HOLD key is held offline by the owner; decryption only by the owner in an owner-only OS account on the NAS host named in 16 (builders have no login to that account), running the code at `EVAL_LOCK_SHA` plus the candidate SHA; plaintext deleted after the run; the owner appends the row to `forge-holdout/ACCESS.md`. Never on the laptop (N7). Residual (host administrator): RISK-03b |
| NAS reserve | S0.10 NAS reserve document pool split into three disjoint sub-pools (RT3-26): NAS-VAL reserve, FRESH-P6, NAS-RES | documents only; items written when needed | NAS-VAL refresh; FRESH-P6 (TH-20 for P6; a reworked candidate gets a new draw from unused FRESH-P6 documents); NAS-RES (one rework decision after a G-P6 BLOCK) | as the set drawn |
| SHELF-PROBE | per shelf entry (N9, JUDGE-2 G2, RT3-08): paraphrases of the entry's question (expected: served) and near-misses that change one of state, edition, a parameter (plot band, area, road width) or use (expected: NOT served); agent-generated from the entry, architect spot-check of 10%; refreshed when entries are added; the unit is one probe question | >= 300 near-misses in total before any shelf switch-on (else "not measured" = BLOCK), plus paraphrases; per entry (RT4-15): >= 8 near-misses, at least 2 per perturbation axis (state, edition, parameter, use), before the entry may serve; an entry below that minimum is "not served" (the matcher skips it); per-entry coverage is reported | M-OPS-10, TH-27 | full (development data; built from staff-approved entries, no holdout text) |
| RULE-PROBE | per newly approved production rule (JUDGE-3 fix 1): probe questions that exercise the rule through the rules path (`findRule`, `RULES_FIRST`), added only where BY-VAL has fewer than 3 rule-type items exercising that rule; written by an agent from the rule's SOURCE PAGE, independently of the rule row (the writer never sees the approved value, so a wrong rule cannot write its own probe; RT4-02), architect spot-check of 10%; the unit is one probe question | >= 3 exercising items per newly approved rule (BY-VAL rule-type items plus RULE-PROBE items); coverage = changed rules with >= 3 exercising items / changed rules; below 100% = "not measured" (RT4-02) | M-OPS-11, TH-31 | full (development data; written from source pages, never from rule rows (JUDGE-5 item 6); no holdout text) |
| NAS-PERM | 48 folder policies x 20 queries built from distinct restricted documents (960 queries, >= 600 distinct documents) x 6 principals: allowed, denied, deactivated, partial group member, just-revoked (within cache lifetime), other company (RT2-13) | 960 x 6 | M-NAS-02 | full |
| ORACLE-O1/O2/O3 | existing oracle contexts on BY-DEV | existing | answer-step experiments, provider parity E6 | full |
| ROUTE-SET | 300 route-labelled questions | 300 | router | full |

## 2.3 Item and evidence units

G(e, C) is implemented by `scripts/eval/resolve_gold.py` (`resolve_unit`; classes intact / split / copy / text-absent; copy clusters by NFKC text hash of >= 100 characters). The harness joins resolved units to passages by `<path>#<chunkIndex>` (`lib/eval/resolved-gold.ts`). Deviation, recorded: rel 1 ("same page, not gold") in M-RET-02 needs the passage's page; passages without a page number get rel 0, so nDCG is conservative until page numbers are in every payload.

- Item q: one question with one expected behaviour (answer, abstain, clarify, trap, false premise). Answerable = answer or trap.
- Evidence unit e: one (file, page, quote) row.
- Gold unit set G(e, C): points of collection C whose normalised text contains quote e (NFKC, lowercase, Devanagari digits to ASCII, spaces and punctuation removed; rapidfuzz `partial_ratio` >= 88 in one point, or table rows >= 90% of tokens in order with gap <= 8), restricted to the gold page when C has pages, plus the text-hash cluster. Empty = text-absent (a miss, reported as data loss).

## 3. Metric catalogue (precise definitions)

Notation: N = items in the split (exclusions always reported); topk(q, s) = first k points of item q at stage s; stages `raw-dense`, `raw-sparse`, `fused`, `post-scope`, `post-rerank`, `final-context`.

### 3.1 Retrieval (unit: evidence unit, per item, mean over items)

| ID | Metric | Formula | Implemented by |
|---|---|---|---|
| M-RET-01 | Evidence recall@k | R@k(q, s) = (1/\|E_q\|) * sum_e 1[G(e,C) intersects topk(q,s)]; k in {1, 5, 10, 20, 50, 100}; also all-evidence recall@k | `lib/eval/retrieval-metrics.ts#evidenceRecallAtK`, `lib/eval/retrieval-metrics.ts#allEvidenceRecallAtK` |
| M-RET-02 | nDCG@10 | rel 2 = gold unit; rel 1 = same page or same clause/table, not gold; DCG@10 = sum (2^rel - 1)/log2(i+1); IDCG from the ideal ordering; one credit per text-hash cluster | `lib/eval/retrieval-metrics.ts#ndcgAtK` |
| M-RET-03 | MRR@100 | mean of 1/rank of the first gold unit in top 100 (0 if absent) | `lib/eval/retrieval-metrics.ts#mrrAtK` |
| M-RET-04 | Document recall@k | secondary; primary only for NAS find-document items | `lib/eval/retrieval-metrics.ts#documentRecallAtK` |
| M-RET-05 | Duplicate share@10 | share of top-10 points whose text hash appeared higher | `lib/eval/retrieval-metrics.ts#duplicateShareAtK` |
| M-RET-06 | Filter-harm rate | items where a hard filter removed a gold unit that the unscoped pass ranked in its top 20 | pending ST0.04.03 (needs the unscoped pass in the harness) |
| M-RET-07 | Empty-result rate | items with 0 points after the stage | `lib/eval/retrieval-metrics.ts#isEmptyResult` |

### 3.2 Context

| ID | Metric | Formula | Implemented by |
|---|---|---|---|
| M-CTX-01 | Gold-passage reach (context recall) | M-RET-01 at `final-context`, k = all passages in the prompt; item-level "all reached" also | `lib/eval/retrieval-metrics.ts#contextRecall` |
| M-CTX-02 | Context precision (RAGAS rank-weighted) | CP(q) = sum_{k=1..K} (Precision@k * v_k) / (relevant in top K); relevance = rel >= 1 by resolver or judge-relevant (judge relevance on a 100-item sample per run) | `lib/eval/quality-metrics.ts#contextPrecision`, `lib/eval/quality-metrics.ts#resolverRelevance` |
| M-CTX-03 | Claim recall (RAGChecker) | reference claims entailed by the final context / reference claims | pending ST0.04.04 (judge entailment) |
| M-CTX-04 | Context budget use | prompt tokens (real tokenizer), passages dropped or truncated | pending ST0.04.03 |
| M-CTX-05 | Sufficient-context rate | items the autorater labels sufficient (Joren et al. 2024) | judge (sufficiency autorater; prompt pending ST0.04.04) |

M-CTX-02: the resolver-relevance part is implemented and reported by H-RET (`scripts/eval/h-ret.ts`); the judge-relevant 100-item sample per run stays with ST0.04.04. M-ABS-04 and M-ECE need the sufficiency score in the rows (P5); the functions are ready.

### 3.3 Generation

Verdict classes: CORRECT, PARTIAL, WRONG, ABSTAIN-FALSE, ABSTAIN-INFORMED, ABSTAIN-UNINFORMED, PREMISE-CORRECTED, CASES-RIGHT, CLARIFY-RIGHT, CLARIFY-UNNEEDED, ERROR (never merged into abstention). A figure shown with an "unverified" label counts toward the verdict exactly like an unlabelled figure: a wrong labelled figure makes the answer WRONG (RT1-19). Success verdict by behaviour: answer -> CORRECT; abstain -> ABSTAIN-INFORMED; false_premise -> PREMISE-CORRECTED (or ABSTAIN-INFORMED if no correct premise exists); trap -> CORRECT; clarify -> CLARIFY-RIGHT or CASES-RIGHT.

| ID | Metric | Formula | Implemented by |
|---|---|---|---|
| M-GEN-01a | Answer correctness | CORRECT / N_answerable; ERROR = not correct after one retry | `lib/eval/metrics-v2.ts#answerCorrectness`, `lib/eval/scorer-v2.ts#outcomeV2` |
| M-GEN-01b | Behaviour accuracy | success verdicts / N | `lib/eval/metrics-v2.ts#behaviourAccuracy`, `lib/eval/scorer-v2.ts#isSuccess` |
| M-GEN-02 | Wrong rate | WRONG / N; also per behaviour slice (trap, unanswerable, false premise) and per state group | `lib/eval/metrics-v2.ts#wrongRate` |
| M-GEN-03 | Faithfulness | supported atomic claims / claims, mean over answered items (judge; MiniCheck-FT5 cross-check on English) | judge (claims[] in the v2 verdict; MiniCheck-FT5 cross-check pending P5) |
| M-GEN-04 | Unsupported-claim rate | answered items with >= 1 unsupported material claim / answered items | judge (claims[] in the v2 verdict) |
| M-GEN-05 | Figure accuracy; invented-figure rate | headline figures equal to gold after normalisation (printed exact; computed within 0.5% relative or gold rounding); invented = answers with a figure in no cited passage and no tool output, EXCEPT a derived figure: a figure computed by arithmetic from cited figures and re-computed (equal after normalisation) by the verifier or the calculator is not invented (N4, RT3-04); a derived figure that the re-computation does not reproduce is invented; counted once per DISTINCT item over the primary provider's answers on the gate tranche plus FRESH (about 620 answered distinct items), never pooled with BY-DEV or repeated runs (RT2-24) | `lib/eval/scorer-v2.ts#scoreNumericV2`, `lib/eval/acceptance.ts#figuresNotInCitedPassages` |
| M-GEN-06 | Citation recall / precision (ALCE, Gao et al. 2023) | recall: statements whose cited passages jointly entail them / statements; a citation is irrelevant if it alone does not entail its statement and the others still do; precision = relevant citations / citations. Pooled ratios over all statements (citations) of all answered items of the gate tranche, primary provider; interval: bootstrap resampling ANSWERS (cluster), 10,000. NLI by the pinned judge (deviation from ALCE's TRUE-T5, recorded) | judge (citations_ok in the v2 verdict; ALCE pooling pending P5) |
| M-GEN-07 | Guard metrics | precision and recall of flags; correct-figure deletions (must be 0); **unverified-headline rate**: answers whose headline figure is flagged unsupported but still shown as the answer (must be 0: a flagged figure may appear only in a labelled "could not verify" note, never as the answer) | pending P5 |
| M-GEN-08 | Right-edition rate | version items answered from the in-force edition / version items | judge (version items; edition check pending P1) |
| M-GEN-09 | Answer-language correctness | Hindi-question answers in Hindi with figures preserved / Hindi-question answers | pending P5 |
| M-GEN-10 | Per-provider correctness | M-GEN-01a and M-GEN-02 computed separately for each provider and model of the production chain (RT1-03) | pending S0.09 (rows carry provider; per-provider slicing of M-GEN-01a/02) |

### 3.4 Abstention, clarify, routing, calibration

| ID | Metric | Formula | Implemented by |
|---|---|---|---|
| M-ABS-01 | CRAG score | mean of +1 success, +0.5 PARTIAL, 0 abstention on answerable, -1 WRONG (Yang et al. 2024) | `lib/eval/metrics-v2.ts#cragMean` |
| M-ABS-02 | Over-abstention | ABSTAIN-FALSE / N_answerable | `lib/eval/metrics-v2.ts#overAbstention` |
| M-ABS-03 | Abstention recall | (ABSTAIN-INFORMED + PREMISE-CORRECTED) / (unanswerable + false-premise items) | `lib/eval/metrics-v2.ts#abstentionRecall` |
| M-ABS-04 | Selective accuracy, coverage, AURC | CORRECT / answered answerable; answered / answerable; area under the risk-coverage curve using the sufficiency score | `lib/eval/quality-metrics.ts#selectiveMetrics` |
| M-ABS-05 | Clarify appropriateness | (a) clarify recall on clarify items (asked a gold-listed missing parameter, or case table answering every gold case); (b) unneeded-clarify rate on fully specified items; (c) correctness after the simulated dialogue | judge (CLARIFY-RIGHT / CASES-RIGHT / CLARIFY-UNNEEDED; dialogue part pending P5) |
| M-ABS-06 | Premise-correction rate | PREMISE-CORRECTED / false-premise items | `lib/eval/metrics-v2.ts#premiseCorrectionRate` |
| M-ABS-07 | Re-ask violations; all-cases compliance | re-asks of a known slot (must be 0); "show all cases" answered with a case table (must be 100%) | pending P5 |
| M-ABS-08 | Turns to resolution; loop-bound violations | median and p90 turns; violations = dialogues exceeding required parameters + 1 turns (must be 0: gated, RT1-28) | pending P5 |
| M-ABS-09 | Routing accuracy | items routed to the expected source / items | pending P2 |
| M-ECE | Calibration of the sufficiency / confidence score | expected calibration error = sum over 10 equal-mass bins of (bin share) x \|mean confidence - accuracy\|; unit: answerable item; split: gate tranche; interval: BCa bootstrap clustered by base item, 10,000 resamples; REQUIRED wherever the score drives abstention (K17) | `lib/eval/quality-metrics.ts#expectedCalibrationError`, `lib/eval/quality-metrics.ts#eceWithCi` |

### 3.5 Operations

One window rule everywhere (RT2-15, RT2-20): a production observation window lasts the later of 4 days and the minimum count named for its metric, at most 28 days; if a SIGNED count is not reached in 28 days the criterion is BLOCK (the operator raises the probe rate within D-22). Unsigned (real) and signed (eval/probe) traffic are counted and reported separately; an unsigned count never BLOCKs a window (RT4-07).

Unsigned minimums (decided now, RT3-11): at today's traffic (RISK-07: about 1 query-log row) the >= 30 unsigned requests per window cannot fill. So a window closes when its signed counts are met (later of 4 days and counts); the unsigned count is recorded; if it is below 30 the unit's level is "L6-syn" (measured on synthetic traffic only, 06 section 5), never "L6". L6-syn meets a "DoD target: L6" only under the proposed RISK-07 acceptance (pending OWN-25); until that is signed it does not. Every report line for an L6-syn unit, and the L7 line of a phase gate that relies on one, carries "synthetic traffic only" (level "L7-syn", 06 section 1) (RT4-07). This is the one traffic rule for every window and phase gate (RT4-07). Unsigned minimums are enforced cumulatively at G-P8 (TH-19 and TH-05, >= 30 unsigned requests per path over the soak) or accepted by the owner in writing (RISK-07, pending OWN-25). Latency (M-OPS-01): per window, the 300-request minimum applies to the English Bylaws-tab path only; Hindi and chat-path latency (8 and 4 probes a day, so 37.5 and 75 days for 300) are gated at the 14-day soaks (S4.04, S8.04), whose probe schedule adds Hindi and chat latency probes to reach 300 each: 22 a day each over the 14 days = 308 each (14 ST4.04.01, 18 ST8.04.01; cost in D-22; RT4-07).

| ID | Metric | Definition | Implemented by |
|---|---|---|---|
| M-OPS-01 | Latency | p50/p95/p99 of time to final answer and to first token, per path, language and source. Unit: request. Minimum: 300 requests (signed + unsigned) per path; real requests reported separately. Interval: distribution-free order-statistic 95% CI of the quantile (ranks from Binomial(n, q): for n = 300 the p95 CI is the 277th to 293rd value (coverage 96.7%); for n = 1,053 the 986th to 1,015th (coverage 96.0%); `scratchpad\r3x_stats.py`, RT3-25) | pending P7 |
| M-OPS-02 | Availability | separate probe streams per source (RT2-12): bylaws search probe and NAS search probe every 5 minutes each (14 days = 4,032 each); bylaws answer probe and NAS answer probe hourly each (336 each). Answer probes call the REAL user routes with the eval account (RT2-11): Bylaws tab with the state dropdown, and for 4 of each source's questions per day the chat route with a 2-turn clarify script; search probes call the user search route. Success = HTTP 200, no error, expected figure (answer) or expected document in top 5 (search), within 60 s. Wilson bounds reported (336 probes with 3 failures: 99.1%, lower bound 97.4%). Denominator = SCHEDULED slots (RT3-20): an unrecorded slot counts as a failure unless independent production evidence (traces or Render logs) shows the route served in that hour; one recording rule everywhere (17, 18) | pending P7 |
| M-OPS-03 | Error rate | provider failure, timeout or empty answer / requests (unsigned and signed separately) | pending P7 |
| M-OPS-04 | Degraded rate | answers with any degraded flag / answers | pending P7 |
| M-OPS-05 | Drift | payload vs projection differences; points without `docId`; both 0 | pending P7 |
| M-OPS-06 | Cost and quota | spend per 100 answers per provider; free-tier headroom; eval, probe and judge spend against D-22 | pending P7 |
| M-OPS-07 | Ingest quality | catastrophic OCR pages, failed tables in REVIEW, unknown-status documents, garbled prefixes | pending P7 |
| M-OPS-08 | Bylaw intake staleness | days since the oldest detected but unindexed bylaw change | pending P7 |
| M-OPS-09 | Trace completeness, unsigned | share of unsigned answer requests with every required stage event; the unsigned count is reported per window; the >= 30 minimum is enforced cumulatively at G-P8 (TH-05, TH-19), not per window (RT2-15, RT4-07) | pending P7 |
| M-OPS-10 | Shelf serving precision and recall (redefined, N9, JUDGE-2 G2, RT3-08) | unit: one SHELF-PROBE question. Wrong-serve = a near-miss probe that the shelf served, or a served answer for another state or edition. Wrong-serve rate = wrong-serves / near-miss probes, with the Wilson 95% upper bound (0/300 -> 1.26%); served recall = paraphrase probes served with the right entry / paraphrase probes, with Wilson CI. Nightly read-only replay of SHELF-PROBE against the live entries (no holdout, no key). The replay of BY-DEV and BY-VAL questions also reports the number of matches and any wrong-serve among them; the MON-PROD part runs weekly with the H-MON dispatch (class R-MON). Fewer than 300 near-miss probes = "not measured". Per-entry coverage (RT4-15): near-miss count per entry and per perturbation axis; an entry with fewer than 8 near-misses (or fewer than 2 on any axis) is "not served" (Wilson 95% upper bound of 0/8 = 32.4%, of 0/3 = 56.1%) | pending P7 |
| M-OPS-11 | Rules replay (new, N1, RT3-01) | nightly, read-only (read-only DB role): the BY-VAL rule-type items (rule lookup and numeric_compute items whose answer comes from `findRule`) are replayed through the rules path against the CURRENT approved rules; output = list of items whose outcome changed against the last judged run, comparing only deterministic outputs (rule id, value, unit) and the locked scorer's verdict on that value, never LLM text (RT4-02); each change must be linked to a reviewed rule-approval row (admin audit with reviewer); unit: item. Sample size (JUDGE-3 fix 1): n = the number of BY-VAL rule-type items, plus RULE-PROBE items (section 2) where BY-VAL has too few rule-type items: per newly approved rule, at least 3 probe questions that exercise it (written from the rule's source page independently of the rule row, architect spot-check of 10%; RT4-02). Coverage = changed rules with >= 3 exercising items / changed rules; below 100% = "not measured". Minimum per rule: >= 3 exercising items. The report gives, for each newly approved rule, the number of replay items that exercise it; a rule below the minimum (fewer than 3 exercising items, including 0) is "not measured", and the `data_hash` change it causes does not qualify as data-content (06 section 1) | pending P7 |
| M-OPS-12 | Registry replay (new, RT4-02) | on each registry change (any field in `data_hash`: `jurisdictionState`, edition, approval state), read-only: H-RET on the BY-DEV and BY-VAL items whose gold documents or whose retrieved documents (last nightly run) carry a changed row, plus M-RET-06 (filter harm) by state group on those items. Coverage = changed rows with >= 1 covering item / changed rows. Output: reach change on the covered items (not down > 2 points), cross-state citations (0), filter harm by state group (no increase). Unit: item; changed rows listed. A changed row with no covering item is NOT data-content: it waits for the next gate (06 section 1) | pending P7 |

### 3.6 NAS-specific

| ID | Metric | Definition | Implemented by |
|---|---|---|---|
| M-NAS-01 | Find-document success@5 | gold file (or copy, or later revision for "latest") in the top 5 documents | pending P6 |
| M-NAS-02 | Permission leaks | passages from a folder the principal may not read, over NAS-PERM and permission-sensitive NAS-HOLD items; must be 0. Bounds are stated per policy (0/48 -> Wilson upper 7.4%) and per distinct document (0/600 -> 0.64%), not per query, because leaks cluster by policy and document (RT2-13) | pending P6 |
## 7. Statistics

| Purpose | Method | Implemented by |
|---|---|---|
| Proportion | Wilson score 95% | `lib/eval/stats.ts#wilson` |
| Mean of per-item scores (nDCG, MRR, faithfulness, CRAG) | BCa bootstrap 95%, 10,000 resamples, clustered by base item; seed recorded | `lib/eval/bootstrap.ts#bcaBootstrap`, `lib/eval/bootstrap.ts#meanCi` |
| Pooled ratios (citation recall/precision, key lines) | bootstrap resampling the cluster (answer, page), 10,000 | `lib/eval/bootstrap.ts#pooledRatioCi` |
| Quantiles (latency p95) | distribution-free order-statistic CI (M-OPS-01) | `lib/eval/stats.ts#quantileCi`, `lib/eval/stats.ts#quantileCiRanks` |
| ECE | BCa bootstrap clustered by base item | `lib/eval/quality-metrics.ts#eceWithCi` |
| Paired, binary | exact McNemar two-sided; Newcombe (Tango) CI | `lib/eval/stats.ts#mcnemarExact`, `lib/eval/stats.ts#mcnemarOneSided`, `lib/eval/stats.ts#tangoPaired`, `lib/eval/stats.ts#newcombePaired` |
| Paired, continuous | sign-flip permutation clustered by base item, 10,000 | `lib/eval/bootstrap.ts#signFlipTest` |
| Non-inferiority | one-sided 95% upper bound of the paired difference below the margin | `lib/eval/stats.ts#pairedNonInferiority` |
| Several primaries | Holm-Bonferroni | `lib/eval/stats.ts#holm` |
| Noise | candidate run twice on a seeded 100-item BY-VAL subset; f = flip share (Wilson CI reported, e.g. 6/100 gives 2.8-12.5%); gain accepted only if McNemar p < 0.05 AND d > upper bound of f's CI (conservative, RT2 note on RT1-20) | `lib/eval/stats.ts#wilson`, `lib/eval/stats.ts#mcnemarExact` |
| Overfitting (TH-20) | FRESH (about 280 answerable) vs tranche (>= 420 answerable), one-sided two-proportion test; power 0.83 to detect a 10-point drop at alpha 0.05 (recomputed on answerable denominators, RT2-14) | `lib/eval/stats.ts#twoProportionShiftTest`, `lib/eval/stats.ts#twoProportionPower` |
| Agreement | Cohen's kappa, bootstrap CI (overall); per cut: agreement with Wilson lower bound, kappa reported only (TH-03, RT3-15) | `lib/eval/quality-metrics.ts#cohenKappa`, `lib/eval/bootstrap.ts#bcaBootstrap` |
| Zero-count bounds | Wilson 95% upper bound of 0/n stated with every "0 of n" criterion (0/300 -> 1.26%; 0/600 -> 0.64%) | `lib/eval/stats.ts#wilson` |

Notes (CV-06): BCa = Efron 1987, resampling base-item clusters (an item with its Hindi, romanised and typo variants), acceleration from the leave-one-cluster-out jackknife, seeded generator (default seed 20261215, recorded in every report). The non-inferiority bound is Tango's score bound (one-sided, z = 1.645); Newcombe's method 10 is kept for comparison. Power and sample-size helpers for 7.1 are in `lib/eval/stats.ts` (`mcnemarSampleSize`, `mcnemarExactPower`, `nonInferioritySampleSize`, `nonInferiorityPower`, `mcnemarOneSidedRejectRate`); `tests/unit/eval-stats.test.ts` recomputes every number in 7 and 7.1. Gate reports: `scripts/eval/gate-report.ts` (only slice cells with n >= 30).

### 7.1 Power

McNemar n (two-sided 0.05, power 0.80, normal approximation): n = (z_a/2 sqrt(p_d) + z_b sqrt(p_d - d^2))^2 / d^2.

| p_d \ d | 5 | 6 | 8 | 10 | 12 | 15 points |
|---|---|---|---|---|---|---|
| 0.25 | 783 | 543 | 305 | 194 | 134 | 85 |
| 0.30 | 940 | 652 | 366 | 234 | 162 | 103 |
| 0.35 | 1,097 | 761 | 427 | 273 | 189 | 120 |

Smallest detectable paired change with 420 answerable items: 6.1 / 6.8 / 7.5 points at p_d 0.20 / 0.25 / 0.30 by this formula; 6.3 / 7.0 / 7.7 with exact McNemar power (used for claims). Non-inferiority (one-sided 0.05, power 0.80): n = (z_a + z_b)^2 p_d / m^2: margin 4 at p_d 0.10 needs 387 (tranche 520 suffices); per-member margin 8 at p_d 0.30 needs 290 (so member subsets are 300, RT2-09).

Power stated honestly (normal approximation, power = Phi(m sqrt(n / p_d) - z_a); `scratchpad\r3x_stats.py`, 15 Dec):
- TH-28 wrong-rate NI, margin 5, n = 300 BY-VAL base items: power 0.86 / 0.72 / 0.61 / 0.53 at p_d 0.10 / 0.15 / 0.20 / 0.25; n needed for 0.80: 248 / 371 / 495 / 619 (ceiling; JUDGE-3 fix 6) (RT3-10). Low power here means good configurations fail (false BLOCK), not that bad ones pass.
- TH-30 NAS wrong-rate NI, margin 10, n = 140: power 0.84 / 0.92 / 0.98 at p_d 0.20 / 0.15 / 0.10.
- TH-12 NAS R@10 NI, margin 5, n = 140 (NAS-VAL): power 0.96 / 0.84 / 0.59 at p_d 0.03 / 0.05 / 0.10.
- TH-29 (n = 80, one-sided exact McNemar, p < 0.01): false signal per run with no drift 0.28% / 0.46% / 0.59% / 0.59% at p_d 0.1 / 0.2 / 0.3 / 0.4; with a required confirming run, expected false rollbacks over about 45 H-MON runs (D-22) are at most 0.0016, and the chance of at least one false first signal is 0.12-0.23 (`scratchpad\rt4stats.py`, RT4-13). Cost: power to detect a real 15-point drop is 0.73 / 0.50 per run at p_d 0.2 / 0.3 (0.53 / 0.25 with confirmation); a 20-point drop at p_d 0.3: 0.83 per run (0.69 with confirmation) (RT3-09).

Wilson bounds used (`scratchpad\power3.py`, 13 Dec; `r3x_stats.py`, 15 Dec): 1/150 upper 3.7%; 2/150 upper 4.7%; 3/300 upper 2.9%; 0/300 upper 1.26%; 1/620 upper 0.91%; 3/1,000 upper 0.88%; 4/1,000 upper 1.02%; 0/48 upper 7.4%; 0/600 upper 0.64%; 333/336 lower 97.4%; 330/336 lower 96.2%; 36/40 lower 76.9%; 52/60 lower 75.8%.
