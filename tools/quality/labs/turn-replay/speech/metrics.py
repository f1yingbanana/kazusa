#!/usr/bin/env python3
"""Speech metrics per variant from score.mjs output, on the prompts every
variant answered (pass --all to use every row).

  shape failures   speech calls the code refused, by reason
  lost speech      runs with no speech call whose closing text is speech or a
                   speech tool call written out as text
  words per bubble median and p75, by text and aloud (actions left out);
                   bubbles and words per speech call
  markup           delivered lines that start or end with a backtick, hold a
                   JSON list, a tag left mid-line, or a literal backslash-n
  stickers         share of text bubbles, and the same sticker twice in a call

Usage: metrics.py <scored.jsonl> [--all]
"""
import collections, json, re, statistics, sys

JSON = re.compile(r'^\s*\[\s*"|"\s*\]\s*,?\s*\[\s*"')
MARK = re.compile(r"^\s*`|`\s*$|\[(?:face|sticker)=|\\n")
CALL_AS_TEXT = re.compile(r"`(?:speak|send_message)`|^(?:speak|send_message)\b|sessionKey:")


def main():
    rows = [json.loads(l) for l in open(sys.argv[1])]
    variants = sorted({r["variant"] for r in rows})
    if "--all" not in sys.argv:
        seen = collections.defaultdict(set)
        for r in rows:
            seen[(r.get("key", r["runId"]), r["sample"])].add(r["variant"])
        both = {k for k, v in seen.items() if len(v) == len(variants)}
        rows = [r for r in rows if (r.get("key", r["runId"]), r["sample"]) in both]
    for v in variants:
        R = [r for r in rows if r["variant"] == v]
        runs = len({(r.get("key", r["runId"]), r["sample"]) for r in R})
        calls = [r for r in R if r.get("name")]
        ok = [r for r in calls if r["ok"]]
        fails = collections.Counter(r["reason"] for r in calls if not r["ok"])
        silent = [r for r in R if not r.get("name")]
        as_call = sum(1 for r in silent if CALL_AS_TEXT.search((r.get("closing") or "").strip()))
        as_text = sum(1 for r in silent if (r.get("closing") or "").strip() and "NO_REPLY" not in r["closing"]
                      and not CALL_AS_TEXT.search(r["closing"].strip()))
        words, n, marked, stickers, texts, repeats = collections.defaultdict(list), collections.Counter(), collections.Counter(), 0, 0, 0
        per_call = collections.defaultdict(list)
        for r in ok:
            mode = "aloud" if r["name"] == "speak" else "text"
            per_call[mode].append((len(r["bubbles"]), sum(len(b.get("text", "").split()) for b in r["bubbles"] if "sticker" not in b)))
            last = None
            for b in r["bubbles"]:
                if mode == "text":
                    texts += 1
                if "sticker" in b:
                    stickers += 1
                    repeats += last == b["sticker"]
                    last = b["sticker"]
                    continue
                last = None
                n[mode] += 1
                if JSON.search(b["text"]) or MARK.search(b["text"]):
                    marked[mode] += 1
                if b.get("type") != "action":
                    words[mode].append(len(b["text"].split()))
        pct = lambda a, b: round(100 * a / max(1, b), 2)
        print(json.dumps({
            "variant": v, "runs": runs, "speech_calls": len(calls),
            "shape_failed_pct": pct(len(calls) - len(ok), len(calls)), "failed": dict(fails),
            "runs_without_speech_pct": pct(len(silent), runs),
            "lost_as_tool_call_text_pct": pct(as_call, runs), "lost_as_plain_text_pct": pct(as_text, runs),
            "words_median": {m: statistics.median(x) for m, x in words.items()},
            "bubbles_per_call_median": {m: statistics.median(b for b, _ in x) for m, x in per_call.items()},
            "words_per_call_median": {m: statistics.median(w for _, w in x) for m, x in per_call.items()},
            "words_p75": {m: statistics.quantiles(x, n=4)[2] for m, x in words.items() if len(x) > 3},
            "markup_pct": {m: pct(marked[m], n[m]) for m in n},
            "stickers_pct_of_text_bubbles": pct(stickers, texts), "sticker_repeats_in_a_call": repeats,
        }))


if __name__ == "__main__":
    main()
