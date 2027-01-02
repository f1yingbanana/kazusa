#!/usr/bin/env python3
"""Presence faults in a world, from what each character read and did.

Reads every agent's run trace (`trajectory_runtime_events`: the prompt as
compiled and each tool call and result) and the world's `messages.sqlite`.
Opens everything read-only.

- dm_present: `send_message` calls into a direct chat whose peer the run's own
  "With you:" line listed as here (and not asleep): texting someone the
  character was told is beside them. Also counted per bubble.
- speak_absent: `speak` refused because someone named was not there, per 100
  `speak` calls; `speak_on_way` the same for speaking while walking.
- after_departure: someone leaves a huddle; the lines the people left in it say
  (anywhere in person) in the next two sim minutes, per departure, and how many
  of those still name the one who left, and how many were said to nobody
  (solo: the one left behind talking on alone).
- unreachable: `send_message` calls into a chat where no other member is on
  stage (a ghost roster), per 100 `send_message` calls.

Usage: presence_metrics.py <world dir> [--cast cast.json] [--from MS] [--to MS]
       [--json out.json]
"""
import argparse
import collections
import datetime
import glob
import json
import os
import re
import sqlite3

WITH_YOU = re.compile(r"^(?:With you|You see): (.*)$", re.M)
ENTRY = re.compile(r"`([a-z0-9][a-z0-9_:-]*)`(?: \(([^)]*)\))?")


def ro(path):
    mode = "immutable=1" if "old-worlds" in path else "mode=ro"
    return sqlite3.connect(f"file:{path}?{mode}", uri=True, timeout=5)


def text_of(content):
    if isinstance(content, str):
        return content
    return "\n".join(part.get("text", "") for part in content or [] if isinstance(part, dict))


def with_you(messages):
    """The ids the situation listed as here, with their activity notes."""
    for message in messages:
        found = WITH_YOU.search(text_of(message.get("content")))
        if found:
            return {m.group(1): (m.group(2) or "") for m in ENTRY.finditer(found.group(1))}
    return None


def result_text(data):
    result = data.get("result")
    if isinstance(result, dict):
        return text_of(result.get("content"))
    return json.dumps(result) if result is not None else ""


def runs_of(world, cast, start, end):
    """Each run: agent, sim time, With you, tool calls with their results."""
    for path in sorted(glob.glob(os.path.join(world, ".state/agents/*/agent/openclaw-agent.sqlite"))):
        agent = path.split("/agents/")[1].split("/")[0]
        if cast and agent not in cast:
            continue
        try:
            rows = ro(path).execute(
                "SELECT run_id, event_json FROM trajectory_runtime_events ORDER BY session_id, seq"
            ).fetchall()
        except sqlite3.Error:
            continue
        runs = collections.OrderedDict()
        for run_id, raw in rows:
            event = json.loads(raw)
            run = runs.setdefault(run_id, {"run": run_id, "agent": agent, "here": None, "sim": None, "calls": {}, "order": []})
            kind = event.get("type")
            data = event.get("data") or {}
            if kind == "context.compiled":
                run["here"] = with_you(data.get("messages") or [])
                stamp = re.search(r"\[(\w{3} \d{4}-\d{2}-\d{2} \d{2}:\d{2})\] (?:Current simulation time|Right now)",
                                  "\n".join(text_of(m.get("content")) for m in data.get("messages") or []))
                run["sim"] = stamp.group(1) if stamp else None
            elif kind == "tool.call":
                call = {"name": data.get("name"), "args": data.get("args") or {}, "result": None}
                run["calls"][data.get("toolCallId")] = call
                run["order"].append(call)
            elif kind == "tool.result":
                call = run["calls"].get(data.get("toolCallId"))
                text = result_text(data)
                if call is None:
                    call = {"name": data.get("name"), "args": {}, "result": text}
                    run["order"].append(call)
                else:
                    call["result"] = text
        for run in runs.values():
            if run["sim"] is None:
                continue
            if start or end:
                at = int(datetime.datetime.strptime(run["sim"][4:], "%Y-%m-%d %H:%M")
                         .replace(tzinfo=datetime.timezone.utc).timestamp() * 1000)
                if (start and at < start) or (end and at >= end):
                    continue
            yield run


