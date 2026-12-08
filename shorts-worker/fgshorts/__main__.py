"""python -m fgshorts run | catalog <folder> | write <folder> [--count 3] [--notes ...] [--script file]"""
from __future__ import annotations

import argparse
import json
import logging
from pathlib import Path

from .config import Config
from .runner import local, run_forever


def main() -> None:
    parser = argparse.ArgumentParser(prog="fgshorts", description="Forevergreen Studio shorts worker")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("run", help="Wait for jobs from the Studio and do them (what launchd runs).")
    for name in ("catalog", "write"):
        cmd = sub.add_parser(name, help=f"Run a {name} job on one folder, without the Studio.")
        cmd.add_argument("folder", type=Path)
        cmd.add_argument("--script", type=Path, help="Plain text copy of the script.")
        if name == "write":
            cmd.add_argument("--count", type=int, default=3)
            cmd.add_argument("--notes", default="")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    if args.command == "run":
        run_forever(Config.from_env())
        return
    result = local(args.folder.expanduser(), args.command, getattr(args, "count", 3), getattr(args, "notes", ""), args.script)
    print(json.dumps(result, indent=1)[:20000])


if __name__ == "__main__":
    main()
