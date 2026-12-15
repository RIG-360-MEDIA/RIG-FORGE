#!/usr/bin/env bash
# Encryption at rest for backup copies (plan ST7.05.02, T7-S4; G-S7.05: no unencrypted
# copy off the box). Sourced by qdrant-backup.sh, pg-backup.sh and the restore drills.
#
# BACKUP_AGE_RECIPIENT_FILE  age recipients file holding the PUBLIC backup key
#     (box default ~/forge-backups/backup.pub; the private key stays on t7,
#     ~/forgegate/keys/backup.key). When set, every dump and snapshot copy is written
#     as <name>.age and no plaintext copy is written. A missing file, a file without
#     an age1... key, or no age binary is an error: fail closed, never fall back.
#     Not set (CI, laptop): previous plaintext behaviour.
# BACKUP_ENV_FILE  (default ~/forge-ops/backup.env, written by ops-box-deploy.sh): the
#     box default. Only the line BACKUP_AGE_RECIPIENT_FILE=... is read, and only when
#     the variable is not already set in the environment.
# BACKUP_AGE_BIN   (default: age on PATH, else ~/.local/bin/age; cron has a short PATH)
# BACKUP_AGE_MIN_RECIPIENTS (default 1; box default 2 via backup.env, G-S7.05 H-04): the
#     recipient file must hold at least this many age1... keys (the t7 backup key AND the
#     owner's offline key), so no backup depends on one key on one box. Fewer = refused.
# backup.env may also carry BACKUP_AGE_MIN_RECIPIENTS and RESTORE_AGE_DECRYPT; each is read
#     only when the variable is not already set in the environment.
#
# Restore side: RESTORE_AGE_DECRYPT is a command that reads ciphertext on stdin and
# writes plaintext on stdout, run where the private key is, e.g.
#   RESTORE_AGE_DECRYPT='ssh -o BatchMode=yes trijya-7-embed age -d -i forgegate/keys/backup.key'
# Box default (ops-box-deploy.sh, when ~/.ssh/forge_backup_decrypt exists): a key that t7
# forces to its decrypt-only command (restrict, from=; t7 side: forge-backup-decrypt.sh).
BACKUP_AGE_HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGE_HEADER="age-encryption.org/v1"

# Sets BACKUP_ENCRYPT=1|0; on a bad setting returns 1 with BACKUP_AGE_ERROR set.
# One value from the box env file (KEY=value lines; quotes and CR dropped).
backup_age_env_get() { # KEY
  local envf="${BACKUP_ENV_FILE:-$HOME/forge-ops/backup.env}"
  [ -f "$envf" ] || return 0
  sed -n "s/^$1=//p" "$envf" | tr -d '\r"' | head -1
}

# Fills BACKUP_AGE_RECIPIENT_FILE, BACKUP_AGE_MIN_RECIPIENTS, RESTORE_AGE_DECRYPT from the
# box env file where the environment does not set them.
backup_age_load_env() {
  if [ -z "${BACKUP_AGE_RECIPIENT_FILE:-}" ]; then
    BACKUP_AGE_RECIPIENT_FILE="$(backup_age_env_get BACKUP_AGE_RECIPIENT_FILE)"
    BACKUP_AGE_RECIPIENT_FILE="${BACKUP_AGE_RECIPIENT_FILE/#\~/$HOME}"
  fi
  [ -n "${BACKUP_AGE_MIN_RECIPIENTS:-}" ] || BACKUP_AGE_MIN_RECIPIENTS="$(backup_age_env_get BACKUP_AGE_MIN_RECIPIENTS)"
  [ -n "${RESTORE_AGE_DECRYPT:-}" ] || RESTORE_AGE_DECRYPT="$(backup_age_env_get RESTORE_AGE_DECRYPT)"
  return 0
}

