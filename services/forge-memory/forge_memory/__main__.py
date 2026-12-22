"""Command line: upgrade, keys, drop-test."""

from __future__ import annotations

import argparse
import sys

from . import keys, migrate
from .config import Settings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="forge_memory")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, help_text in (
        ("upgrade", "make or upgrade a database, then load its keys"),
        ("keys", "load the keys after a start of the server"),
        ("new-pass-key", "change the key that signs passes"),
    ):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("databases", nargs="+")
    args = parser.parse_args(argv)
    settings = Settings.from_env()
    for database in args.databases:
        if args.command == "upgrade":
            done = migrate.upgrade(settings, database)
            print(f"{database}: {len(done)} steps done")
            keys.load(settings, database)
        elif args.command == "keys":
            keys.load(settings, database)
        else:
            keys.change_pass_key(settings, database)
    return 0


if __name__ == "__main__":
    sys.exit(main())
