#!/usr/bin/env python3
"""
Emoji by sim hour and by character: share of lines with any, emojis per line,
characters using one in a quarter or more of their lines, and who picked the
habit up (their first active hours against their last).

Usage: emoji_hours.py --db messages.sqlite --from ISO --out f.json [--to ISO]
"""
import argparse, json, re
from collections import Counter, defaultdict

from lexical_hours import lines_of
from persona_metrics import parse_ms

# Pictographs and the decorative symbols the cast uses as emoji.
EMOJI = re.compile(
    "[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F000-\U0001F2FF⭐⭕←-⇿⌀-⏿■-◿✀-➿㊗㊙〽™©®★☆♪♫♡♥]")
HOUR = 3_600_000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--from", dest="opening", required=True, help="the run's opening sim time")
    ap.add_argument("--to", default=None)
    a = ap.parse_args()
    global START
    START = parse_ms(a.opening)
    lines = [l for l in lines_of(a.db, START, parse_ms(a.to) if a.to else 10**15) if l["sim"] >= START]
    hours = defaultdict(list)
    for l in lines:
        l["emoji"] = EMOJI.findall(l["text"])
        hours[(l["sim"] - START) // HOUR].append(l)
    rows = []
    for h in sorted(hours):
        hl = hours[h]
        by = defaultdict(list)
        for l in hl:
            by[l["sender"]].append(l)
        users = [s for s, ls in by.items() if len(ls) >= 4 and sum(bool(l["emoji"]) for l in ls) / len(ls) >= 0.25]
        rows.append({
            "hour": 5 + h, "lines": len(hl),
            "with_emoji_pct": round(sum(bool(l["emoji"]) for l in hl) / len(hl) * 100, 1),
            "per_line": round(sum(len(l["emoji"]) for l in hl) / len(hl), 2),
            "speakers": sum(1 for ls in by.values() if len(ls) >= 4),
            "emoji_speakers": len(users),
            "top": Counter(e for l in hl for e in l["emoji"]).most_common(8),
        })
    # Per character: first 3 active hours against last 3.
    per = defaultdict(lambda: defaultdict(list))
    for l in lines:
        per[l["sender"]][(l["sim"] - START) // HOUR].append(l)
    chars = []
    for s, hs in per.items():
        keys = sorted(k for k, v in hs.items() if len(v) >= 3)
        if len(keys) < 6:
            continue
        rate = lambda ks: (lambda ls: sum(bool(l["emoji"]) for l in ls) / len(ls))([l for k in ks for l in hs[k]])
        chars.append({"id": s, "first": round(rate(keys[:3]) * 100), "last": round(rate(keys[-3:]) * 100),
                      "lines": sum(len(v) for v in hs.values())})
    chars.sort(key=lambda c: c["last"] - c["first"], reverse=True)
    json.dump({"hours": rows, "characters": chars}, open(a.out, "w"), indent=1, ensure_ascii=False)


if __name__ == "__main__":
    main()