backup_age_init() {
  BACKUP_ENCRYPT=0
  BACKUP_AGE_ERROR=""
  backup_age_load_env
  [ -n "${BACKUP_AGE_RECIPIENT_FILE:-}" ] || return 0
  BACKUP_AGE_BIN="${BACKUP_AGE_BIN:-$(command -v age || echo "$HOME/.local/bin/age")}"
  local min="${BACKUP_AGE_MIN_RECIPIENTS:-1}" n=0
  case "$min" in ''|*[!0-9]*) min=1 ;; esac
  [ -r "$BACKUP_AGE_RECIPIENT_FILE" ] && n="$(grep -c '^age1[0-9a-z]\{20,\}' "$BACKUP_AGE_RECIPIENT_FILE")"
  if [ ! -r "$BACKUP_AGE_RECIPIENT_FILE" ]; then
    BACKUP_AGE_ERROR="encryption on but recipient file $BACKUP_AGE_RECIPIENT_FILE is missing: refusing to write a plaintext copy"
  elif [ "$n" = 0 ]; then
    BACKUP_AGE_ERROR="recipient file $BACKUP_AGE_RECIPIENT_FILE holds no age1 public key: refusing to write a plaintext copy"
  elif [ "$n" -lt "$min" ]; then
    BACKUP_AGE_ERROR="recipient file $BACKUP_AGE_RECIPIENT_FILE holds $n age1 key(s), $min required (BACKUP_AGE_MIN_RECIPIENTS): refusing"
  elif [ ! -x "$BACKUP_AGE_BIN" ]; then
    BACKUP_AGE_ERROR="encryption on but no age binary ($BACKUP_AGE_BIN): refusing to write a plaintext copy"
  fi
  [ -z "$BACKUP_AGE_ERROR" ] || return 1
  BACKUP_ENCRYPT=1
}

# Plaintext on stdin -> OUT (age ciphertext). Writes the plaintext SHA-256 to SHA_FILE.
# Optional CHECK_CMD gets the same plaintext on its stdin (must exit 0).
# Returns 0 ok, 2 check failed, 1 encryption/stream failed; leaves no partial file.
backup_age_stream() { # OUT SHA_FILE [CHECK_CMD ARG...]
  local out="$1" shaf="$2" part="$1.part"
  shift 2
  python3 "$BACKUP_AGE_HERE/hash_tee.py" "$shaf" "$@" | "$BACKUP_AGE_BIN" -R "$BACKUP_AGE_RECIPIENT_FILE" -o "$part"
  local -a st=("${PIPESTATUS[@]}")
  if [ "${st[0]}" = 3 ]; then rm -f "$part"; return 2; fi
  if [ "${st[0]}" != 0 ] || [ "${st[1]}" != 0 ] || [ "$(head -c 21 "$part" 2> /dev/null)" != "$AGE_HEADER" ]; then
    rm -f "$part"
    return 1
  fi
  mv "$part" "$out"
}

# Ciphertext IN.age -> plaintext OUT via RESTORE_AGE_DECRYPT; checks the plaintext
# SHA-256 against WANT (if given). Leaves no plaintext on failure.
restore_age_decrypt() { # IN OUT [WANT_SHA256]
  local in="$1" out="$2" want="${3:-}" shaf
  backup_age_load_env
  [ -n "${RESTORE_AGE_DECRYPT:-}" ] || { echo "encrypted backup and RESTORE_AGE_DECRYPT is not set (decrypt on the key host)" >&2; return 1; }
  shaf="$(mktemp)"
  sh -c "$RESTORE_AGE_DECRYPT" < "$in" | python3 "$BACKUP_AGE_HERE/hash_tee.py" "$shaf" > "$out"
  local -a st=("${PIPESTATUS[@]}")
  local got; got="$(tr -d '\n' < "$shaf")"; rm -f "$shaf"
  if [ "${st[0]}" != 0 ] || [ "${st[1]}" != 0 ]; then rm -f "$out"; echo "decryption failed" >&2; return 1; fi
  if [ -n "$want" ] && [ "$got" != "$want" ]; then rm -f "$out"; echo "decrypted SHA-256 $got != recorded $want" >&2; return 1; fi
}
