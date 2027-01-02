#!/usr/bin/env python3
"""
Brain-turn metrics from each agent's transcript (read-only), for the real-time
span in which a sim window's chat lines were written.

- tool mix per assistant message (send_message, start_task, take_longer, ...);
- how turns end: NO_REPLY vs a note to self (v5) vs other text;
- assistant frame: thinking that calls the turn "the user" / "user's";
  thinking that talks about "in character" / roleplay / the assistant;
- take_longer share of task calls (delay_task before 2027), bubbles per send_message;
- the end-of-turn notes and the task tool's free-text fields, for reading.

Usage: tx_metrics.py --world <world> --db <messages.sqlite> --sim-from ISO --sim-to ISO --out f.json
"""
import argparse, json, os, re, sqlite3, sys
from collections import Counter, defaultdict
from compression import zstd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from persona_metrics import parse_ms, tokenize, grams, CRE, SLOP  # noqa: E402
from runs import ro  # noqa: E402

USER_FRAME = re.compile(r"\bthe user'?s?\b|\buser'?s (?:message|turn|request)\b", re.I)
META = re.compile(r"\b(?:in character|in-character|roleplay|role-play|the assistant|as an ai|my persona|stay in character)\b", re.I)
TASK_TOOLS = ("start_task", "take_longer", "delay_task")
WSTOP = set("the a an and to of in on at for with my me i it is was be by from as that this then her his she he they them you your our we just still not but or so up out into over".split())


def words(text):
    return {w for w in re.findall(r"[a-z']+", text.lower()) if w not in WSTOP and len(w) > 2}
# Lines the host logs as assistant text (activity changes, sightings), not a
# character's own end-of-turn note.
SYSTEM_TEXT = re.compile(r"^(?:Started |Finished |Extended|Carrying on|You see |You've arrived|You're on your way|On your way |On the way |You dreamt|You notice |You remember|\S.*\b(?:comes in|leaves|walks in|arrives)\.?$)")


def real_span(db, f, t):
    c = ro(db)
    lo, hi = c.execute("select min(created_at), max(created_at) from messages where timestamp >= ? and timestamp < ?", (f, t)).fetchone()
    c.close()
    return lo, hi


