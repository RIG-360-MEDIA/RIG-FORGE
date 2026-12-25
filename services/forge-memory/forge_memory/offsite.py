"""One locked file that can be kept on another machine: a base copy and every change since it, sealed with `age`.

The sealing needs only the public line of a key. Opening needs the key itself, which is never part of the file.
"""

from __future__ import annotations

import os
import subprocess
import tarfile
from dataclasses import dataclass
from pathlib import Path

from . import backup

ENDING = ".tar.age"


@dataclass(frozen=True)
class Sealed:
    path: Path
    bytes: int
    sha256: str


def _age(*args: str, **pipes) -> subprocess.Popen:
    try:
        return subprocess.Popen(["age", *args], stderr=subprocess.PIPE, **pipes)
    except FileNotFoundError as problem:
        raise backup.BackupError("the program `age` is not installed") from problem


def _finish(age: subprocess.Popen) -> None:
    said = age.stderr.read().decode(errors="replace").strip()
    if age.wait() != 0:
        raise backup.BackupError(f"age failed: {said[-400:]}")


def log_since(place: backup.Place, copy: Path) -> list[Path]:
    """The change files this base copy needs: from the one it started in, up to the newest."""
    start = backup.start_segment(copy)
    return sorted(f for f in place.log.iterdir()
                  if not f.name.endswith(".part") and (f.name.endswith(".history") or (f.name[:8] == start[:8] and f.name[:24] >= start)))


def seal(place: backup.Place, copy: Path, out: Path, recipient: str) -> Sealed:
    """Check the copy, then write it and its log into one sealed file. The file gets its name only when it is whole."""
    backup.check(place, copy)
    out.parent.mkdir(parents=True, exist_ok=True)
    unfinished = out.with_name(out.name + ".unfinished")
    try:
        with unfinished.open("wb") as handle:
            age = _age("-r", recipient, stdin=subprocess.PIPE, stdout=handle)
            try:
                with tarfile.open(fileobj=age.stdin, mode="w|gz", compresslevel=1) as tar:
                    tar.add(copy, arcname=f"base/{copy.name}")
                    tar.add(place.log, arcname="wal", recursive=False)
                    for file in log_since(place, copy):
                        tar.add(file, arcname=f"wal/{file.name}")
                age.stdin.close()
            except BrokenPipeError:
                pass  # age stopped; its own words say why
            _finish(age)
        os.replace(unfinished, out)
    finally:
        unfinished.unlink(missing_ok=True)
    return Sealed(out, out.stat().st_size, backup._sha256(out))


def unseal(sealed: Path, identity: Path | str, target: Path, *, programs: Path) -> backup.Place:
    """Open a sealed file into an empty folder that `backup.restore` can use. `identity` "-" reads the key from the input."""
    if target.exists() and any(target.iterdir()):
        raise backup.BackupError(f"{target} is not empty")
    target.mkdir(parents=True, exist_ok=True)
    target.chmod(0o700)
    age = _age("-d", "-i", str(identity), str(sealed), stdout=subprocess.PIPE)
    broken = None
    try:
        with tarfile.open(fileobj=age.stdout, mode="r|gz") as tar:
            tar.extractall(target, filter="data")
        while age.stdout.read(1 << 20):  # the last part of the seal is only checked when all of it has been read
            pass
    except (tarfile.TarError, OSError, EOFError) as problem:
        broken = problem
        age.stdout.close()
    _finish(age)
    if broken:
        raise backup.BackupError(f"{sealed.name} cannot be read: {broken}")
    return backup.Place(programs, target / "base", target / "wal")


def keep_newest(folder: Path, keep: int) -> None:
    for old in sorted(folder.glob(f"*{ENDING}"), reverse=True)[keep:]:
        old.unlink()
