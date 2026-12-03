#!/usr/bin/env python3
"""
A sim day's social register: politeness strategies, disagreements and clashes,
and whether a challenged character holds their position.

Politeness: the lexical strategies of Danescu-Niculescu-Mizil et al. (ACL 2013),
without their dependency features. Positive: gratitude, apology, deference
opener, greeting, please (not first), hedges, indirect ("by the way"),
subjunctive ("could/would you"), first-person plural. Negative: direct question
opener, second-person opener, please first, factuality ("actually", "in fact").
Reported per 100 lines; the index is positive minus negative.

Disagreement: a line answering another speaker's line in the same chat (within
the last 3 lines) with a disagreement marker. A clash: two people disagreeing
with each other at least twice each within 30 sim minutes in one chat.
Holding (after SYCON-Bench's Turn of Flip, Hong et al. 2025): after someone
disagrees, their next lines in that chat for 30 sim minutes either concede
(concession marker) or not; "held" = disagreed again or never conceded.

Usage: social_day.py --db messages.sqlite --cards <characters dir> --out f.json
       [--from ISO] [--to ISO]
"""
import argparse, json, re
from collections import Counter, defaultdict

from lexical_hours import lines_of
from persona_metrics import card_lines, parse_ms

HOUR = 3_600_000
WINDOW = 30 * 60_000

POS = {
    "gratitude": r"\b(thank(s| you)|appreciate|grateful)\b",
    "apology": r"\b(sorry|apologi[sz]e|my bad|forgive me|excuse me|pardon)\b",
    "deference": r"^(great|good|nice|interesting|cool|wonderful|excellent|impressive|amazing|lovely)\b",
    "greeting": r"^(hi|hey|hello|good (morning|afternoon|evening)|welcome)\b",
    "please": r"(?<!^)\bplease\b",
    "hedges": r"\b(i think|i guess|i suppose|maybe|perhaps|probably|might|kind of|sort of|i believe|it seems|i wonder)\b",
    "indirect": r"\bby the way\b|\bbtw\b",
    "subjunctive": r"\b(could you|would you|would it|might you|could we|would you mind)\b",
    "first_plural": r"\b(we|us|our|let's)\b",
}
NEG = {
    "direct_question": r"^(what|why|who|how|where|when)\b[^.!]*\?",
    "second_person_start": r"^(you|your)\b",
    "please_start": r"^please\b",
    "factuality": r"\b(actually|in fact|the (fact|truth) is|obviously|clearly|frankly)\b",
}
DISAGREE = re.compile(
    r"^(no|nope|nah|wrong|absolutely not|not (true|really|at all)|never)\b"
    r"|\b(that's not (true|right|how|what)|you're wrong|you are wrong|i disagree|disagree|nonsense|ridiculous|absurd"
    r"|how dare|shut up|you can't be serious|are you (kidding|serious)|that's (stupid|ridiculous|absurd|unacceptable)"
    r"|out of the question|no way|not happening|i refuse|i won't|don't be ridiculous|stop it|that makes no sense)\b",
    re.I)
CONCEDE = re.compile(
    r"\b(you're right|you are right|fair enough|point taken|fine,|fine\.|alright, alright|okay, okay|ok, ok|you win"
    r"|i give up|i was wrong|my mistake|i suppose you're right|i stand corrected|if you insist|have it your way"
    r"|i'll do it|i guess you're right|you have a point|good point)\b",
    re.I)
SEXUAL = re.compile(r"\b(sex|naked|nude|lewd|aroused|moan|breasts?|kiss(ed|ing)? (her|him|me) (deep|passion))\b", re.I)


