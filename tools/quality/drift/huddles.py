#!/usr/bin/env python3
"""
How face-to-face talk holds together over a sim window: huddles started, those
with one speaker only, side conversations (`*turns to talk with*`), walk-overs,
`speak` results saying someone didn't hear (`aloud-unheard`) or failing, solo
lines naming someone at the same place, and pairs at one place each talking to
themselves while naming the other (two lone talkers addressing each other).

Usage: huddles.py --world <dir> --from ISO --to ISO
(times with Z)
"""
import argparse, glob, json, re, sqlite3
from collections import Counter, defaultdict
from compression import zstd
from persona_metrics import parse_ms
from runs import ro


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--world", required=True)
    ap.add_argument("--from", dest="lo", required=True)
    ap.add_argument("--to", dest="hi", required=True)
    a = ap.parse_args()
    lo, hi = parse_ms(a.lo), parse_ms(a.hi)
    c = ro(f"{a.world}/.state/kazusa/messages.sqlite")
    rows = c.execute(
        "select ch.chat_id, m.sender, m.timestamp, m.created_at, m.body from messages m join chats ch on ch.n = m.chat "
        "where ch.chat_id like 'huddle:%' and m.timestamp >= ? and m.timestamp < ? order by m.timestamp",
        (lo, hi),
    ).fetchall()
    real = [r[3] for r in rows]
    s = ro(f"{a.world}/.state/state/openclaw.sqlite")
    place = {k: json.loads(v).get("placeId") for k, v in s.execute(
        "select entry_key, value_json from plugin_state_entries where plugin_id='kazusa' and namespace='@retained.chats'")}
    speakers = defaultdict(set)
    acts = Counter()
    for ch, snd, ts, ca, b in rows:
        p = json.loads(b).get("params") or {}
        t = p.get("text") or ""
        if p.get("type") == "action" and t.startswith("turns to talk with"):
            acts["side conversations"] += 1
        elif p.get("type") == "action" and t.startswith("moves to another conversation"):
            acts["walk-overs"] += 1
        else:
            speakers[ch].add(snd)
    solo = {ch for ch, who in speakers.items() if len(who) == 1}
    first = lambda i: i.split("-")[0]
    lines_at = defaultdict(list)
    for ch, snd, ts, ca, b in rows:
        lines_at[place.get(ch)].append((ts, snd, ch))
    naming, pairs = 0, set()
    examples = []
    solo_lines = 0
    for ch, snd, ts, ca, b in rows:
        if ch not in solo:
            continue
        p = json.loads(b).get("params") or {}
        if p.get("type") not in (None, "speech"):
            continue
        solo_lines += 1
        t = p.get("text") or ""
        near = {(o, och) for (t2, o, och) in lines_at[place.get(ch)] if o != snd and abs(t2 - ts) < 600_000}
        named = [(o, och) for (o, och) in near if re.search(r"\b" + re.escape(first(o)) + r"\b", t, re.I)]
        if named:
            naming += 1
            for o, och in named:
                if och in solo and och != ch:
                    pairs.add(tuple(sorted((snd, o))))
            if len(examples) < 4:
                examples.append(f"{snd} → {', '.join(o for o, _ in named)}: {t[:90]}")
    tools = Counter()
    if real:
        rlo, rhi = min(real), max(real)
        for f in glob.glob(f"{a.world}/.state/agents/*/agent/openclaw-agent.sqlite"):
            db = ro(f)
            for ej, ez in db.execute(
                "select event_json, event_zstd from transcript_events where created_at between ? and ?", (rlo, rhi)):
                e = json.loads(ej if ej else zstd.decompress(ez).decode())
                m = e.get("message") or {}
                if m.get("role") != "toolResult":
                    continue
                t = json.dumps(m.get("content"))
                if "didn't hear you" in t:
                    tools["didn't hear (walked to the first named)"] += 1
                if "different conversations" in t:
                    tools["refused: different conversations"] += 1
                if "no longer a member" in t:
                    tools["failed: not a member"] += 1
                if "on your way" in t.lower() and "hear" in t:
                    tools["refused: on the way"] += 1
                if "isn't here" in t or "You don't see" in t:
                    tools["refused: isn't here"] += 1
    print(f"sim {a.lo} – {a.hi}: {len(rows)} lines in {len(speakers)} huddles; one speaker only: {len(solo)}")
    print("moves:", dict(acts) or "none")
    print("speak results:", dict(tools) or "none")
    print(f"solo lines {solo_lines}; naming someone at the place: {naming}; pairs of lone talkers naming each other: {sorted(pairs) or 'none'}")
    for e in examples:
        print("  ", e)


if __name__ == "__main__":
    main()
