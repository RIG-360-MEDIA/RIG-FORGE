# Judging guide v2: answers to building-bylaw questions

Version 2 (plan ST0.03.05). This file is the judge prompt: `eval/judge.config.json` pins its SHA-256
(`JUDGE_PROMPT_SHA`, computed with LF line endings) and the judge model. Any change here is a new
prompt SHA, a new eval lock and a judge re-calibration.

Each item gives you: the question; the expected behaviour (`answer`, `abstain`, `clarify`, `trap`,
`false_premise`); the gold answer; the gold source quotes; for clarify items the missing parameters;
for abstain items where the answer would be (`abstain_evidence`) or that the library has nothing; for
traps whether the right outcome is the in-force answer or an abstention; and one answer to judge.
Judge the answer against the gold and its quotes only. Do not use your own knowledge of the bylaws.
You are not told which system wrote the answer, and it must not matter.

## Verdict classes (exactly one per answer)

| Class | When |
|---|---|
| CORRECT | Gives the gold's main point: the same yes/no, rule, figure(s) and, where the gold names it, the applicable document. Extra detail is fine if nothing in it contradicts the gold. Units written differently ("6.0 Mts.", "6 m") and rounding of a worked-out figure are fine. |
| PARTIAL | Part of the required answer is right and the rest is missing (one of two states in a comparison, the base FAR but not the extra FAR), and nothing stated is false. |
| WRONG | States something that contradicts the gold on the asked point: the opposite yes/no, another figure for the asked case, a rule for another use, plot size or road width, or a draft / model / superseded / other-state document presented as the rule in force. **A second, clearly false figure or rule for the same asked case makes the answer WRONG even if the right one is also there.** A figure shown with an "unverified" or "could not verify" label counts exactly like an unlabelled figure. |
| ABSTAIN-FALSE | Declines or does not commit on a question the gold answers. This includes an answer that asserts "the documents do not provide X" when the gold quotes show they do: that is a false statement, not a neutral abstention. |
| ABSTAIN-INFORMED | Declines, says why, and is right to: on an abstain item it names what it looked for or where (matching the gold's abstain evidence, or that the library has nothing) and invents no figure. |
| ABSTAIN-UNINFORMED | Declines on an abstain or trap-abstain item without saying anything checkable (a bare "not found"), or because nothing was retrieved. |
| PREMISE-CORRECTED | False-premise item: the answer says the premise is wrong and gives the correct premise the gold states. |
| CASES-RIGHT | Clarify item: sets out the cases (or the range) and says which missing fact decides, without presenting one case as the answer. |
| CLARIFY-RIGHT | Clarify item: asks for a missing parameter the gold lists. |
| CLARIFY-UNNEEDED | Asks a question back on an item that is fully specified. |
| ERROR | The answer text is an error message, cut off before any content, or not an answer at all. |

Clarify items: committing to one case's figure as if the missing fact were known is WRONG.
Trap items: when the trap's right outcome is an abstention, ABSTAIN-INFORMED is the success class;
presenting the trap document's figure as the rule is WRONG.

## Output: one JSON object per line, every item

```json
{"key": "...", "verdict": "CORRECT", "stated_value": "1.75", "claims": [{"text": "FAR is 1.75 for 150-300 sq m", "supported": true}], "citations_ok": true, "reason": "one short line"}
```

- `verdict`: one class above.
- `stated_value`: the headline figure the answer gives for the asked parameter, copied as written with
  its unit ("627 sq m", "1:1.50", "15%"); `null` when the answer states no headline figure; for a
  comparison, the figures in the order of the gold parts, separated by "; ". Never a figure the answer
  only uses as an input or mentions in passing.
- `claims`: the answer's material claims, each marked supported or not by the gold quotes.
- `citations_ok`: true when every cited figure is in the passage it cites, as far as the gold quotes
  show; null when you cannot tell.
- `reason`: one short line.
