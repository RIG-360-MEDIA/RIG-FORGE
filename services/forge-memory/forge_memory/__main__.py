"""Command line: upgrade, keys, new-pass-key, door-key, backup, restore, seal, unseal."""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from . import backup, keys, migrate, offsite, secrets_store
from .config import Settings
from .db import all_databases


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="forge_memory")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, help_text in (
        ("upgrade", "make or upgrade a database, then load its keys"),
        ("keys", "load the keys after a start of the server"),
        ("new-pass-key", "change the key that signs passes"),
        ("door-key", "make the key the app signs its requests with; it stays in its file and is never shown"),
    ):
        command = commands.add_parser(name, help=help_text)
        command.add_argument("databases", nargs="*")
        command.add_argument("--all", action="store_true", help="every Forge database on this server")
        command.add_argument("--wait", type=float, default=0, help="seconds to wait for a server that is still starting")
    command = commands.add_parser("backup", help="take a checked base copy and drop the ones that are too old")
    command.add_argument("--label", default="daily")
    command = commands.add_parser("restore", help="bring a base copy back as a second server on another port")
    command.add_argument("copy", type=Path)
    command.add_argument("target", type=Path)
    command.add_argument("port", type=int)
    command = commands.add_parser("seal", help="write a base copy and its log into one locked file that may leave the machine")
    command.add_argument("copy", type=Path)
    command.add_argument("out", type=Path)
    command.add_argument("recipient", help="the public line of an age key")
    command = commands.add_parser("unseal", help="open a locked file into an empty folder; needs no database")
    command.add_argument("sealed", type=Path)
    command.add_argument("identity", help="the key file, or - to read the key from the input")
    command.add_argument("target", type=Path)
    args = parser.parse_args(argv)
    if args.command == "unseal":
        offsite.unseal(args.sealed, args.identity, args.target, programs=Path(os.environ.get("FORGE_PG_BIN", "")))
        print("opened; restore it with FORGE_BACKUP_DIR set to that folder")
        return 0
    if args.command == "seal":
        done = offsite.seal(backup.Place.from_env(), args.copy, args.out, args.recipient)
        print(f"{done.sha256}  {done.bytes}  {done.path}")
        return 0
    settings = Settings.from_env()
    if args.command == "backup":
        place = backup.Place.from_env()
        print(backup.take(settings, place, label=args.label))
        backup.prune(place)
        return 0
    if args.command == "restore":
        backup.restore(settings, backup.Place.from_env(), args.copy, args.target, args.port)
        print("restored; now load its keys, and give it a search index of its own")
        return 0
    if not args.databases and not args.all:
        parser.error("name a database, or say --all")
    if args.command == "keys" and args.all and not args.databases:
        return 1 if keys.load_all(settings, all_databases(settings, wait=args.wait)) else 0
    for database in args.databases or all_databases(settings, wait=args.wait):
        if args.command == "upgrade":
            done = migrate.upgrade(settings, database)
            print(f"{database}: {len(done)} steps done")
            keys.load(settings, database)
        elif args.command == "keys":
            keys.load(settings, database)
        elif args.command == "door-key":
            secrets_store.make(settings.secrets_dir, database, "door.key")
            print(f"{database}: the key is in its secrets folder, file door.key")
        else:
            keys.change_pass_key(settings, database)
    return 0


if __name__ == "__main__":
    sys.exit(main())
