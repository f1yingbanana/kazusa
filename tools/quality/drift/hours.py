#!/usr/bin/env python3
"""Per-sim-hour metrics for a run, cached: `persona_metrics.py` (the chat) and
`tx_metrics.py` (brain turns) for each sim hour from the run's opening.

Usage: hours.py <run> [--to ISO]

Writes `exports/quality/runs/<run>/hours/<YYYY-MM-DDTHH>.{persona,tx}.json`.
A finished hour is computed once. The hour still running in a live run is
recomputed every time as `<hour>.partial.*`; a stopped run has none. The hours
are stamped with the metric scripts and the cast they were computed with: when
either changes they are computed again, or, with the world gone, kept and
flagged. A run whose world is gone keeps its hours for comparison.
"""
import argparse, glob, hashlib, os, subprocess, sys
from datetime import datetime, timezone

from runs import parse_ms, ro, run as named

HERE = os.path.dirname(os.path.abspath(__file__))
HOUR = 3_600_000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--to", help="last sim time to measure (default: the last line)")
    a = ap.parse_args()
    R = named(a.run)
    if R.opening is None:
        raise SystemExit(f"{R.name} has no `opening` in runs.json.")
    out = os.path.join(R.out, "hours")
    os.makedirs(out, exist_ok=True)
    stamp = hashlib.sha1()
    for f in ("persona_metrics.py", "tx_metrics.py", *([R.cast] if R.cast else [])):
        stamp.update(open(os.path.join(HERE, f) if not os.path.isabs(f) else f, "rb").read())
    stamp = stamp.hexdigest()[:12]
    stamped = os.path.join(out, ".stamp")
    was = open(stamped).read().strip() if os.path.exists(stamped) else None
    if not os.path.exists(R.db):
        if glob.glob(os.path.join(out, "*.persona.json")):
            note = "" if was in (None, stamp) else " (computed with older metrics)"
            print(f"{R.name}: its world is gone; keeping its hours{note}")
            return
        raise SystemExit(f"{R.name}: no database at {R.db}, and no hours kept.")
    if was not in (None, stamp):
        for f in glob.glob(os.path.join(out, "*.json")):
            os.remove(f)
    open(stamped, "w").write(stamp)
    db = ro(R.db)
    last = db.execute(
        "SELECT max(timestamp) FROM messages WHERE sender NOT LIKE 'guest:%'"
    ).fetchone()[0]
    db.close()
    if last is None:
        raise SystemExit(f"{R.name} has no lines yet.")
    end = parse_ms(a.to) if a.to else last
    only = ["--only", R.cast] if R.cast else []
    cards = os.path.join(R.world, "shared", "wiki", "characters")
    for h in range(R.opening, end + 1, HOUR):
        name = datetime.fromtimestamp(h / 1000, timezone.utc).strftime("%Y-%m-%dT%H")
        to = h + HOUR
        tag = name if to <= last or not R.live else f"{name}.partial"
        persona, tx = (os.path.join(out, f"{tag}.{kind}.json") for kind in ("persona", "tx"))
        if not tag.endswith(".partial") and os.path.exists(persona) and os.path.exists(tx):
            continue
        for stale in glob.glob(os.path.join(out, f"{name}.partial.*")):
            os.remove(stale)
        common = ["--db", R.db, "--sim-from", str(h), "--sim-to", str(to), *only]
        subprocess.run([sys.executable, os.path.join(HERE, "persona_metrics.py"), *common,
                        "--cards", cards, "--embed-env", R.world, "--out", persona], check=True)
        subprocess.run([sys.executable, os.path.join(HERE, "tx_metrics.py"), *common,
                        "--world", R.world, "--out", tx], check=True)
        print(R.name, tag)


if __name__ == "__main__":
    main()
