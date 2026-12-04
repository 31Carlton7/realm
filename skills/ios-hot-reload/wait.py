#!/usr/bin/env python3
"""Waits for the reload of one save and says how it went.

    wait.py EVENTS_FILE SAVED_FILE [TIMEOUT_SECONDS]

Exit 0: the save was reloaded into the running app.
Exit 1: it was not; the compiler's file:line errors, or the reason, are printed. A line saying
        "rebuild" means this change cannot be reloaded: build and launch again.
Exit 2: no outcome for this file within the timeout (default 30 s), or bad arguments.

Only lines that began after SAVED_FILE was last written count, so it can be run straight after the
save and still catch a reload that finished first.
"""
import json
import os
import sys
import time


def main(argv):
    if len(argv) < 3:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    events, saved = argv[1], argv[2]
    timeout = float(argv[3]) if len(argv) > 3 else 30.0
    name = os.path.basename(saved)
    # A little slack: the app's clock and the file's mtime are the same Mac's, but FSEvents can
    # report a save that landed a few milliseconds before the mtime rounds to.
    since = os.path.getmtime(saved) * 1000 - 50
    deadline = time.monotonic() + timeout
    offset = 0
    while time.monotonic() < deadline:
        try:
            with open(events, "rb") as f:
                f.seek(offset)
                chunk = f.read()
        except FileNotFoundError:
            chunk = b""
        complete = chunk[: chunk.rfind(b"\n") + 1]
        offset += len(complete)
        for raw in complete.splitlines():
            try:
                line = json.loads(raw)
            except ValueError:
                continue
            if line.get("file") != name or line.get("at", 0) < since:
                continue
            if line.get("ok"):
                print(f"reloaded {name} in {line.get('ms', '?')} ms")
                return 0
            for error in line.get("errors", []):
                print(error)
            if line.get("reason"):
                print(f"not reloaded: {line['reason']}")
            if line.get("rebuild"):
                print("rebuild: this change needs a build and a fresh launch")
            return 1
        time.sleep(0.05)
    print(f"no reload of {name} within {timeout:g} s: is the app running with the dylib, and is the file "
          f"under INJECTION_DIRECTORIES?", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
