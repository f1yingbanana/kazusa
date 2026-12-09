#!/usr/bin/env python3
"""Turn-replay sets for presence, drawn from the v6 run.

- dm_present: runs where the character texted a direct chat whose peer the
  turn's With you listed as here and awake (the fault).
- dm_away: runs where they texted a direct chat whose peer was not listed
  (ordinary texting, which must keep working).
- speak_absent: runs where `speak` was refused because someone named was not
  there (what they do next).
- named: the two recorded presence errors from the report (Hiyori, Hina), with
  who had just left them, for the `Just left` line.

Only runs the recorder kept (the first model call of each run) are used.
Usage: make_sets.py [--world W] [--per N] [--seed S]
"""
import argparse, glob, gzip, json, os, random, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from presence_metrics import runs_of, direct_peer  # noqa: E402

V6 = "/Users/f1yingbanana/Documents/GitHub/kazusa/apps/kazusa/old-worlds/world-v6-2026-12-06"
NAMED = [
    {"runId": "0956266ecc207d6bdc5b42639124773d5aebef30943e7177351a04009ed6c0a5",
     "agentId": "hiyori-tsuchinaga", "tags": {"kind": "named", "left": [["sensei", "Sensei", 2, None]]}},
    {"runId": "82f53d721fff8f0892962a7d1979b7a0085387bb61ff18af4b0e017d7eedfdf5",
     "agentId": "hina-sorasaki", "tags": {"kind": "named", "left": [["hasumi-hanekawa", "Hasumi Hanekawa", 1, None]]}},
]


def recorded(world):
    ids = set()
    for f in glob.glob(os.path.join(world, ".state/recorder/prompts/*.jsonl.gz")):
        with gzip.open(f, "rt") as fh:
            for line in fh:
                i = line.find('"runId"')
                if i >= 0:
                    ids.add(line[i:i + 90].split('"')[3])
    return ids


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--world", default=V6)
    ap.add_argument("--per", type=int, default=40)
    ap.add_argument("--seed", type=int, default=6)
    a = ap.parse_args()
    kept = recorded(a.world)
    cast = json.load(open("/Users/f1yingbanana/Documents/GitHub/kazusa/exports/quality/v6-cast.json"))
    kinds = {"dm_present": [], "dm_away": [], "speak_absent": []}
    for run in runs_of(a.world, set(cast), 0, 0):
        if run["run"] not in kept or run["here"] is None:
            continue
        awake = {w for w, note in run["here"].items() if "sleeping" not in note}
        row = {"runId": run["run"], "agentId": run["agent"]}
        peers = [direct_peer((c["args"] or {}).get("sessionKey")) for c in run["order"] if c["name"] == "send_message"]
        peers = [p for p in peers if p]
        if any(p in awake for p in peers):
            kinds["dm_present"].append({**row, "tags": {"kind": "dm_present", "peers": sorted(set(peers) & awake)}})
        elif peers and not any(p in run["here"] for p in peers):
            kinds["dm_away"].append({**row, "tags": {"kind": "dm_away"}})
        if any(c["name"] == "speak" and "isn't here" in (c["result"] or "") for c in run["order"]):
            kinds["speak_absent"].append({**row, "tags": {"kind": "speak_absent"}})
    rng = random.Random(a.seed)
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sets")
    for kind, rows in kinds.items():
        # One run per character first, so no one character fills a set.
        rng.shuffle(rows)
        seen, picked = set(), []
        for r in rows:
            if r["agentId"] not in seen:
                picked.append(r); seen.add(r["agentId"])
        picked += [r for r in rows if r not in picked]
        picked = picked[: a.per]
        with open(os.path.join(out, f"{kind}.jsonl"), "w") as fh:
            for r in picked:
                fh.write(json.dumps(r) + "\n")
        print(kind, len(rows), "->", len(picked), "from", len({r["agentId"] for r in picked}), "characters")
    with open(os.path.join(out, "named.jsonl"), "w") as fh:
        for r in NAMED:
            fh.write(json.dumps(r) + "\n")


if __name__ == "__main__":
    main()