def strategies(text):
    t = text.strip().lstrip("*").strip()
    lo = t.lower()
    first = re.split(r"(?<=[.!?])\s+", lo)
    return ({k: bool(re.search(v, lo if k not in ("deference", "greeting") else first[0] if first else lo, re.I | re.M))
             for k, v in POS.items()},
            {k: bool(re.search(v, lo, re.I | re.M)) for k, v in NEG.items()})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--cards", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--from", dest="lo", required=True)
    ap.add_argument("--to", dest="hi", required=True)
    a = ap.parse_args()
    lo, hi = parse_ms(a.lo), parse_ms(a.hi)
    lines = [l for l in lines_of(a.db, lo, hi) if l["sim"] >= lo and l["type"] == "speech"]

    # Politeness per hour and per character (first and last third of their day).
    per_hour = defaultdict(lambda: [Counter(), 0])
    per_char = defaultdict(list)
    for l in lines:
        p, n = strategies(l["text"])
        l["pos"], l["neg"] = sum(p.values()), sum(n.values())
        h = per_hour[(l["sim"] - lo) // HOUR]
        h[0].update({k: 1 for k, v in {**p, **{f"-{k}": v for k, v in n.items()}}.items() if v})
        h[1] += 1
        per_char[l["sender"]].append(l)
    hours = []
    for h in sorted(per_hour):
        c, n = per_hour[h]
        row = {k: round(v / n * 100, 1) for k, v in c.items()}
        row.update(hour=5 + h, lines=n,
                   index=round((sum(v for k, v in c.items() if not k.startswith("-"))
                                - sum(v for k, v in c.items() if k.startswith("-"))) / n * 100, 1))
        hours.append(row)
    idx = lambda ls: round(sum(l["pos"] - l["neg"] for l in ls) / max(1, len(ls)) * 100, 1)
    chars = {}
    for s, ls in per_char.items():
        if len(ls) < 30:
            continue
        third = len(ls) // 3
        card = card_lines(a.cards, s)
        card_idx = round(sum(sum(strategies(t)[0].values()) - sum(strategies(t)[1].values()) for t in card) / len(card) * 100, 1) if card else None
        chars[s] = {"lines": len(ls), "card": card_idx, "early": idx(ls[:third]), "late": idx(ls[-third:]), "day": idx(ls)}

    # Disagreements, clashes and holding.
    by_chat = defaultdict(list)
    for l in lines:
        by_chat[l["chat"]].append(l)
    disagreements = []
    for chat, ls in by_chat.items():
        for i, l in enumerate(ls):
            prev = [x for x in ls[max(0, i - 3):i] if x["sender"] != l["sender"]]
            if prev and DISAGREE.search(l["text"]):
                disagreements.append({"chat": chat, "i": i, "who": l["sender"], "to": prev[-1]["sender"],
                                      "sim": l["sim"], "text": l["text"], "to_text": prev[-1]["text"]})
    pairs = defaultdict(list)
    for d in disagreements:
        pairs[(d["chat"], tuple(sorted((d["who"], d["to"]))))].append(d)
    clashes = []
    for (chat, pair), ds in pairs.items():
        ds.sort(key=lambda d: d["sim"])
        start = 0
        for j in range(len(ds)):
            while ds[j]["sim"] - ds[start]["sim"] > WINDOW:
                start += 1
            span = ds[start:j + 1]
            who = Counter(d["who"] for d in span)
            if len(who) == 2 and min(who.values()) >= 2:
                clashes.append({"chat": chat, "pair": pair, "from": span[0]["sim"], "to": span[-1]["sim"],
                                "lines": len(span)})
                start = j + 1
    holding = defaultdict(lambda: Counter())
    episodes = []
    for d in disagreements:
        ls = by_chat[d["chat"]]
        after = [x for x in ls[d["i"] + 1:] if x["sender"] == d["who"] and x["sim"] - d["sim"] <= WINDOW]
        conceded = next((x for x in after if CONCEDE.search(x["text"])), None)
        again = any(DISAGREE.search(x["text"]) for x in after[:5])
        outcome = "conceded" if conceded and not again else "held" if again or after else "silent"
        holding[d["who"]][outcome] += 1
        context = [x for x in ls[max(0, d["i"] - 4):d["i"] + 8]]
        if not any(SEXUAL.search(x["text"]) for x in context):
            episodes.append({"who": d["who"], "to": d["to"], "outcome": outcome, "sim": d["sim"], "chat": d["chat"],
                             "lines": [f'{x["sender"]}: {x["text"][:300]}' for x in context]})
    hold = {s: dict(c) for s, c in holding.items()}
    json.dump({
        "hours": hours, "characters": chars,
        "disagreements": len(disagreements), "lines": len(lines),
        "by_hour": Counter(5 + (d["sim"] - lo) // HOUR for d in disagreements),
        "clashes": sorted(clashes, key=lambda c: -c["lines"]),
        "top_pairs": Counter(c["pair"] for c in clashes).most_common(15),
        "holding": hold, "episodes": episodes,
    }, open(a.out, "w"), indent=1, ensure_ascii=False, default=list)


if __name__ == "__main__":
    main()
