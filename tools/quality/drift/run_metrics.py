#!/usr/bin/env python3
"""
Whole-run metrics that don't fit the hourly buckets, up to a sim time:

- Duty adherence, for a world with a duty roster (`shared/schale/plan.json`,
  the Kivotos template's SCHALE office) and `--duty-chat <chat id>`: per shift,
  did the rostered student post, how late after the start, did students who
  weren't rostered post, did the rostered one keep posting after the end,
  and how many guest lines got a student reply within 10 sim minutes.
- Prompt size per turn by section, from the Gateway log's "Context <id>:"
  lines (`ctx.tsv` in the run's folder, written by `watch.py`), bucketed by
  real time onto the run's sim hours.
- The end-of-turn notes kept now: how many are narration or quoted speech.

Usage: run_metrics.py --run <name> [--sim-to ISO|ms] [--duty-chat group:…] [--out f.json]
"""
import argparse, json, os, re, sqlite3, statistics
from collections import defaultdict
from datetime import datetime, timezone

from runs import parse_ms, run as named

START = 0  # the run's opening


def day_ms(date, hhmm):
    h, m = map(int, hhmm.split(":"))
    return int(datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp() * 1000) + (h * 60 + m) * 60000


def duty(world, db, sim_to, group):
    plan_file = f"{world}/shared/schale/plan.json"
    if not group or not os.path.exists(plan_file):
        return None
    plan = json.load(open(plan_file))
    defs = {d["key"]: d for d in plan["shiftDefinitions"]}
    c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    rows = c.execute("select m.sender, m.timestamp, m.body from messages m join chats ch on ch.n = m.chat where ch.chat_id = ? and m.timestamp >= ? and m.timestamp < ? order by m.timestamp", (group, START, sim_to)).fetchall()
    c.close()
    lines = []
    for s, ts, b in rows:
        p = (json.loads(b).get("params") or {})
        lines.append((s, ts, p.get("type") or "speech", (p.get("text") or "").strip()))
    shifts = []
    for day in plan["days"]:
        for key, who in day["shifts"].items():
            a, b = day_ms(day["date"], defs[key]["start"]), day_ms(day["date"], defs[key]["end"])
            if b <= START or a >= sim_to:
                continue
            shifts.append((day["date"], key, who, a, b))
    out = []
    for date, key, who, a, b in shifts:
        inside = [l for l in lines if a <= l[1] < b]
        students = [l for l in inside if not l[0].startswith(("guest:", "user:")) and l[0] != "arona" and not (l[2] == "action" and re.match(r"(?:leaves|joins) the chat", l[3]))]
        own = [l for l in students if l[0] == who]
        others = sorted({l[0] for l in students if l[0] != who})
        guests = [l for l in inside if l[0].startswith("guest:")]
        answered = sum(1 for g in guests if any(s[1] > g[1] and s[1] - g[1] <= 600000 for s in students))
        after = [l for l in lines if l[0] == who and b <= l[1] < b + 2 * 3600000 and not re.match(r"(?:leaves|joins) the chat", l[3])]
        out.append({
            "shift": f"{date} {key}", "rostered": who, "ended": b <= sim_to,
            "rostered_lines": len(own),
            "first_post_min": round((own[0][1] - a) / 60000) if own else None,
            "off_roster_students": others,
            "off_roster_lines": len(students) - len(own),
            "guest_lines": len(guests), "guest_answered_10min": answered,
            "rostered_lines_2h_after_end": len(after),
        })
    done = [s for s in out if s["ended"]]
    summary = {
        "shifts": len(out),
        "rostered_showed_pct": round(sum(s["rostered_lines"] > 0 for s in done) / max(len(done), 1) * 100),
        "median_first_post_min": statistics.median([s["first_post_min"] for s in done if s["first_post_min"] is not None] or [0]),
        "off_roster_share_pct": round(sum(s["off_roster_lines"] for s in out) / max(1, sum(s["off_roster_lines"] + s["rostered_lines"] for s in out)) * 100, 1),
        "guest_answered_pct": round(sum(s["guest_answered_10min"] for s in out) / max(1, sum(s["guest_lines"] for s in out)) * 100, 1),
        "overstayed_shifts": sum(s["rostered_lines_2h_after_end"] > 0 for s in done),
    }
    return {"summary": summary, "shifts": out}


