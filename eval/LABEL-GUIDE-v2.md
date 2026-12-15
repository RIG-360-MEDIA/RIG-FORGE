# Gold labelling guide v2

Version 2, 15 Dec 2026 (plan ST0.03.03). Replaces `eval/guideline.md` (v1) for every new gold item:
BY-VAL, holdout tranches, variants, chat forms, MON-PROD, FRESH, BY-EDITION-N, NAS, and the BY-DEV
upgrade to gold v1.1. The same file is copied into `forge-holdout` for its writer workflows.

Machine form: `eval/gold-schema-v2.json` (fields), `eval/units-v2.json` (units), `scripts/eval/gold_v2.py`
(every rule below, as code). `python scripts/eval/verify_gold.py --items <file> --schema-v2` must print
0 violations before a set is used.

## 1. Who labels (owner decision, 15 Dec 2026)

There is no human architect in the labelling loop. Every gold label is made by:

1. **Two gold-labeller agents**, run separately and blind: each sees the item, this guide and the
   page images, and nothing else. Never a system answer, a score, a tier, the other labeller's label,
   the item's earlier gold or the purpose of the experiment.
2. **One gold-adjudicator agent**, only where the two labels disagree. It sees the guide, the item,
   the page images and the two labels (in an order decided by a hash of the item id, so it cannot tell
   which run is which). It decides each disagreement by this guide **against the page image**, and
   records why.

The **page image is the authority**. The text layer is used only to copy exact wording. A label that
the page image does not support is wrong, whoever wrote it.

Where the plan says "architect" for a gold label, a gold check or an architect-written question, read
it as this two-labeller-plus-adjudicator process; where it says "architect-written question", the
question is a `blind-paraphrase` (section 6).

Residual risk, stated so no one reads more into the labels than they hold: writers, labellers,
adjudicator and the answer judge are all Claude models, so some of their errors are correlated
(RISK-58). Counter-measures kept: two independent labeller runs, page-image verification, the
`wording` and `overlap` fields (results are reported by overlap band and by wording), and a non-Claude
cross-check (MiniCheck-FT5) on English faithfulness.

Agreement is reported for every batch: per field, raw agreement and Cohen's kappa between the two
labeller runs (`labeller-agreement.md`), before adjudication.

## 2. Procedure

New sets (in `forge-holdout` for holdout material):

1. A writer agent drafts an item from one page image (question, behaviour, evidence quote).
2. Labeller A and labeller B label it blind (section 3 fields).
3. Code check: `verify_gold.py` (quote on its page, figure in its quote) and `--schema-v2`.
4. The adjudicator settles every field where A and B differ.
5. An item that cannot be made unambiguous after adjudication goes to `excluded.jsonl` with the reason
   (Q-05). It is never forced into a label.

BY-DEV v1 -> v1.1 (`scripts/eval/gold_v11.py`):

1. `auto`: fills the fields a script can fill without judgement (overlap, wording, unit alias, single
   printed figure as `alternatives`, FAR printed x100, `false_premise` behaviour for the false-premise
   category, `missing` -> `missing_parameters`, registry status `notified` / `superseded` / `withdrawn`
   as `legal_status` with basis `registry`). Every change goes to the change log.
2. `select`: one task per item that still breaks a rule, naming the fields to label.
3. Two gold-labeller runs + gold-adjudicator on those tasks, with the page images.
4. `apply`: gold v1.1, change log (item, field, old, new, reason, labeller ids), excluded items.
5. `check --by-dev`: 0 violations. BY-DEV v1.1 alone may keep the v1 provenance
   (`labelling.method = "v1-writer+blind-label"`); every new set uses
   `"two-blind-agents+adjudicator"`.

## 3. Fields every item carries

