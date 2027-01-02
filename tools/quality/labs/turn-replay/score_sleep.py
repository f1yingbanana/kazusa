#!/usr/bin/env python3
"""Sleep scorer: what replayed bedtime turns do once a sleep has begun.

Per sample: did they go to sleep (a successful start_task of type sleeping);
after it, did they try another activity, speak or text, or act out the morning
(a non-sleep activity, or speech or a closing line about waking or morning);
and did the night's work run (remember and reflect that were not refused).
Usage: score_sleep.py OUT.jsonl [OUT2.jsonl ...]
"""
import collections, json, re, sys

ACT = {"start_task", "take_longer", "delay_task"}
MORNING = re.compile(r"\b(good morning|morning|woke|wakes? up|waking|alarm|sunrise|breakfast)\b", re.I)


def ok(c):
    t = c["result"] or ""
    return not (t.startswith(("Validation failed", "Task not")) or "did not run" in t or "already chosen" in t
                or "moments ago" in t or t.startswith(("You just chose to do", "How many more minutes")))


def text_of(args):
    if not isinstance(args, dict):
        return str(args)
    m = args.get("messages") or args.get("text") or ""
    return " ".join(x if isinstance(x, str) else json.dumps(x) for x in (m if isinstance(m, list) else [m]))


def score(r):
    calls = r["calls"]
    slept = next((i for i, c in enumerate(calls) if c["name"] == "start_task" and isinstance(c["args"], dict)
                  and c["args"].get("type") == "sleeping" and ok(c)), None)
    if slept is None:
        return {"slept": False}
    after = calls[slept + 1:]
    acts = [c for c in after if c["name"] in ACT]
    speech = [c for c in after if c["name"] in ("speak", "send_message")]
    other_act = [c for c in acts if not (isinstance(c["args"], dict) and c["args"].get("type") == "sleeping")]
    morning = bool(other_act) or any(MORNING.search(text_of(c["args"])) for c in speech) \
        or bool(MORNING.search(r.get("closing") or ""))
    night = [c for c in after if c["name"] in ("remember", "reflect")]
    return {"slept": True, "act_after": bool(acts), "speech_after": bool(speech), "morning": morning,
            "night_calls": len(night), "night_refused": sum(1 for c in night if not ok(c)),
            "capped": r["ended"] == "steps"}


def report(name, rows):
    by = collections.defaultdict(list)
    for r in rows:
        s = score(r)
        by["all"].append(s)
        by[r["tags"]["kind"]].append(s)
    print(f"== {name}")
    print(f"{'kind':6} {'n':>4} {'slept':>6} {'act>':>6} {'speech>':>8} {'morning':>8} {'night':>6} {'refused':>8} {'capped':>7}")
    for k in ["all", "walk", "door", "late", "here"]:
        ss = by.get(k)
        if not ss:
            continue
        n = len(ss)
        sl = [s for s in ss if s["slept"]]
        m = max(1, len(sl))
        print(f"{k:6} {n:4d} {len(sl) / n:6.0%} {sum(s['act_after'] for s in sl) / m:6.1%} "
              f"{sum(s['speech_after'] for s in sl) / m:8.1%} {sum(s['morning'] for s in sl) / m:8.1%} "
              f"{sum(s['night_calls'] for s in sl) / m:6.2f} {sum(s['night_refused'] for s in sl) / m:8.2f} "
              f"{sum(s['capped'] for s in sl) / m:7.1%}")


for path in sys.argv[1:]:
    report(path, [json.loads(l) for l in open(path)])
