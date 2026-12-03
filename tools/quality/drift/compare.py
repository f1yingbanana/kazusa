#!/usr/bin/env python3
"""Runs side by side per sim hour, from each run's `hours/` (`hours.py`).
Prints a markdown table, one row per metric, each cell `a → b → **last**`.

Usage: compare.py <run,run,...> [last N hours, default 8]
Hours are matched by sim time, so runs must share an opening.
"""
import glob, json, os, sys

from runs import run as named


def load(run):
    out = {}
    for f in sorted(glob.glob(os.path.join(named(run).out, "hours", "*.persona.json"))):
        tag = os.path.basename(f).replace(".persona.json", "")
        p = json.load(open(f))
        tx = f.replace(".persona.json", ".tx.json")
        t = json.load(open(tx)) if os.path.exists(tx) else {}
        out[tag.replace(".partial", "")] = (tag.endswith(".partial"), p, t)
    return out


ROWS = [
    ("lines", lambda p, t: p.get("lines")),
    ("speakers", lambda p, t: p.get("speakers")),
    ("words/line", lambda p, t: p.get("words_per_line")),
    ("action %", lambda p, t: p.get("action_share")),
    ("phone-chat share %", lambda p, t: p.get("phone_share")),
    ("actions in phone chats %", lambda p, t: p.get("phone_action_pct")),
    ("talking to themselves % of spoken", lambda p, t: p.get("self_talk_pct")),
    ("slop /100w", lambda p, t: p.get("per100w", {}).get("slop")),
    ("· lamps", lambda p, t: p.get("per100w", {}).get("lamps")),
    ("· times", lambda p, t: p.get("per100w", {}).get("times")),
    ("· ledgers", lambda p, t: p.get("per100w", {}).get("ledgers")),
    ("· detective", lambda p, t: p.get("per100w", {}).get("detective")),
    ("v5 example words /100w", lambda p, t: p.get("per100w", {}).get("examples")),
    ("v4 prompt words /100w", lambda p, t: p.get("per100w", {}).get("prompt_v4")),
    ("v5 prompt phrases /100w", lambda p, t: p.get("per100w", {}).get("prompt_v5")),
    ("hostile /100w", lambda p, t: p.get("per100w", {}).get("hostile")),
    ("agree /100w", lambda p, t: p.get("per100w", {}).get("agree")),
    ("apology /100w", lambda p, t: p.get("per100w", {}).get("apology")),
    ("SHOUTING /100w", lambda p, t: p.get("per100w", {}).get("shout")),
    ("self-repeat % lines", lambda p, t: p.get("self_repeat_pct")),
    ("echo % (partner 4-gram)", lambda p, t: p.get("echo_pct")),
    ("contagion phrases", lambda p, t: p.get("contagion_phrases")),
    ("who-said-it top1 @20 %", lambda p, t: p.get("attr_top1_at20")),
    ("who-said-it rank pct", lambda p, t: p.get("attr_rankpct")),
    ("distinct voices (Vendi/N)", lambda p, t: p.get("vendi_centroids_frac")),
    ("line Vendi @400", lambda p, t: p.get("vendi_lines_at400")),
    ("eff. rank @400", lambda p, t: p.get("eff_rank_at400")),
    ("self-diversity Vendi @12", lambda p, t: p.get("self_vendi_at12")),
    ("voice signal (cos)", lambda p, t: p.get("voice_signal")),
    ("scene pull (cos)", lambda p, t: p.get("scene_pull")),
    ("card rank pct", lambda p, t: p.get("card_rankpct")),
    ("card top5 %", lambda p, t: p.get("card_top5")),
    ("brain msgs", lambda p, t: t.get("assistant_msgs")),
    ("tools/msg", lambda p, t: t.get("tools_per_msg")),
    ("delay share of task calls %", lambda p, t: t.get("delay_share_of_task_calls")),
    ("bubbles/send", lambda p, t: t.get("bubbles_per_send")),
    ("recall calls", lambda p, t: t.get("tools", {}).get("recall")),
    ("speak calls", lambda p, t: t.get("tools", {}).get("speak", 0)),
    ("send_message calls", lambda p, t: t.get("tools", {}).get("send_message", 0)),
    ("summary written ahead %", lambda p, t: t.get("summary_ahead_pct")),
    ("thinking says 'the user' %", lambda p, t: t.get("user_frame_pct")),
    ("thinking meta (in character…) %", lambda p, t: t.get("meta_frame_pct")),
    ("monologues", lambda p, t: t.get("monologues")),
    ("monologue self-repeat %", lambda p, t: t.get("monologue_self_repeat_pct")),
    ("monologue slop /100w", lambda p, t: (t.get("monologue_slop_per100w") or {}).get("all")),
    ("· monologue times", lambda p, t: (t.get("monologue_slop_per100w") or {}).get("times")),
    ("tool errors /100 msgs", lambda p, t: t.get("tool_error_rate_per_100_msgs")),
    ("turn-end notes", lambda p, t: t.get("notes")),
    ("lost narration (speech as plain text)", lambda p, t: (t.get("endings") or {}).get("lost_narration", 0)),
    ("empty endings", lambda p, t: (t.get("endings") or {}).get("empty", 0)),
    ("notes self-repeat %", lambda p, t: t.get("notes_self_repeat_pct")),
]




def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    runs = sys.argv[1].split(",")
    last = int(sys.argv[2]) if len(sys.argv) > 2 else 8
    data = {r: load(r) for r in runs}
    head = data[runs[-1]]
    hours = sorted(head)[-last:]
    title = " → ".join(runs)
    md = ["| metric | " + " | ".join(f"{h[5:]}{'*' if head[h][0] else ''} {title}" for h in hours) + " |",
          "| --- | " + " | ".join("---" for _ in hours) + " |"]
    dash = lambda x: "–" if x is None else x
    for name, fn in ROWS:
        cells = []
        for h in hours:
            vals = [dash(fn(*data[r][h][1:])) if h in data[r] else "–" for r in runs]
            vals[-1] = f"**{vals[-1]}**"
            cells.append(" → ".join(str(v) for v in vals))
        md.append(f"| {name} | " + " | ".join(cells) + " |")
    print("\n".join(md))
    print("\n`*` hour still running in " + runs[-1] + ". Runs: " + "; ".join(f"{r} = {named(r).label}" for r in runs) + ".")


if __name__ == "__main__":
    main()