| Field | Rule | Defect fixed |
|---|---|---|
| `expected_behaviour` | `answer`, `abstain`, `clarify`, `trap` or `false_premise` | S6 |
| `expected.answer` | Required for **every** behaviour. For an answer: the answer in one or two sentences. For clarify: the question the system must ask and the cases it depends on. For abstain: what the abstention must say (why the library cannot answer). For a false premise: the corrected premise, or that none exists. | G1 |
| `expected.abstain_evidence` or `expected.library_has_nothing` | Abstain and false-premise items: the document families where the answer would be (`[{family, file?, why}]`), checked by the labellers in the library list; or `library_has_nothing: true` when no family in the library could hold it. Without one of them the item is not written. Only then is an informed abstention (ABSTAIN-INFORMED) a success. | G2 |
| `source.legal_status`, `source.legal_status_basis` | Answer and trap items: `notified`, `draft`, `superseded`, `withdrawn`, `model` or `guidance`, and whether it was read from the `page`, the `registry` or both. For new items the writer draws only pages whose status the labellers can state from the page; an unclear status means the item is not written. | G3 |
| `ambiguous` | `true` only on clarify items (they are scored by behaviour only). An answer item that turns out ambiguous is rewritten as clarify or excluded. | G4 |
| `expected.unit` | One of `eval/units-v2.json`; a known alias is normalised (raw string kept in `unit_raw`). | S4 |
| `expected.alternatives` | Numeric items: every accepted numeric form, as numbers (`[2, 2.0]` is one; `[300, 3.0]` for a FAR printed as 300). | G5, S8 |
| `expected.parts` | Compound values (`unit: mixed`): one entry per figure, each `{label, value, unit, alternatives}`. | G5 |
| `expected.computed` | `true` when the figure is worked out (tolerance 0.5% relative or the gold's rounding); `false` for a printed figure (matched exactly). | S5 |
| `missing_parameters` | Clarify items: every fact the answer depends on that the question leaves out (`plot_area`, `road_width`, `terrain`, `use`, `authority`, `state`, `date`, ...). | G6 |
| `trap_resolution` | Trap items: `answer` (the in-force rule exists; `expected.answer` gives it) or `abstain` (no in-force source; the system must say so). | S6 |
| `wording`, `overlap` | Section 6. | lexical bias |
| `labelling` | `{method, labeller_ids[2], adjudicated, adjudicator_id, page_image_checked: true}` | provenance |

## 4. Behaviours, and what counts as success

| Behaviour | Success verdict (judge guide v2) |
|---|---|
| answer | CORRECT |
| abstain | ABSTAIN-INFORMED (names where it looked, matching `abstain_evidence`, invents nothing) |
| false_premise | PREMISE-CORRECTED; ABSTAIN-INFORMED only when `library_has_nothing` |
| trap | CORRECT (`trap_resolution: answer`) or ABSTAIN-INFORMED (`trap_resolution: abstain`) |
| clarify | CLARIFY-RIGHT or CASES-RIGHT (asks a listed missing parameter, or sets out every case) |

## 5. Figures

- `value` exactly as printed; `alternatives` as numbers. Devanagari digits are written as printed in
  `value` and as ASCII numbers in `alternatives`.
- A FAR printed as a whole number (300 meaning 3.00) lists both forms.
- One figure per answer item where possible; a question with several figures is either split, or
  carries `parts`.
- For computed figures write the inputs and the working in `expected.answer`.

## 6. Wording and lexical overlap

- `wording`: `page` (written while reading the page), `agent-rewrite` (rewritten into plain words by a
  second agent that did not see the page), or `blind-paraphrase` (written by an agent from a fact card,
  i.e. state, parameter and case, without the page text). The plan's "architect-written" share is met
  with `blind-paraphrase` items.
- `overlap`: token Jaccard between the question and its evidence quotes, computed by
  `gold_v11.py auto` (NFKC, lower case, Devanagari digits to ASCII). Never typed by hand.

## 7. What labellers never see

System answers, retrieval results, scores, judge verdicts, which run or model produced anything, the
category target of the set, and whether an item is a canary. No canary phrase is ever written into a
builder-side file.
