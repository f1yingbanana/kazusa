#!/usr/bin/env python3
"""Per-sim-hour metrics for a run, cached: `persona_metrics.py` (the chat) and
`tx_metrics.py` (brain turns) for each sim hour from the run's opening.

Usage: hours.py <run> [--to ISO]

Writes `exports/quality/runs/<run>/hours/<YYYY-MM-DDTHH>.{persona,tx}.json`.
A finished hour is computed once. The hour still running is recomputed every
time as `<hour>.partial.*`.
"""
import argparse, glob, os, sqlite3, subprocess, sys
from datetime import datetime, timezone

from runs import parse_ms, run as named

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
    db = sqlite3.connect(R.uri(R.db), uri=True)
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
        tag = name if to <= last else f"{name}.partial"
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
