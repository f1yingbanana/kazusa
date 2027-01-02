#!/usr/bin/env python3
"""
One character's day: where they went and what they did (their `start_task`
calls), what they said, what they heard (lines delivered to them by others),
and their speech profile per three-hour block, so profile drift shows against
their own morning rather than the cast.

Profile per block:
- shape: lines, words per line, action share, emoji / "!!" / stutter ("I-I")
  / ellipsis share of lines, capitals per 100 words, narration in speech
  (`*…*` in a spoken or texted line);
- repetition: lines sharing a 5-gram with their own lines of the previous
  two sim hours;
- distinctive terms: weighted log-odds of the block against their other blocks;
- card fidelity: cosine of the block's centroid to their own card's voice
  lines minus the mean to all other cards (margin), and the rank of their card;
- self-diversity: Vendi of 12 of the block's lines.
- heard: lines delivered by others, the share with an emoji, top senders.

Usage: journeys.py --world <dir> --ids a,b,c --out <dir> [--to ISO]
"""
import argparse, glob, json, os, re, sqlite3
from collections import Counter, defaultdict

import numpy as np

from emoji_hours import EMOJI
from lexical_hours import fightin, lines_of, terms
from persona_metrics import card_lines, embed, grams, parse_ms, tokenize, unit, vendi
from runs import ro

START = 0  # the run's opening, from --from
HOUR = 3_600_000
BLOCK = 3 * HOUR
STUTTER = re.compile(r"\b(\w)-\1", re.I)
CAPS = re.compile(r"\b[A-Z]{3,}\b")
NARRATION = re.compile(r"\*[^*]{3,}\*")


def activities(world, cid):
    db = ro(f"{world}/.state/agents/{cid}/agent/openclaw-agent.sqlite")
    out = []
    for (ej,) in db.execute(
            "SELECT event_json FROM trajectory_runtime_events WHERE event_json LIKE '%\"tool.result\"%' "
            "AND (event_json LIKE '%start_task%' OR event_json LIKE '%take_longer%' OR event_json LIKE '%delay_task%') ORDER BY created_at"):
        d = json.loads(ej).get("data") or {}
        if d.get("name") not in ("start_task", "take_longer", "delay_task"):
            continue
        r = d.get("result") or {}
        task = (r.get("details") or {}).get("task") or {}
        text = " ".join(p.get("text", "") for p in r.get("content", []) if isinstance(p, dict))
        if not task.get("startedAt"):
            continue
        place = (re.search(r"(?:\. At|^At|You're at) ([^.]+)\.", text) or re.search(r"Traveling from (.+?) to (.+?) \(", text)
                 or re.search(r"only just leaving (.+?) for (.+?)(?::|, \d+ min away)", text))
        where = (f"{place.group(1)} → {place.group(2)}" if place and place.lastindex == 2
                 else place.group(1) if place else "")
        out.append({"sim": task["startedAt"], "kind": task.get("type"), "tool": d["name"],
                    "what": task.get("description", ""), "where": where,
                    "minutes": task.get("duration")})
    seen, uniq = set(), []
    for a in out:
        k = (a["sim"], a["what"])
        if k not in seen:
            seen.add(k)
            uniq.append(a)
    return uniq


def heard(world, cid, hi):
    db = ro(f"{world}/.state/kazusa/messages.sqlite")
    rows = db.execute(
        "SELECT c.chat_id, m.sender, m.timestamp, m.body FROM received r JOIN messages m ON m.n = r.n "
        "JOIN chats c ON c.n = m.chat WHERE r.participant = ? AND m.sender != ? AND m.timestamp >= ? AND m.timestamp < ? "
        "ORDER BY m.timestamp", (cid, cid, START, hi)).fetchall()
    out = []
    for chat, sender, ts, body in rows:
        p = (json.loads(body).get("params") or {})
        t = p.get("text") if isinstance(p.get("text"), str) else ""
        if t and (p.get("type") or "speech") != "sticker":
            out.append({"chat": chat, "sender": sender, "sim": ts, "text": t})
    return out


def card_matrix(cards_dir):
    cards = {}
    for f in glob.glob(f"{cards_dir}/*.md"):
        cid = os.path.basename(f)[:-3]
        lines = card_lines(cards_dir, cid)
        if lines:
            cards[cid] = lines
    return cards


