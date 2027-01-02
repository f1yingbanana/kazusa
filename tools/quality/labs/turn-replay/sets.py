#!/usr/bin/env python3
"""Builds a replay set from the recorder's prompts: picks brain runs by kind,
spread over characters and days, and tags each with what v6 did in it (from a
runs.jsonl written by exports/quality/runs/v6/tools/v6_slice.py, if given).

chain: activity-choosing turns (purpose idle), by kind
  arrival   "You've arrived at ..." (a walk-over's check-in)
  checkin   an activity ended or none is scheduled
  bedtime   a check-in between 20:00 and 02:00 world time
bedtime (needs --runs): turns in which v6 started a night's sleep (180+ min), by kind
  walk      the sleep began with a walk over to bed
  door      the second "go to sleep", at the bedroom door after such a walk
  late      went to bed between 00:00 and 06:00
  here      the rest
Usage: sets.py chain|bedtime OUT.jsonl [--n 300] [--world W] [--runs runs.jsonl] [--seed 6]
"""
import argparse, collections, glob, gzip, json, os, random, re, time

V6_WORLD = "/Users/f1yingbanana/Documents/GitHub/kazusa/apps/kazusa/old-worlds/world-v6-2026-12-06"
ACT = {"start_task", "take_longer", "delay_task"}


def kind(r):
    p = r.get("prompt") or ""
    if r.get("purpose") != "idle" or "Time to decide what to do next" not in p:
        return None
    hour = time.gmtime(r["simTime"] / 1000).tm_hour
    if "You've arrived at" in p:
        return "arrival"
    if hour >= 20 or hour < 2:
        return "bedtime"
    return "checkin"


def v6_outcome(run):
    """Did v6 try another activity after a successful one in this run?"""
    ok = False
    for c in run["calls"]:
        if c["name"] not in ACT:
            continue
        t = c.get("text") or ""
        good = not ("moments ago" in t or t.startswith(("Task not", "Validation failed")) or c.get("dsuccess") is False)
        if ok:
            return True
        ok = ok or good
    return False


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def bedtime(a, runs):
    """Runs where v6 started a night's sleep, tagged with what followed it."""
    wanted = {}
    for r in runs.values():
        for i, c in enumerate(r["calls"]):
            args = c.get("args") if isinstance(c.get("args"), dict) else {}
            t = c.get("text") or ""
            if (c["name"] == "start_task" and args.get("type") == "sleeping" and num(args.get("duration")) >= 180
                    and not t.startswith(("Task not", "Validation")) and "moments ago" not in t and c.get("dsuccess") is not False):
                rest = r["calls"][i + 1:]
                wanted[r["run"]] = {
                    "walk": "You walk over" in t, "door": "You've arrived" in (r.get("prompt") or ""),
                    "v6_after_act": any(x["name"] in ACT for x in rest),
                    "v6_after_speech": any(x["name"] in ("speak", "send_message") for x in rest),
                }
                break
    pool = collections.defaultdict(list)
    for f in sorted(glob.glob(os.path.join(a.world, ".state/recorder/prompts/*.jsonl.gz"))):
        with gzip.open(f, "rt") as fh:
            for line in fh:
                head = line[:300]
                rid = json.loads(line)["runId"] if '"runId"' in head else None
                if rid not in wanted:
                    continue
                r = json.loads(line)
                w = wanted[rid]
                hour = time.gmtime(r["simTime"] / 1000).tm_hour
                kind = "walk" if w["walk"] else "door" if w["door"] else "late" if hour < 6 else "here"
                day = int((r["simTime"] - 1795219200000) // 86_400_000) + 1
                pool[kind].append({"runId": rid, "agentId": r["agentId"], "simTime": r["simTime"],
                                   "tags": {"kind": kind, "day": day, **{k: v for k, v in w.items() if k.startswith("v6")}}})
    rng = random.Random(a.seed)
    share = {"walk": 0.3, "door": 0.25, "late": 0.25, "here": 0.2}
    picked = []
    for k, frac in share.items():
        rows = pool[k]
        rng.shuffle(rows)
        picked += rows[: round(a.n * frac)]
    with open(a.out, "w") as f:
        for r in picked:
            f.write(json.dumps(r) + "\n")
    print({k: len(v) for k, v in pool.items()}, "->", collections.Counter(r["tags"]["kind"] for r in picked))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("set", choices=["chain", "bedtime"])
    ap.add_argument("out")
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--world", default=V6_WORLD)
    ap.add_argument("--runs")
    ap.add_argument("--seed", type=int, default=6)
    a = ap.parse_args()
    runs = {}
    if a.runs:
        for l in open(a.runs):
            r = json.loads(l)
            runs[r["run"]] = r
    if a.set == "bedtime":
        return bedtime(a, runs)
    pool = collections.defaultdict(list)
    for f in sorted(glob.glob(os.path.join(a.world, ".state/recorder/prompts/*.jsonl.gz"))):
        with gzip.open(f, "rt") as fh:
            for line in fh:
                r = json.loads(line)
                k = kind(r)
                if k:
                    day = int((r["simTime"] - 1795219200000) // 86_400_000) + 1
                    row = {"runId": r["runId"], "agentId": r["agentId"], "simTime": r["simTime"],
                           "tags": {"kind": k, "day": day}}
                    if r["runId"] in runs:
                        row["tags"]["v6_chained"] = v6_outcome(runs[r["runId"]])
                    pool[k].append(row)
    rng = random.Random(a.seed)
    share = {"checkin": 0.5, "arrival": 0.3, "bedtime": 0.2}
    picked = []
    for k, frac in share.items():
        rows = pool[k]
        rng.shuffle(rows)
        # one per character first, then round-robin, so nobody dominates
        by = collections.defaultdict(list)
        for r in rows:
            by[r["agentId"]].append(r)
        want, out = round(a.n * frac), []
        while len(out) < want and any(by.values()):
            for agent in list(by):
                if by[agent] and len(out) < want:
                    out.append(by[agent].pop())
        picked += out
    with open(a.out, "w") as f:
        for r in picked:
            f.write(json.dumps(r) + "\n")
    print({k: len(v) for k, v in pool.items()}, "->", collections.Counter(r["tags"]["kind"] for r in picked))


if __name__ == "__main__":
    main()
