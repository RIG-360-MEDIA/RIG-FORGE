#!/usr/bin/env bash
# Decrypt-only forced command for the backup key host (t7), G-S7.05 H-04 (3).
#
# Installed on t7 as ~/forgegate/bin/forge-backup-decrypt.sh and named in ONE
# authorized_keys line per drill box:
#   restrict,from="<box tailnet IP>",command="$HOME/forgegate/bin/forge-backup-decrypt.sh" ssh-ed25519 ... forge-backup-decrypt@<box>
# The drill box (t3, t8) holds only that key (~/.ssh/forge_backup_decrypt). It can
# send ciphertext and get back either the plaintext (decrypt) or only the
# plaintext's SHA-256 (verify); it can run nothing else on t7 and never sees the
# private key. Nothing is written on t7.
#
#   ssh -i ~/.ssh/forge_backup_decrypt trijya-7@<t7> decrypt < x.age > x
#   ssh -i ~/.ssh/forge_backup_decrypt trijya-7@<t7> verify  < x.age     (prints sha256)
set -uo pipefail
KEY="${FORGE_BACKUP_KEY:-$HOME/forgegate/keys/backup.key}"
AGE="${FORGE_AGE_BIN:-$(command -v age || echo /usr/local/bin/age)}"
case "${SSH_ORIGINAL_COMMAND:-}" in
  decrypt) exec "$AGE" -d -i "$KEY" ;;
  verify)
    "$AGE" -d -i "$KEY" | sha256sum | cut -d' ' -f1
    st=("${PIPESTATUS[@]}")
    [ "${st[0]}" = 0 ] && [ "${st[1]}" = 0 ] || { echo "decrypt failed" >&2; exit 1; }
    ;;
  *) echo "refused: only 'decrypt' or 'verify'" >&2; exit 2 ;;
esac
