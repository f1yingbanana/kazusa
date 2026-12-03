#!/usr/bin/env python3
"""One drift check of a run, as a live watch runs it every 30 real minutes.

Usage: watch.py <run> [--against base,base] [--hours 12] [--duty-chat group:…]

Writes into `exports/quality/runs/<run>/reports/`:
  <stamp>-window.md|json   chat-drift on the lines written since the last check
  <stamp>-all.md|json      chat-drift on everything the world has said
  <stamp>-run.json         run_metrics: prompt sizes, end-of-turn notes, duty
  <stamp>-compare.md       the baselines → this run, per sim hour (hours.py)
and prints their paths. Prompt sizes come from the Gateway log's
`Context <id>:` lines (`/tmp/openclaw/openclaw-*.log`, which rotates: they are
kept in the run's `ctx.tsv` as they are seen).
"""
import argparse, glob, json, os, shutil, subprocess, sys, tempfile, time
from datetime import datetime, timezone

from runs import ro, run as named

HERE = os.path.dirname(os.path.abspath(__file__))
LOGS = "/tmp/openclaw/openclaw-*.log"


def drift(R, out, since=None):
    with tempfile.TemporaryDirectory() as tmp:
        args = ["node", os.path.join(HERE, "chat-drift.mjs"), "--world", R.world, "--out", tmp,
                "--samples", "4" if since else "3"]
        if since:
            args += ["--since", str(since)]
        subprocess.run(args, check=True, capture_output=True)
        shutil.copy(os.path.join(tmp, "drift.md"), out + ".md")
        shutil.copy(os.path.join(tmp, "drift.json"), out + ".json")


def context_lines(R):
    """Keeps every `Context <id>:` log line written since the run began."""
    db = ro(R.db)
    began = db.execute("SELECT min(created_at) FROM messages").fetchone()[0] or 0
    db.close()
    since = datetime.fromtimestamp(began / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M")
    cast = set(os.listdir(os.path.join(R.world, ".state", "agents")))
    f = os.path.join(R.out, "ctx.tsv")
    seen = set(open(f).read().splitlines()) if os.path.exists(f) else set()
    for log in glob.glob(LOGS):
        for line in open(log, errors="replace"):
            if '"1":"Context ' not in line:
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            at = e["_meta"]["date"]
            # Every Gateway on this machine logs here: only this world's cast.
            who = e["1"].split(" ", 2)[1].rstrip(":") if " " in e["1"] else ""
            if at >= since and who in cast:
                seen.add(f"{at}\t{e['1']}")
    with open(f, "w") as out:
        out.write("\n".join(sorted(seen)) + ("\n" if seen else ""))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("run")
    ap.add_argument("--against", default="", help="baseline runs, comma-separated")
    ap.add_argument("--hours", default="12", help="sim hours in the comparison")
    ap.add_argument("--duty-chat")
    a = ap.parse_args()
    R = named(a.run)
    reports = os.path.join(R.out, "reports")
    os.makedirs(reports, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H-%MZ")
    mark = os.path.join(reports, ".last-check")
    since = open(mark).read().strip() if os.path.exists(mark) else None
    now = int(time.time() * 1000)
    base = os.path.join(reports, stamp)
    if since:
        drift(R, base + "-window", since)
    drift(R, base + "-all")
    context_lines(R)
    py = sys.executable
    run_metrics = [py, os.path.join(HERE, "run_metrics.py"), "--run", R.name, "--out", base + "-run.json"]
    if a.duty_chat:
        run_metrics += ["--duty-chat", a.duty_chat]
    subprocess.run(run_metrics, check=True)
    against = [r for r in a.against.split(",") if r]
    for name in [*against, R.name]:
        subprocess.run([py, os.path.join(HERE, "hours.py"), name], check=True)
    with open(base + "-compare.md", "w") as out:
        subprocess.run([py, os.path.join(HERE, "compare.py"), ",".join([*against, R.name]), a.hours],
                       check=True, stdout=out)
    open(mark, "w").write(str(now))
    for suffix in (["-window.md"] if since else []) + ["-all.md", "-run.json", "-compare.md"]:
        print(base + suffix)


if __name__ == "__main__":
    main()