def events(path, lo, hi):
    c = ro(path)
    try:
        rows = c.execute("select session_id, seq, created_at, event_json, event_zstd from transcript_events where created_at >= ? and created_at <= ? order by created_at, seq", (lo, hi)).fetchall()
    finally:
        c.close()
    for sid, seq, ca, ej, ez in rows:
        try:
            yield sid, ca, json.loads(ej if ej is not None else zstd.decompress(ez).decode())
        except Exception:
            continue


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--world", required=True)
    ap.add_argument("--db", required=True)
    ap.add_argument("--sim-from", required=True)
    ap.add_argument("--sim-to", required=True)
    ap.add_argument("--only")
    ap.add_argument("--out")
    a = ap.parse_args()
    lo, hi = real_span(a.db, parse_ms(a.sim_from), parse_ms(a.sim_to))
    res = {"real_span": [lo, hi]}
    if lo is None:
        print(json.dumps(res)); return
    only = set(json.load(open(a.only))) if a.only else None
    agents = os.path.join(a.world, ".state/agents")
    tools = Counter(); msgs = 0; think_n = 0; user_frame = 0; meta = 0; think_words = 0
    endings = Counter(); bubbles = []; notes = []; fields = defaultdict(list)
    per_agent = defaultdict(Counter)
    errors = Counter(); mono = []
    ahead = []  # per start_task summary: closer to the new activity than the old?
    for aid in sorted(os.listdir(agents)):
        if aid == "arona" or (only and aid not in only):
            continue
        p = os.path.join(agents, aid, "agent/openclaw-agent.sqlite")
        if not os.path.exists(p):
            continue
        try:
            evs = list(events(p, 0, hi))
        except Exception as e:
            res.setdefault("unreadable", []).append(f"{aid}: {e}")
            continue
        mono_seen = set()
        prev_desc = None
        for sid, ca, e in evs:
            m = e.get("message") or {}
            if m.get("role") == "toolResult" and ca >= lo:
                for p in m.get("content") or []:
                    t = p.get("text", "") if isinstance(p, dict) else ""
                    if '"status": "error"' in t or '"status":"error"' in t:
                        try:
                            err = json.loads(t).get("error", "?")
                        except Exception:
                            err = t
                        errors[re.sub(r"[a-z]+-[a-z]+(?:-[a-z]+)?", "<id>", str(err))[:70]] += 1
                    elif t.startswith("You chose your activity moments ago"):
                        errors["task cooldown (switched too soon)"] += 1
            if m.get("role") != "assistant" or not isinstance(m.get("content"), list):
                continue
            for cl in m["content"]:
                if cl.get("type") == "toolCall" and cl.get("name") == "start_task":
                    a2 = cl.get("arguments") or {}
                    desc, summ = a2.get("description") or "", a2.get("summary") or ""
                    if ca >= lo and prev_desc and summ:
                        old, new = (len(words(summ) & words(x)) / max(1, len(words(summ) | words(x))) for x in (prev_desc, desc))
                        ahead.append(new > old)
                    if desc:
                        prev_desc = desc
                if cl.get("type") == "toolCall" and isinstance((cl.get("arguments") or {}).get("monologue"), str):
                    mt = cl["arguments"]["monologue"].strip()
                    g = grams(tokenize(mt), 5)
                    if ca >= lo and mt:
                        mono.append((bool(g & mono_seen), mt))
                    mono_seen |= g
            if ca < lo:
                continue
            msgs += 1
            per_agent[aid]["msgs"] += 1
            calls = [p for p in m["content"] if p.get("type") == "toolCall"]
            texts = [p.get("text", "") for p in m["content"] if p.get("type") == "text" and p.get("text", "").strip()]
            for p in m["content"]:
                if p.get("type") == "thinking" and p.get("thinking"):
                    th = p["thinking"]; think_n += 1
                    think_words += len(th.split())
                    if USER_FRAME.search(th):
                        user_frame += 1; per_agent[aid]["user_frame"] += 1
                    if META.search(th):
                        meta += 1
            for cl in calls:
                n = cl.get("name", "?"); tools[n] += 1; per_agent[aid][n] += 1
                args = cl.get("arguments") or {}
                if n in ("send_message", "speak") and isinstance(args.get("messages"), list):
                    bubbles.append(len(args["messages"]))
                if n in TASK_TOOLS:
                    for k in ("summary", "monologue", "reason", "description"):
                        if isinstance(args.get(k), str) and args[k].strip():
                            fields[f"{n}.{k}"].append({"id": aid, "t": ca, "text": args[k].strip()})
            if not calls and not texts:
                endings["empty"] += 1
            for t in texts:
                t = t.strip()
                if t == "NO_REPLY" or t.endswith("NO_REPLY"):
                    endings["NO_REPLY"] += 1
                elif SYSTEM_TEXT.match(t):
                    endings["system"] += 1
                elif "*" in t or re.search(r"[\"“].+[\"”]", t):
                    # Speech or a gesture written as plain text: it never
                    # reached anyone.
                    endings["lost_narration"] += 1
                    fields["lost_narration"].append({"id": aid, "t": ca, "text": t})
                else:
                    endings["note"] += 1
                    notes.append({"id": aid, "t": ca, "text": t})
    res.update({
        "assistant_msgs": msgs,
        "tools": dict(tools.most_common()),
        "tools_per_msg": round(sum(tools.values()) / max(msgs, 1), 2),
        "delay_share_of_task_calls": round((tools["take_longer"] + tools["delay_task"]) / max(1, sum(tools[name] for name in TASK_TOOLS)) * 100, 1),
        "bubbles_per_send": round(sum(bubbles) / max(len(bubbles), 1), 2),
        "endings": dict(endings),
        "thinking_msgs": think_n,
        "thinking_words": round(think_words / max(think_n, 1), 1),
        "user_frame_pct": round(user_frame / max(think_n, 1) * 100, 1),
        "meta_frame_pct": round(meta / max(think_n, 1) * 100, 1),
        "notes": len(notes),
        "note_words": round(sum(len(n["text"].split()) for n in notes) / max(len(notes), 1), 1),
    })
    mw = sum(len(tokenize(t)) for _, t in mono) or 1
    res["monologues"] = len(mono)
    res["monologue_self_repeat_pct"] = round(sum(r for r, _ in mono) / max(len(mono), 1) * 100, 1)
    res["monologue_slop_per100w"] = {k: round(sum(len(CRE[k].findall(t)) for _, t in mono) / mw * 100, 3) for k in SLOP}
    res["monologue_slop_per100w"]["all"] = round(sum(res["monologue_slop_per100w"].values()), 3)
    res["summaries"] = len(ahead)
    res["summary_ahead_pct"] = round(sum(ahead) / max(len(ahead), 1) * 100, 1)
    res["tool_errors"] = dict(errors.most_common(12))
    res["tool_error_rate_per_100_msgs"] = round(sum(errors.values()) / max(msgs, 1) * 100, 1)
    # Notes repeating an own earlier note's 5-gram.
    seen = defaultdict(set); rep = 0
    for n in sorted(notes, key=lambda n: n["t"]):
        g = grams(tokenize(n["text"]), 5)
        rep += bool(g & seen[n["id"]]); seen[n["id"]] |= g
    res["notes_self_repeat_pct"] = round(rep / max(len(notes), 1) * 100, 1)
    for k, v in fields.items():
        res[f"{k}_n"] = len(v)
        res[f"{k}_words"] = round(sum(len(x["text"].split()) for x in v) / len(v), 1)
    res["samples"] = {"notes": notes[-40:], **{k: v[-15:] for k, v in fields.items()}}
    res["top_user_frame_agents"] = sorted(((c["user_frame"], a) for a, c in per_agent.items() if c["user_frame"]), reverse=True)[:10]
    js = json.dumps(res, indent=1, ensure_ascii=False)
    if a.out:
        open(a.out, "w").write(js + "\n")
    else:
        print(js)


if __name__ == "__main__":
    main()
