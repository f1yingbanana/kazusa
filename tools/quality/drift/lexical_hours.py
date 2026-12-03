#!/usr/bin/env python3
"""
Hour-by-hour lexical analysis of a run's character lines: what rises, what is
new, the word families, and repetition measured four ways.

- Rising: weighted log-odds with an informative Dirichlet prior (Monroe,
  Colaresi & Quinn 2008, "Fightin' Words"): each hour against the rest of the
  run, z-scored; unigrams and bigrams.
- New: rate in the last four complete hours over the first four (add-one).
- Families per 100 words: slop (persona_metrics), legal and detective.
- Repetition:
  * cumulative: shares a 5-gram with anything the speaker said since the
    start (persona_metrics' self_repeat_pct; grows with history);
  * windowed: shares a 5-gram with the speaker's own lines in the previous
    two sim hours (history held constant);
  * catchphrase: of a speaker's lines this hour, the share holding their
    most used 4-gram this hour (speakers with 8+ lines, averaged);
  * distinct-2: unique bigrams over all bigrams in 10 evenly spread lines per
    speaker (8+ lines), averaged.

Usage: lexical_hours.py --db messages.sqlite --out f.json [--from ISO] [--to ISO]
"""
import argparse, json, math, re, sqlite3
from collections import Counter, defaultdict

from persona_metrics import SLOP, STOP, SYSTEM_ACTION, grams, parse_ms, tokenize

LEGAL = re.compile(r"\b(laws?|legal(?:ly)?|illegal(?:ly)?|decrees?|evidence|witness\w*|audit\w*|ledgers?|binding|contracts?|contractual\w*|verdicts?|court(?!yard)\w*|trials?|judge[sd]?|judgement|judgment|testimon\w*|jurisdiction\w*|clauses?|statutes?|violation\w*|liabilit\w*|penalt\w*|sentenc(?:e|ed|ing)|prosecut\w*|plaintiffs?|defendants?|depositions?|affidavits?|subpoena\w*|notar\w*|regulations?|compliance|infractions?|protocols?|bylaws?|official(?:ly)?|documented|records?|filed)\b", re.I)
DETECTIVE = re.compile(r"\b(investigat\w*|detectives?|suspects?|suspicious\w*|clues?|alibis?|interrogat\w*|culprits?|mystery|mysteries|mysterious\w*|motives?|confess\w*|sleuth\w*|crime scene|perpetrators?|case files?|the case)\b", re.I)
SLOP_RE = re.compile("|".join(f"(?:{v})" for v in SLOP.values()), re.I)
HOUR = 3_600_000
WINDOW = 2 * HOUR


def lines_of(db, lo, hi):
    c = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    rows = c.execute(
        "SELECT c.chat_id, m.sender, m.timestamp, m.body FROM messages m JOIN chats c ON c.n = m.chat "
        "WHERE m.timestamp < ? ORDER BY m.timestamp, m.sequence", (hi,)).fetchall()
    out = []
    for chat, sender, ts, body in rows:
        if sender.startswith(("guest:", "user:")) or sender == "arona":
            continue
        try:
            b = json.loads(body)
        except Exception:
            continue
        p = b.get("params") or {}
        typ = p.get("type") or "speech"
        text = (p.get("text") or "").strip() if isinstance(p.get("text"), str) else ""
        if not text or typ == "sticker" or b.get("byPlayer"):
            continue
        if typ == "action" and SYSTEM_ACTION.match(text):
            continue
        out.append({"chat": chat, "sender": sender, "sim": ts, "type": typ, "text": text})
    return out


def terms(words):
    """Unigrams (not stopwords, 3+ letters) and bigrams with a content word."""
    out = [w for w in words if w not in STOP and len(w) >= 3]
    out += [f"{a} {b}" for a, b in zip(words, words[1:]) if (a not in STOP or b not in STOP)]
    return out


