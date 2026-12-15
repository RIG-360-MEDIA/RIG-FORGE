#!/usr/bin/env bash
# CI-busy guard for measurement jobs on a shared box (plan ST0.11.01, ST7.01.02
# SUB a; memory "t3 test runs starve CI", 27 Oct). Read-only.
#
# Exit 0 = idle. Exit 1 = busy OR unknown (unknown is treated as busy).
# Prints one line saying why.
#
# Signals:
#  1. A self-hosted runner job on THIS host: the Actions runner starts a
#     Runner.Worker process for each job (ROBIN's robin-ci on t3; any Forge
#     self-hosted runner). Runner.Listener alone is idle.
#  2. Optional: GitHub API busy flag of the runners of the repos in
#     CI_GUARD_REPOS (space separated "owner/repo"; needs a token that may read
#     runners). Any API failure = unknown = busy.
#
# Test hooks (fixtures, no real processes): CI_GUARD_PS_CMD (prints the
# process list, one command line per row), CI_GUARD_GH_CMD (replaces `gh`).
set -uo pipefail

ps_cmd="${CI_GUARD_PS_CMD:-ps -eo args=}"
if ! procs="$(sh -c "$ps_cmd" 2>/dev/null)"; then
  echo "busy: cannot list processes (unknown is treated as busy)"
  exit 1
fi
if printf '%s\n' "$procs" | grep -q 'Runner\.Worker'; then
  echo "busy: a self-hosted runner job is active on this host (Runner.Worker)"
  exit 1
fi

gh_cmd="${CI_GUARD_GH_CMD:-gh}"
for repo in ${CI_GUARD_REPOS:-}; do
  n="$($gh_cmd api "repos/$repo/actions/runners" --jq '[.runners[] | select(.busy)] | length' 2>/dev/null)" || {
    echo "busy: runner state of $repo unknown (API failed; unknown is treated as busy)"
    exit 1
  }
  case "$n" in
    ''|*[!0-9]*) echo "busy: runner state of $repo unreadable ($n)"; exit 1 ;;
  esac
  if [ "$n" -gt 0 ]; then
    echo "busy: $n busy runner(s) in $repo"
    exit 1
  fi
done

echo "idle: no runner job active"
exit 0
