#!/usr/bin/env python3
"""
How brain turns end, per run, over the same sim window, from OpenClaw's run
trajectories (`trajectory_runtime_events`, one `model.completed` per run, with
the run's closing `assistantTexts`): a note to self, a note that is speech or
a gesture (it reached no one), NO_REPLY, or no closing text.

Usage: endings.py --runs a,b --sim-to ISO [--sim-from ISO] [--samples N]
(`--sim-from` defaults to each run's opening; runs are named in runs.json)
(times with Z: a bare time is local)
"""
import argparse, json, os, re, sqlite3, random
from collections import Counter
from runs import parse_ms, run as named, ro

SPEECH = re.compile(r"\*|[\"“].+[\"”]|\[face=")
KEYS = ["note", "speech as note", "NO_REPLY", "no text"]


def classify(texts):
    t = "\n".join(x if isinstance(x, str) else json.dumps(x) for x in texts if x).strip()
    if not t:
        return "no text"
    rest = re.sub(r"\bNO_REPLY\b", "", t).strip()
    # `"NO_REPLY"` in quotes: Kazusa keeps no note either.
    if not re.search(r"\w", rest) or (rest != t and re.fullmatch(r"[\w ]{0,12}:?\W*", rest)):
        return "NO_REPLY"
    return "speech as note" if SPEECH.search(rest) else "note"


def run(world, lo_sim, hi_sim):
    c = ro(f"{world}/.state/kazusa/messages.sqlite")
    lo, hi = c.execute("select min(created_at), max(created_at) from messages where timestamp >= ? and timestamp < ?", (lo_sim, hi_sim)).fetchone()
    c.close()
    out = Counter(); notes = []
    if lo is None:
        return out, notes
    for aid in sorted(os.listdir(f"{world}/.state/agents")):
        if aid in ("arona", "sensei"):
            continue
        p = f"{world}/.state/agents/{aid}/agent/openclaw-agent.sqlite"
        if not os.path.exists(p):
            continue
        db = ro(p)
        rows = db.execute("select event_json from trajectory_runtime_events where json_extract(event_json,'$.type')='model.completed' and json_extract(event_json,'$.sessionKey') like '%:brain' and created_at between ? and ?", (lo, hi)).fetchall()
        db.close()
        for (ej,) in rows:
            d = json.loads(ej).get("data") or {}
            texts = d.get("assistantTexts") or []
            k = classify(texts[-1:] if texts else [])
            out[k] += 1
            if k.endswith("note"):
                notes.append((aid, k, str(texts[-1]).strip()))
    return out, notes


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sim-from")
    ap.add_argument("--sim-to", required=True)
    ap.add_argument("--runs", required=True)
    ap.add_argument("--samples", type=int, default=0)
    a = ap.parse_args()
    hi = parse_ms(a.sim_to)
    print(f"turn endings, sim {a.sim_from or 'opening'} – {a.sim_to}")
    print(f"{'run':6}{'turns':>7}" + "".join(f"{k:>18}" for k in KEYS))
    for r in a.runs.split(","):
        R = named(r)
        lo = parse_ms(a.sim_from) if a.sim_from else R.opening
        if lo is None:
            raise SystemExit(f"{r}: give --sim-from, or an opening in runs.json.")
        out, notes = run(R.world, lo, hi)
        n = sum(out.values()) or 1
        print(f"{r:6}{sum(out.values()):>7}" + "".join(f"{f'{out[k]} ({out[k]/n*100:.0f}%)':>18}" for k in KEYS))
        if a.samples and notes:
            random.seed(1)
            for aid, k, t in random.sample(notes, min(a.samples, len(notes))):
                print(f"      {k:>14} | {aid} | {t[:150]}".replace("\n", " "))


if __name__ == "__main__":
    main()