def transcript_runs(world, cast, start, end):
    """Tool calls and results from `transcript_events`, one pseudo-run per agent.

    A released OpenClaw keeps few runs in its trace, so a lab is read from the
    transcript instead. There is no With you per call here: a text to someone
    beside them is the refusal saying so (this branch), judged on who is there
    at the moment of the call."""
    try:
        from compression import zstd
    except ImportError:
        zstd = None
    for path in sorted(glob.glob(os.path.join(world, ".state/agents/*/agent/openclaw-agent.sqlite"))):
        agent = path.split("/agents/")[1].split("/")[0]
        if cast and agent not in cast:
            continue
        try:
            rows = ro(path).execute(
                "SELECT event_json, event_zstd, created_at FROM transcript_events ORDER BY created_at, seq").fetchall()
        except sqlite3.Error:
            continue
        calls, order = {}, []
        for raw, packed, _ in rows:
            try:
                event = json.loads(raw if raw else zstd.decompress(packed).decode())
            except Exception:
                continue
            message = event.get("message") or {}
            if message.get("role") == "assistant":
                for part in message.get("content") or []:
                    if part.get("type") == "toolCall":
                        call = {"name": part.get("name"), "args": part.get("arguments") or {}, "result": None,
                                "at": message.get("timestamp")}
                        calls[part.get("id")] = call
                        order.append(call)
            elif message.get("role") == "toolResult":
                call = calls.get(message.get("toolCallId"))
                if call is not None:
                    call["result"] = text_of(message.get("content"))
        yield {"run": agent, "agent": agent, "here": None, "sim": None, "calls": calls, "order": order}


