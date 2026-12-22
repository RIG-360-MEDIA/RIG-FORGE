"""Settings come from the environment. Nothing about a server, a firm or a person is written in code."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path

DATABASE_NAME = re.compile(r"^forge_(law|firm_[a-z0-9]{2,24})(_[a-z0-9]{1,16})?$")


class ConfigError(RuntimeError):
    """A needed setting is missing or wrong."""


def _need(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise ConfigError(f"setting {name} is missing")
    return value


@dataclass(frozen=True)
class Settings:
    pg_host: str
    pg_port: int
    admin_user: str
    admin_password_file: Path
    secrets_dir: Path

    @staticmethod
    def from_env() -> "Settings":
        return Settings(
            pg_host=os.environ.get("FORGE_PG_HOST", "127.0.0.1"),
            pg_port=int(_need("FORGE_PG_PORT")),
            admin_user=_need("FORGE_PG_ADMIN"),
            admin_password_file=Path(_need("FORGE_PG_ADMIN_FILE")),
            secrets_dir=Path(_need("FORGE_SECRETS_DIR")),
        )


def check_name(database: str) -> str:
    """Only our own naming pattern is accepted, so a name can never carry SQL."""
    if not DATABASE_NAME.match(database):
        raise ConfigError("database name must look like forge_law or forge_firm_<key>")
    return database


def kind_of(database: str) -> str:
    return "law" if check_name(database).startswith("forge_law") else "firm"