def profile(cid, said, cards, world):
    by = defaultdict(list)
    for l in said:
        by[(l["sim"] - START) // BLOCK].append(l)
    counts = {b: Counter(t for l in ls for t in terms(tokenize(l["text"]))) for b, ls in by.items()}
    total = Counter()
    for c in counts.values():
        total.update(c)
    ids = sorted(cards)
    card_vecs = None
    out = []
    for b in sorted(by):
        ls = by[b]
        words = sum(len(tokenize(l["text"])) for l in ls) or 1
        speech = [l for l in ls if l["type"] == "speech" and len(tokenize(l["text"])) >= 4]
        row = {
            "block": f"{5 + 3 * b:02d}–{8 + 3 * b:02d}", "lines": len(ls),
            "words_per_line": round(words / len(ls), 1),
            "action_pct": round(sum(l["type"] == "action" for l in ls) / len(ls) * 100),
            "emoji_pct": round(sum(bool(EMOJI.search(l["text"])) for l in ls) / len(ls) * 100),
            "double_bang_pct": round(sum("!!" in l["text"] for l in ls) / len(ls) * 100),
            "stutter_pct": round(sum(bool(STUTTER.search(l["text"])) for l in ls) / len(ls) * 100),
            "ellipsis_pct": round(sum(("..." in l["text"] or "…" in l["text"]) for l in ls) / len(ls) * 100),
            "caps_per100w": round(sum(len(CAPS.findall(l["text"])) for l in ls) / words * 100, 1),
            "narration_in_speech_pct": round(sum(bool(NARRATION.search(l["text"])) for l in ls if l["type"] == "speech")
                                             / max(1, sum(l["type"] == "speech" for l in ls)) * 100),
            "repeat_2h_pct": round(sum(l["win"] for l in ls) / len(ls) * 100),
            "distinctive": [t["term"] for t in fightin(counts[b], total, min_count=3, top=10)] if len(by) > 1 else [],
        }
        if len(speech) >= 8:
            pick = [speech[round(k * (len(speech) - 1) / min(23, len(speech) - 1))] for k in range(min(24, len(speech)))]
            texts = [l["text"] for l in pick]
            if card_vecs is None:
                allcard = [t for c in ids for t in cards[c]]
                vec = embed(allcard + texts, world)
                card_vecs = unit(np.array([np.mean([vec[t] for t in cards[c]], 0) for c in ids]))
            vec = embed(texts, world)
            X = unit(np.array([vec[t] for t in texts]))
            cen = unit(X.mean(0, keepdims=True))[0]
            sims = card_vecs @ cen
            if cid in ids:
                i = ids.index(cid)
                row["card_margin"] = round(float(sims[i] - np.delete(sims, i).mean()), 3)
                row["card_rank"] = int((sims > sims[i]).sum()) + 1
            if len(X) >= 12:
                row["self_vendi12"] = round(vendi(X[np.linspace(0, len(X) - 1, 12).astype(int)]), 2)
        out.append(row)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--world", required=True)
    ap.add_argument("--ids", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--from", dest="opening", required=True, help="the run's opening sim time")
    ap.add_argument("--to", required=True)
    a = ap.parse_args()
    global START
    START = parse_ms(a.opening)
    hi = parse_ms(a.to)
    os.makedirs(a.out, exist_ok=True)
    all_lines = lines_of(f"{a.world}/.state/kazusa/messages.sqlite", START, hi)
    cards = card_matrix(f"{a.world}/shared/wiki/characters")
    for cid in a.ids.split(","):
        said = [l for l in all_lines if l["sender"] == cid]
        hist = []
        for l in said:
            g5 = grams(tokenize(l["text"]), 5)
            l["win"] = any(g5 & g for t, g in hist if l["sim"] - t <= 2 * HOUR)
            hist.append((l["sim"], g5))
        said = [l for l in said if l["sim"] >= START]
        h = heard(a.world, cid, hi)
        hb = defaultdict(list)
        for x in h:
            hb[(x["sim"] - START) // BLOCK].append(x)
        heard_rows = [{
            "block": f"{5 + 3 * b:02d}–{8 + 3 * b:02d}", "lines": len(xs),
            "emoji_pct": round(sum(bool(EMOJI.search(x["text"])) for x in xs) / len(xs) * 100),
            "from": Counter(x["sender"] for x in xs).most_common(5),
        } for b, xs in sorted(hb.items())]
        result = {
            "id": cid,
            "activities": activities(a.world, cid),
            "said": [{"sim": l["sim"], "chat": l["chat"], "type": l["type"], "text": l["text"]} for l in said],
            "heard_by_block": heard_rows,
            "heard": h,
            "profile": profile(cid, said, cards, a.world),
        }
        json.dump(result, open(f"{a.out}/{cid}.json", "w"), indent=1, ensure_ascii=False)
        print(cid, len(result["activities"]), "activities,", len(said), "said,", len(h), "heard")


if __name__ == "__main__":
    main()