def direct_peer(session_key):
    found = re.match(r"^(?:agent:[^:]+:)?chat:direct:(.+)$", (session_key or "").strip())
    return found.group(1) if found else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("world")
    ap.add_argument("--cast")
    ap.add_argument("--from", dest="start", type=int, default=0)
    ap.add_argument("--to", dest="end", type=int, default=0)
    ap.add_argument("--json")
    ap.add_argument("--examples", type=int, default=0)
    ap.add_argument("--transcript", action="store_true",
                    help="read tool calls from transcripts (a lab on released OpenClaw); "
                         "--from/--to then apply only to the messages")
    a = ap.parse_args()
    cast = set(json.load(open(a.cast))) if a.cast else None

    n = collections.Counter()
    examples = collections.defaultdict(list)
    source = transcript_runs if a.transcript else runs_of
    for run in source(a.world, cast, a.start, a.end):
        here = run["here"] or {}
        awake = {who for who, note in here.items() if "sleeping" not in note}
        n["runs"] += 1
        for call in run["order"]:
            name, args, result = call["name"], call["args"], call["result"] or ""
            if name == "send_message":
                n["send"] += 1
                peer = direct_peer(args.get("sessionKey"))
                bubbles = args.get("messages")
                count = len(bubbles) if isinstance(bubbles, list) else 1
                if peer:
                    n["dm"] += 1
                    n["dm_bubbles"] += count
                    if peer in awake or "is right here with you" in result:
                        n["dm_present"] += 1
                        n["dm_present_bubbles"] += count
                        examples["dm_present"].append((run["agent"], run["sim"], peer))
                if "nobody else in that chat is around" in result:
                    n["send_nobody_around"] += 1
            elif name == "speak":
                n["speak"] += 1
                if any(w in result for w in ("isn't here", "just left, so they can't hear", "You don't see", "is already gone")):
                    n["speak_absent"] += 1
                    examples["speak_absent"].append((run["agent"], run["sim"], result[:120]))
                if "on your way" in result.lower():
                    n["speak_on_way"] += 1

    # Departures and ghost rosters, from the messages themselves.
    db = ro(os.path.join(a.world, ".state/kazusa/messages.sqlite"))
    rows = db.execute(
        "SELECT c.chat_id, m.sender, m.timestamp, m.body FROM messages m JOIN chats c ON c.n = m.chat"
        " WHERE (? = 0 OR m.timestamp >= ?) AND (? = 0 OR m.timestamp < ?) ORDER BY m.timestamp",
        (a.start, a.start, a.end, a.end + 120_000 if a.end else 0)).fetchall()
    lines = []
    for chat, sender, at, body in rows:
        value = json.loads(body)
        params = value.get("params") or {}
        lines.append({"chat": chat, "sender": sender, "at": at, "audience": value.get("audience") or [],
                      "text": params.get("text") or "", "action": params.get("type") == "action",
                      "to": params.get("to") or []})
    in_person = [line for line in lines if line["chat"].startswith("huddle:")]
    by_sender = collections.defaultdict(list)
    for line in in_person:
        by_sender[line["sender"]].append(line)
    for line in in_person:
        if not (line["action"] and line["text"].startswith("leaves")):
            continue
        if a.end and line["at"] >= a.end:
            continue
        stayers = [who for who in line["audience"] if who != line["sender"] and (not cast or who in cast)]
        if not stayers:
            continue
        n["departures"] += 1
        said = [other for who in stayers for other in by_sender[who]
                if line["at"] < other["at"] <= line["at"] + 120_000 and not other["action"]]
        n["after_departure_lines"] += len(said)
        # Said to nobody: the one left behind talking on alone.
        n["after_departure_solo"] += sum(
            1 for other in said if [w for w in other["audience"] if w != other["sender"]] == [])
        n["departures_answered"] += 1 if said else 0
        name = line["sender"].split("-")[0]
        naming = [other for other in said
                  if line["sender"] in other["to"] or re.search(rf"\b{name}", other["text"], re.I)]
        n["after_departure_naming"] += len(naming)
        # Called after them aloud: said in person, naming the one who went.
        n["after_departure_called_after"] += sum(1 for other in naming if other["chat"].startswith("huddle:"))
        if len(stayers) == 1:
            n["pair_departures"] += 1
            n["pair_departures_answered"] += 1 if said else 0

    if cast:
        chats = collections.defaultdict(set)
        for line in lines:
            chats[line["chat"]].update(line["audience"])
        for line in lines:
            if line["chat"].startswith("huddle:") or line["sender"] not in cast or line["action"]:
                continue
            if a.end and line["at"] >= a.end:
                continue
            others = [who for who in chats[line["chat"]] if who != line["sender"]]
            n["text_lines"] += 1
            if others and not any(who in cast or who.startswith("guest:") or who == "user" for who in others):
                n["unreachable_lines"] += 1
                examples["unreachable"].append((line["sender"], line["chat"]))

    def pct(num, den):
        return round(100 * n[num] / n[den], 2) if n[den] else None

    report = {
        "runs": n["runs"],
        "dm_calls": n["dm"],
        "dm_present_calls": n["dm_present"],
        "dm_present_pct": pct("dm_present", "dm"),
        "dm_present_bubbles_pct": pct("dm_present_bubbles", "dm_bubbles"),
        "speak_calls": n["speak"],
        "speak_absent": n["speak_absent"],
        "speak_absent_per_100": pct("speak_absent", "speak"),
        "speak_on_way_per_100": pct("speak_on_way", "speak"),
        "departures": n["departures"],
        "after_departure_lines_per_departure": round(n["after_departure_lines"] / n["departures"], 2) if n["departures"] else None,
        "departures_answered_pct": pct("departures_answered", "departures"),
        "after_departure_solo_lines": n["after_departure_solo"],
        "after_departure_naming_leaver": n["after_departure_naming"],
        "after_departure_called_after_aloud": n["after_departure_called_after"],
        "pair_departures": n["pair_departures"],
        "pair_departures_answered_pct": pct("pair_departures_answered", "pair_departures"),
        "text_lines": n["text_lines"],
        "unreachable_lines": n["unreachable_lines"],
        "unreachable_per_100": pct("unreachable_lines", "text_lines"),
        "send_nobody_around": n["send_nobody_around"],
    }
    print(json.dumps(report, indent=2))
    for kind, found in examples.items():
        for example in found[: a.examples]:
            print(kind, example)
    if a.json:
        with open(a.json, "w") as out:
            json.dump(report, out, indent=2)


if __name__ == "__main__":
    main()
