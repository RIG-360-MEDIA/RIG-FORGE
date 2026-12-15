#!/usr/bin/env bash
# Runbook checks (plan ST7.06.01 TEST "link check and a secret scan in CI over docs/runbooks/"):
# all 14 runbooks present, every relative link resolves, every scripts/ops path a runbook
# names exists, no secret-looking value. Run: bash tests/ops/runbooks.test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
D="$ROOT/docs/runbooks"
fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; fails=$((fails + 1)); }

n="$(ls "$D"/RB-[0-9][0-9]-*.md 2>/dev/null | wc -l | tr -d ' ')"
[ "$n" = 14 ] && pass "14 runbooks RB-01..RB-14" || fail "14 runbooks (found $n)"
for i in $(seq -w 1 14); do ls "$D"/RB-"$i"-*.md > /dev/null 2>&1 || fail "RB-$i missing"; done

python3 - "$D" "$ROOT" <<'PY' && pass "every relative link and scripts/ops path resolves" || fail "broken links or paths"
import os, re, sys
d, root = sys.argv[1], sys.argv[2]
bad = []
for f in sorted(os.listdir(d)):
    if not f.endswith(".md"):
        continue
    text = open(os.path.join(d, f), encoding="utf-8").read()
    for link in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", text):
        if re.match(r"[a-z]+://", link):
            continue
        if not os.path.exists(os.path.normpath(os.path.join(d, link))):
            bad.append(f"{f}: link {link}")
    for p in set(re.findall(r"scripts/ops/[A-Za-z0-9_./-]+\.(?:sh|py|ts|mjs|conf|json)", text)):
        if not os.path.exists(os.path.join(root, p)):
            bad.append(f"{f}: path {p}")
for b in bad:
    print("  ", b)
sys.exit(1 if bad else 0)
PY

python3 - "$D" <<'PY' && pass "no secret-looking values in runbooks" || fail "secret-looking values"
import os, re, sys
pats = [r"AKIA[0-9A-Z]{16}", r"gh[pousr]_[A-Za-z0-9]{20,}", r"sk-[A-Za-z0-9]{20,}", r"AGE-SECRET-KEY-1[0-9A-Z]{20,}",
        r"eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}", r"postgres(?:ql)?://[^\s:@/]+:[^\s@<>${}]{6,}@", r"\b\d{9,10}:[A-Za-z0-9_-]{30,}\b"]
hits = []
for f in sorted(os.listdir(sys.argv[1])):
    if f.endswith(".md"):
        t = open(os.path.join(sys.argv[1], f), encoding="utf-8").read()
        hits += [f"{f}: {p}" for p in pats if re.search(p, t)]
for h in hits:
    print("  ", h)
sys.exit(1 if hits else 0)
PY

for a in $(grep -o 'AL-[0-9][0-9]' "$D/ALERTS.md" | sort -u); do
  grep -q "$a" "$D/README.md" || grep -q "| $a |" "$D/ALERTS.md" || fail "$a has no runbook"
done
pass "every alert in ALERTS.md has a row with a runbook"

echo
[ "$fails" = 0 ] && { echo "all runbook checks passed"; exit 0; } || { echo "$fails failed"; exit 1; }
