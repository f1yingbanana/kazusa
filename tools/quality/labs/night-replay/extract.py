#!/usr/bin/env python3
"""Cuts each character's last night out of a world, for `replay.mts`: the
bedtime context as compiled, their `start_task` call and the night offer, what
the real night then did, and their pages before and after it (the
`@retained.memory` run's pre- and postimages). Read-only on the world.

Usage: extract.py --world <world> --out <nights> --ids id,id [--live]
(`--live` while its Gateway runs; a stopped copy is opened immutable)
"""
import argparse, json, os, sqlite3
from compression import zstd


def events(db):
    rows = db.execute(
        "SELECT created_at, event_json, event_zstd FROM transcript_events ORDER BY created_at, seq"
    ).fetchall()
    return [(at, json.loads(raw if raw is not None else zstd.decompress(packed).decode()))
            for at, raw, packed in rows]


def started_task(event):
    message = event.get("message") or {}
    return message.get("role") == "assistant" and isinstance(message.get("content"), list) and any(
        part.get("type") == "toolCall" and part.get("name") == "start_task" for part in message["content"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--world", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--ids", required=True)
    ap.add_argument("--live", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    mode = "mode=ro" if a.live else "immutable=1"
    state = sqlite3.connect(f"file:{a.world}/.state/state/openclaw.sqlite?{mode}", uri=True)
    for agent in a.ids.split(","):
        db = sqlite3.connect(f"file:{a.world}/.state/agents/{agent}/agent/openclaw-agent.sqlite?{mode}", uri=True)
        ev = events(db)
        offers = [i for i, (_, e) in enumerate(ev) if "Before sleep takes you" in json.dumps(e)]
        if not offers:
            print(agent, "no night yet: skipped")
            continue
        at = offers[-1]
        offered_at, offer = ev[at]
        call = next((ev[k][1] for k in range(at - 1, max(0, at - 60), -1) if started_task(ev[k][1])), None)
        if call is None:
            print(agent, "no start_task call before the offer: skipped")
            continue
        after = []
        for k in range(at + 1, min(len(ev), at + 25)):
            message = ev[k][1].get("message") or {}
            if message.get("role") == "user":
                break
            after.append(message)
        compiled = db.execute(
            "SELECT event_json FROM trajectory_runtime_events WHERE created_at <= ? "
            "AND event_json LIKE '%\"context.compiled\"%' ORDER BY created_at DESC LIMIT 1",
            (offered_at,)).fetchone()
        if compiled is None:
            print(agent, "no compiled context before the offer: skipped")
            continue
        context = json.loads(compiled[0])["data"]
        kept = state.execute(
            "SELECT value_json FROM plugin_state_entries WHERE plugin_id = 'kazusa' "
            "AND namespace = '@retained.memory' AND entry_key = ?", (agent,)).fetchone()
        runs = json.loads(kept[0]).get("runs", []) if kept else []
        if not runs:
            print(agent, "no pages kept from that night: skipped")
            continue
        run = runs[-1]
        with open(os.path.join(a.out, f"{agent}.json"), "w") as out:
            json.dump({"agent": agent, "system": context["systemPrompt"], "messages": context["messages"],
                       "call": call.get("message", call), "offer": offer["message"], "actual": after,
                       "preimages": run["preimages"], "postimages": run["postimages"]},
                      out, ensure_ascii=False)
        print(agent, "ok")


if __name__ == "__main__":
    main()
