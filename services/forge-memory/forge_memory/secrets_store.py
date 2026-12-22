"""Passwords and signing keys live in files that only one user can read. They are never in the database backup."""

from __future__ import annotations

import os
import secrets
import stat
from pathlib import Path


class SecretError(RuntimeError):
    """A secret file is missing or can be read by others."""


def _path(folder: Path, database: str, name: str) -> Path:
    return folder / database / name


def read(folder: Path, database: str, name: str) -> str:
    path = _path(folder, database, name)
    return read_file(path)


def read_file(path: Path) -> str:
    if not path.exists():
        raise SecretError(f"secret file {path.name} is missing")
    if os.name == "posix" and path.stat().st_mode & (stat.S_IRWXG | stat.S_IRWXO):
        raise SecretError(f"secret file {path.name} can be read by other users")
    return path.read_text(encoding="utf8").strip()


def make(folder: Path, database: str, name: str, *, replace: bool = False) -> str:
    """Make a new random secret, or give back the one that is already there."""
    path = _path(folder, database, name)
    if path.exists() and not replace:
        return read_file(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    value = secrets.token_urlsafe(36)
    temp = path.with_suffix(".new")
    handle = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(handle, "w", encoding="utf8") as out:
        out.write(value)
    os.replace(temp, path)
    return value
