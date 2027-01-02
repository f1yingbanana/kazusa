#!/usr/bin/env python3
"""Chain scorer: what replayed turns do after choosing an activity.

Per sample: did it choose (a successful start_task/delay_task); did it try
another activity call after that; how many refusals of a second choice; did it
speak aloud after setting off walking (refused as on the way); model calls; how
the run ended; closing text length. Reported per output file and per kind.
Usage: score_chain.py OUT.jsonl [OUT2.jsonl ...]
"""
import collections, json, sys

ACT = {"start_task", "take_longer", "delay_task"}


def ok(call):
    t = call["result"] or ""
    return call["name"] in ACT and not (
        t.startswith(("Validation failed", "Task not", "Activity unchanged", "You just chose to do", "How many more minutes")) or "did not run" in t
        or "moments ago" in t or "already chosen" in t.lower())


def score(r):
    calls = r["calls"]
    first = next((i for i, c in enumerate(calls) if ok(c)), None)
    after = [c for c in calls[first + 1:] if c["name"] in ACT] if first is not None else []
    walked = next((i for i, c in enumerate(calls) if ok(c) and any(w in (c["result"] or "") for w in ("walk over", "Once you get there"))), None)
    on_way = sum(1 for c in calls if c["name"] == "speak" and any(w in (c["result"] or "").lower() for w in ("on your way", "you've set off", "you don't see")))
    spoke_after = sum(1 for c in calls[(first or 0) + 1:] if c["name"] in ("speak", "send_message")) if first is not None else 0
    return {
        "chose": first is not None,
        "again": bool(after),
        "second_ok": sum(1 for c in after if ok(c)),
        "refused": sum(1 for c in after if not ok(c)),
        "on_way": on_way,
        "walked": walked is not None,
        "spoke_after": spoke_after,
        "steps": r["steps"],
        "capped": r["ended"] == "steps",
        "tokens": r["usage"]["prompt"],
    }


def report(name, rows):
    by = collections.defaultdict(list)
    for r in rows:
        s = score(r)
        by["all"].append(s)
        by[r["tags"]["kind"]].append(s)
    print(f"== {name}")
    print(f"{'kind':9} {'n':>4} {'chose':>6} {'again':>6} {'2nd ok':>7} {'ref/100':>8} {'onway/100':>9} {'spoke>':>7} {'steps':>6} {'capped':>7}")
    for k in ["all", "checkin", "arrival", "bedtime"]:
        ss = by.get(k)
        if not ss:
            continue
        n = len(ss)
        chose = [s for s in ss if s["chose"]]
        nc = max(1, len(chose))
        print(f"{k:9} {n:4d} {len(chose) / n:6.0%} {sum(s['again'] for s in chose) / nc:6.1%} "
              f"{sum(s['second_ok'] > 0 for s in chose) / nc:7.1%} {100 * sum(s['refused'] for s in ss) / n:8.1f} "
              f"{100 * sum(s['on_way'] for s in ss) / n:9.1f} {sum(s['spoke_after'] for s in chose) / nc:7.2f} "
              f"{sum(s['steps'] for s in ss) / n:6.2f} {sum(s['capped'] for s in ss) / n:7.1%}")


for path in sys.argv[1:]:
    report(path, [json.loads(l) for l in open(path)])
