#!/usr/bin/env python3
"""Copy stdin to stdout and write the SHA-256 of the bytes to a file (backup-age.sh).

Lets a backup be encrypted on the fly while its plaintext checksum is still known,
so no plaintext copy is ever written to disk (plan ST7.05.02, T7-S4).

Usage: hash_tee.py SHA_FILE [CHECK_CMD ARG...]
With CHECK_CMD, the same bytes are also fed to that command's stdin (for example
`pg_restore -l` to prove the dump is readable). A check command that stops reading
early is fine; a non-zero exit of it makes this program exit 3.
Exit: 0 ok, 3 check command failed, 1 any read/write error (e.g. the encryptor died).
"""
import hashlib
import subprocess
import sys


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        sys.stderr.write("usage: hash_tee.py SHA_FILE [CHECK_CMD ARG...]\n")
        return 1
    sha_file, check = argv[1], argv[2:]
    digest = hashlib.sha256()
    proc = subprocess.Popen(check, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL) if check else None
    feeding = proc is not None
    src, dst = sys.stdin.buffer, sys.stdout.buffer
    while True:
        block = src.read(1 << 20)
        if not block:
            break
        digest.update(block)
        dst.write(block)
        if feeding:
            try:
                proc.stdin.write(block)
            except BrokenPipeError:
                feeding = False
    dst.flush()
    rc = 0
    if proc is not None:
        try:
            proc.stdin.close()
        except BrokenPipeError:
            pass
        rc = proc.wait()
    with open(sha_file, "w", encoding="ascii") as f:
        f.write(digest.hexdigest() + "\n")
    return 0 if rc == 0 else 3


if __name__ == "__main__":
    sys.exit(main(sys.argv))