def fightin(counts_h, counts_all, prior_scale=0.01, min_count=8, top=15):
    n_h = sum(counts_h.values())
    n_all = sum(counts_all.values())
    a0 = n_all * prior_scale
    n_r = n_all - n_h
    out = []
    for w, y_h in counts_h.items():
        if y_h < min_count:
            continue
        y_all = counts_all[w]
        a_w = a0 * y_all / n_all
        y_r = y_all - y_h
        d = (math.log((y_h + a_w) / (n_h + a0 - y_h - a_w))
             - math.log((y_r + a_w) / (n_r + a0 - y_r - a_w)))
        var = 1 / (y_h + a_w) + 1 / (y_r + a_w)
        out.append((d / math.sqrt(var), w, y_h))
    return [{"term": w, "z": round(z, 1), "count": n} for z, w, n in sorted(out, reverse=True)[:top]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--from", dest="lo", required=True)
    ap.add_argument("--to", dest="hi", default=None)
    a = ap.parse_args()
    lo = parse_ms(a.lo)
    lines = lines_of(a.db, lo, parse_ms(a.hi) if a.hi else 10**15)
    hi = max(l["sim"] for l in lines) + 1
    hours = list(range(lo, hi, HOUR))

    own_all = defaultdict(set)
    recent = defaultdict(list)  # sender -> [(sim, 5grams)]
    per_hour = defaultdict(list)
    for l in lines:
        w = tokenize(l["text"])
        g5 = grams(w, 5)
        l["words"] = w
        l["g4"] = grams(w, 4)
        l["cum"] = bool(g5 & own_all[l["sender"]])
        hist = [g for t, g in recent[l["sender"]] if l["sim"] - t <= WINDOW]
        l["win"] = any(g5 & g for g in hist)
        own_all[l["sender"]] |= g5
        recent[l["sender"]] = [(t, g) for t, g in recent[l["sender"]] if l["sim"] - t <= WINDOW] + [(l["sim"], g5)]
        if l["sim"] >= lo:
            per_hour[(l["sim"] - lo) // HOUR].append(l)

    counts = {}
    for i, h in enumerate(hours):
        c = Counter()
        for l in per_hour[i]:
            c.update(terms(l["words"]))
        counts[i] = c
    total = Counter()
    for c in counts.values():
        total.update(c)

    rows = []
    for i, h in enumerate(hours):
        hl = per_hour[i]
        if not hl:
            continue
        words = sum(len(l["words"]) for l in hl)
        by = defaultdict(list)
        for l in hl:
            by[l["sender"]].append(l)
        catch, d2 = [], []
        for s, ls in by.items():
            if len(ls) < 8:
                continue
            g4 = Counter(g for l in ls for g in l["g4"])
            if g4:
                top, _ = g4.most_common(1)[0]
                catch.append(sum(top in l["g4"] for l in ls) / len(ls))
            pick = [ls[round(k * (len(ls) - 1) / 9)] for k in range(10)]
            bg = [f"{x} {y}" for l in pick for x, y in zip(l["words"], l["words"][1:])]
            if bg:
                d2.append(len(set(bg)) / len(bg))
        rows.append({
            "hour": i, "sim": h, "lines": len(hl), "words": words,
            "speakers": len(by),
            "slop_per100w": round(sum(len(SLOP_RE.findall(l["text"])) for l in hl) / words * 100, 3),
            "legal_per100w": round(sum(len(LEGAL.findall(l["text"])) for l in hl) / words * 100, 3),
            "detective_per100w": round(sum(len(DETECTIVE.findall(l["text"])) for l in hl) / words * 100, 3),
            "repeat_cumulative_pct": round(sum(l["cum"] for l in hl) / len(hl) * 100, 1),
            "repeat_2h_pct": round(sum(l["win"] for l in hl) / len(hl) * 100, 1),
            "catchphrase_pct": round(sum(catch) / len(catch) * 100, 1) if catch else None,
            "distinct2": round(sum(d2) / len(d2), 3) if d2 else None,
            "rising": fightin(counts[i], total),
        })

    complete = [r for r in rows if r["sim"] + HOUR <= hi]
    first, last = complete[:4], complete[-4:]
    f, l_ = Counter(), Counter()
    for r in first:
        f.update(counts[r["hour"]])
    for r in last:
        l_.update(counts[r["hour"]])
    nf, nl = sum(f.values()), sum(l_.values())
    new = sorted(
        ((math.log(((l_[w] + 1) / nl) / ((f[w] + 1) / nf)), w, f[w], l_[w]) for w in l_ if l_[w] >= 15),
        reverse=True)[:30]
    json.dump({
        "hours": rows,
        "new": [{"term": w, "first4h": a, "last4h": b, "log_ratio": round(r, 2)} for r, w, a, b in new],
        "first_hours": [r["hour"] for r in first], "last_hours": [r["hour"] for r in last],
    }, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    main()