SECTIONS = ("system", "memory", "activities", "inbox", "tail", "situation", "mind", "voice", "total")


def ctx(R, db):
    f = os.path.join(R.out, "ctx.tsv")
    if not os.path.exists(f):
        return {}
    # real ms -> sim hour, from the message database's (created_at, timestamp) pairs
    c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    pairs = c.execute("select created_at, timestamp from messages where timestamp >= ? order by created_at", (START,)).fetchall()
    c.close()
    import bisect
    reals = [p[0] for p in pairs]
    by = defaultdict(lambda: defaultdict(list))
    for line in open(f):
        d, msg = line.rstrip("\n").split("\t", 1)
        real = int(datetime.fromisoformat(d.replace("Z", "+00:00")).timestamp() * 1000)
        i = bisect.bisect_left(reals, real)
        if i == 0 or i >= len(reals):
            continue
        sim = pairs[i][1]
        hour = datetime.fromtimestamp(sim / 1000, timezone.utc).strftime("%a-%dT%H")
        for k, v in re.findall(r"(\w+)=(\d+)", msg):
            if k in SECTIONS:
                by[hour][k].append(int(v))
        by[hour]["voice_present"].append(1 if re.search(r"voice=[1-9]", msg) else 0)
    return {h: {k: round(statistics.mean(v)) if k != "voice_present" else round(statistics.mean(v) * 100) for k, v in sec.items()} | {"turns": len(sec["total"])} for h, sec in sorted(by.items())}


def turn_notes(world):
    """The end-of-turn notes kept now (current activities only): how many are
    stage narration (`*gestures*`) or quoted speech rather than a thought."""
    f = f"{world}/.state/state/openclaw.sqlite"
    try:
        c = sqlite3.connect(f"file:{f}?mode=ro", uri=True)
        rows = c.execute("select value_json from plugin_state_entries where plugin_id='kazusa' and namespace='@retained.turn-notes'").fetchall()
        c.close()
    except Exception as e:
        return {"error": str(e)}
    texts = []
    def walk(x):
        if isinstance(x, dict):
            if isinstance(x.get("text"), str):
                texts.append(x["text"])
            for y in x.values():
                walk(y)
        elif isinstance(x, list):
            for y in x:
                walk(y)
    for (v,) in rows:
        walk(json.loads(v))
    n = len(texts) or 1
    return {
        "notes": len(texts),
        "words": round(sum(len(t.split()) for t in texts) / n, 1),
        "narration_pct": round(sum("*" in t for t in texts) / n * 100, 1),
        "quoted_speech_pct": round(sum(bool(re.search(r'["“].{3,}["”]', t)) for t in texts) / n * 100, 1),
        "samples": texts[-8:],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--sim-to")
    ap.add_argument("--duty-chat", help="the chat id of a duty roster's group chat")
    ap.add_argument("--out")
    a = ap.parse_args()
    R = named(a.run)
    global START
    START = R.opening or 0
    world, db = R.world, R.db
    if a.sim_to:
        t = parse_ms(a.sim_to)
    else:
        c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        t = c.execute("select max(timestamp) from messages").fetchone()[0] + 1
        c.close()
    res = {"duty": duty(world, db, t, a.duty_chat), "context_tokens_by_sim_hour": ctx(R, db),
           "turn_notes": turn_notes(world)}
    js = json.dumps(res, indent=1)
    open(a.out, "w").write(js + "\n") if a.out else print(js)


if __name__ == "__main__":
    main()
