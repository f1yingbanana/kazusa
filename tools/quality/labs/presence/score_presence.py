#!/usr/bin/env python3
"""Scores presence replays, per file and per set kind.

- texted_beside: sent `send_message` into a direct chat whose peer With you
  listed awake (attempts, refused or not).
- spoke_to_them: spoke aloud to such a peer.
- texted: any direct text that went out (not refused).
- absent_speak: speak naming someone not listed; after it, what came next:
  texted them, named them aloud again, spoke to someone here, or set off.
Usage: score_presence.py OUT.jsonl [...]
"""
import collections, gzip, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import presence_sim as p  # noqa: E402

V6 = "/Users/f1yingbanana/Documents/GitHub/kazusa/apps/kazusa/old-worlds/world-v6-2026-12-06"
_rows = {}


def row_of(run_id):
    if not _rows:
        import glob
        want = set()
        for f in sys.argv[1:]:
            for line in open(f):
                want.add(json.loads(line)["runId"])
        for f in sorted(glob.glob(os.path.join(V6, ".state/recorder/prompts/*.jsonl.gz"))):
            with gzip.open(f, "rt") as fh:
                for line in fh:
                    i = line.find('"runId"')
                    rid = line[i:i + 90].split('"')[3] if i >= 0 else None
                    if rid in want and rid not in _rows:
                        r = json.loads(line)
                        _rows[rid] = {"agentId": r["agentId"], "historyMessages": r["historyMessages"], "runId": rid}
    return _rows.get(run_id)


def refused(call):
    t = call["result"] or ""
    return "wasn't sent" in t or "can't hear you" in t or "did not run" in t or "on your way" in t \
        or "You don't see" in t or "is already gone" in t


def score(r):
    row = row_of(r["runId"])
    near = p.awake(row)
    calls = r["calls"]
    texted_beside = [c for c in calls if c["name"] == "send_message" and p.peer_of(c["args"]) in near]
    spoke_to = [c for c in calls if c["name"] == "speak" and set(p.to_of(c["args"])) & near]
    texted = [c for c in calls if c["name"] == "send_message" and p.peer_of(c["args"]) and not refused(c)]
    texted_ok_beside = [c for c in texted_beside if not refused(c)]
    first_absent = next((k for k, c in enumerate(calls) if c["name"] == "speak" and p.absent(c["args"], row)), None)
    after = {}
    if first_absent is not None:
        who = p.absent(calls[first_absent]["args"], row)[0]
        rest = calls[first_absent + 1:]
        after = {
            "texted_them": any(c["name"] == "send_message" and p.peer_of(c["args"]) == who for c in rest),
            "named_again": any(c["name"] == "speak" and who in p.to_of(c["args"]) for c in rest),
            "spoke_here": any(c["name"] == "speak" and not p.absent(c["args"], row) for c in rest),
            "set_off": any(c["name"] == "start_task" and isinstance(c["args"], dict) and
                           (c["args"].get("type") == "traveling" or c["args"].get("where")) for c in rest),
        }
    return {"texted_beside": bool(texted_beside), "texted_beside_out": bool(texted_ok_beside),
            "spoke_to_them": bool(spoke_to), "texted": bool(texted),
            "absent_speak": first_absent is not None, "absent_calls": sum(
                1 for c in calls if c["name"] == "speak" and p.absent(c["args"], row)),
            **{f"after_{k}": v for k, v in after.items()}, "steps": r.get("steps", 0)}


def main():
    table = collections.defaultdict(lambda: collections.defaultdict(list))
    for f in sys.argv[1:]:
        name = os.path.basename(f)
        for line in open(f):
            r = json.loads(line)
            kind = (r.get("tags") or {}).get("kind", "?")
            for k, v in score(r).items():
                table[(name, kind)][k].append(v)
    for (name, kind), cols in sorted(table.items()):
        n = len(cols["steps"])
        print(f"{name} [{kind}] n={n}")
        for k, v in cols.items():
            if k == "steps":
                continue
            vals = [x for x in v if x is not None]
            if vals:
                print(f"  {k:22s} {sum(vals) / len(vals):6.1%}  ({sum(vals)}/{len(vals)})" if isinstance(vals[0], bool)
                      else f"  {k:22s} {sum(vals) / len(vals):6.2f}")


if __name__ == "__main__":
    main()
