"""The tool simulator for turn replay: what a tool call returns, as Kazusa on
main would word it, from the `kazusa-results` and `sleep-consolidation` skills
of a repo. Per run it keeps a little state: the sim clock (each spoken bubble
advances it by BUBBLE_MS, a rough stand-in for pacing), the activity chosen,
whether they set off walking, whether they are asleep.

It is a sketch of the world, not the world: places come from the situation
message ("Where you are", "Places you know"), a walk takes the minutes listed
there (5 if unknown), and nothing anyone else does arrives mid-run.
"""
import json, os, re, time

GAP_MS = 120_000
BUBBLE_MS = 30_000
SLEEP_MIN = 180
ACTIVITY = {"start_task", "take_longer", "delay_task"}
SPEECH = {"speak", "send_message"}


def _sections(path):
    out, name, buf = {}, None, []
    if not os.path.exists(path):
        return out
    for line in open(path, encoding="utf-8"):
        m = re.match(r"^## +(.+?) *$", line)
        if m:
            if name:
                out[name] = buf
            name, buf = m.group(1), []
        elif name:
            buf.append(line.rstrip("\n"))
    if name:
        out[name] = buf
    return {k: _unwrap(v) for k, v in out.items()}


def _unwrap(lines):
    paras, cur = [], []
    for line in lines:
        if not line.strip():
            if cur:
                paras.append(" ".join(cur)); cur = []
            continue
        if re.match(r"^\s*(?:[-*+] |\d+[.)] |#|>|\|)", line) and cur:
            paras.append(" ".join(cur)); cur = []
        cur.append(line.strip() if not re.match(r"^\s+[-*+] ", line) else line.rstrip())
    if cur:
        paras.append(" ".join(cur))
    return "\n\n".join(paras).strip()


_CACHE = {}


def skill(repo, name, section):
    """A section of a skill, from a repo root or a folder of skills."""
    base = os.path.join(repo, "apps/kazusa/shared/skills")
    path = os.path.join(base if os.path.isdir(base) else repo, name, "SKILL.md")
    if path not in _CACHE:
        _CACHE[path] = _sections(path)
    return _CACHE[path].get(section)


def fill(template, values):
    return re.sub(r"\{(\w+)\}", lambda m: str(values.get(m.group(1), m.group(0))), template or "")


def hhmm(ms, today=None):
    t = time.gmtime(ms / 1000)
    if today is not None and time.gmtime(today / 1000)[:3] != t[:3]:
        return time.strftime("%a %H:%M", t)
    return time.strftime("%H:%M", t)


def stamp(ms):
    return time.strftime("%a %Y-%m-%d %H:%M", time.gmtime(ms / 1000))


def _situation(row):
    for m in row.get("historyMessages") or []:
        c = m.get("content")
        text = c if isinstance(c, str) else "\n".join(p.get("text", "") for p in c or [] if isinstance(p, dict))
        if re.search(r"### (?:Where you are|Current activity|What you're doing)", text):
            return text
    return ""


def new_state(row, rule="gap", repo=None, walk_keeps=False):
    sit = _situation(row)
    act = (re.search(r"### What you're doing\n\"(?P<what>.*)\" \((?P<type>[^)]+)\), since", sit)
           or re.search(r'### Current activity\n(?:Status: [^\n]*\n)?Activity: "(?P<what>(?P<type>[^"]+))"', sit))
    where = re.search(r"### Where you are\n([^`\n]+) `([^`]+)`", sit)
    known = {pid: (name.strip(" ;:"), int(mins))
             for name, pid, mins in re.findall(r"([^;:`]+) `([^`]+)` (\d+) min", sit)}
    return {
        "row": row, "rule": rule, "repo": repo, "now": row["simTime"], "walk_keeps": walk_keeps,
        "task": act["type"] if act else None,
        "place": (where.group(2), where.group(1).strip()) if where else None,
        "known": known, "chosen": act["what"] if act else "", "chosen_at": None, "chosen_call": 0, "walking_until": None,
        "asleep": False, "night": False, "choices": 0, "over": False, "log": [],
    }


def text(state, name, section, **values):
    return fill(skill(state["repo"], name, section), {"now": hhmm(state["now"]), **values})


def _chosen(s):
    minutes = max(1, round((s["now"] - s["chosen_at"]) / 60_000))
    return text(s, "kazusa-results", "second-activity", description=s["chosen"], minutes=minutes,
                until=hhmm(s["until"], s["now"]))


def _activity(name, args, state):
    s = state
    if not isinstance(args, dict):
        return "Validation failed: arguments are not an object."
    if s["rule"] == "turn" and s["choices"] > 0:
        return _chosen(s)
    if s["rule"] == "gap" and s["chosen_at"] is not None and s["now"] - s["chosen_at"] < GAP_MS:
        return _chosen(s)
    now = s["now"]
    if name in ("take_longer", "delay_task"):
        left = args.get("minutesLeft")
        if not isinstance(left, (int, float)):
            return text(s, "kazusa-results", "task-no-estimate")
        until = now + max(1, round(left)) * 60_000
        s.update(chosen_at=now, until=until)
        s["choices"] += 1
        reason = (args.get("reason") or "").strip()
        values = {"until": hhmm(until, now), "notes": "", "minutes": round(left)}
        if reason:
            return text(s, "kazusa-results", "task-delayed-reason", reason=reason if reason[-1] in ".!?" else reason + ".", **values)
        return text(s, "kazusa-results", "task-delayed", **values)
    missing = [k for k in ("type", "description", "duration") if k not in args]
    if missing:
        return f"Validation failed for tool \"start_task\": must have required property '{missing[0]}'"
    duration = max(10, round(args.get("duration") or 10))
    until = now + duration * 60_000
    where = str(args.get("where") or "")
    notes = ""
    here_id, here_name = s["place"] or (None, "here")
    # Wording since the walk is told first; older wording (`main-skills`) holds
    # the notes in its placeholders.
    apart = skill(s["repo"], "kazusa-results", "task-there") is not None
    started_as = "task-started"
    if where and where != here_id and args.get("type") != "traveling":
        name_, mins = s["known"].get(where, (where, 5))
        arrive = now + mins * 60_000
        notes = (f" You walk over from {here_name} first (usually {mins} min), arriving {stamp(arrive)}."
                 " You'll check in when you get there.")
        s["walking_until"] = arrive
        if apart:
            notes = f" You're only just leaving {here_name} for {name_}: {mins} min."
            started_as = "task-there"
        if not s.get("walk_keeps"):
            until = arrive  # main: the lease ends at the door (checkedIn)
    elif args.get("type") == "traveling" and where:
        name_, mins = s["known"].get(where, (where, 10))
        notes = f" Traveling from {here_name} to {name_} (usually {mins} min); arriving {stamp(until)}."
        if apart:
            notes = f" You're only just leaving {here_name} for {name_}: {mins} min."
        s["walking_until"] = until
    else:
        notes = f" You're at {here_name}." if apart else f" At {here_name}."
    s.update(chosen=args["description"], chosen_at=now, until=until)
    s["choices"] += 1
    started = text(s, "kazusa-results", started_as, type=args["type"], description=args["description"],
                   notes=notes, until=hhmm(until, now), minutes=duration)
    if started_as == "task-there":
        started = f"{text(s, 'kazusa-results', 'task-now')} {started}"
    if apart:
        started += notes
    prior, summary = s["task"], (args.get("summary") or "").strip()
    s["task"] = args["type"]
    if prior:
        msg = (text(s, "kazusa-results", "task-finished-summary", type=prior, summary=summary, started=started)
               if summary else text(s, "kazusa-results", "task-finished", type=prior, started=started))
        if apart:
            msg += f" {started}"
    else:
        msg = started
    if args["type"] == "sleeping" and duration >= SLEEP_MIN:
        # The night opens with the sleep, walk to bed or not (main and since).
        s["asleep"] = s["night"] = True
        msg += "\n\n" + (skill(s["repo"], "sleep-consolidation", "night") or "")
    elif args["type"] == "sleeping":
        s["asleep"] = True
    return msg


def result(name, args, state):
    s = state
    out = _result(name, args, s)
    s["log"].append((name, out))
    return out


def _result(name, args, s):
    if name in ACTIVITY:
        return _activity(name, args, s)
    if name in SPEECH:
        msgs = args.get("messages") if isinstance(args, dict) else None
        n = len(msgs) if isinstance(msgs, list) else 1
        to = args.get("to") if isinstance(args, dict) else None
        # On the way they may talk to themselves; nobody else hears them.
        if name == "speak" and to and s.get("walking_until") and s["now"] < s["walking_until"]:
            return text(s, "kazusa-results", "aloud-not-here", who=", ".join(map(str, to)) if isinstance(to, list) else to)
        s["now"] += n * BUBBLE_MS
        return '{"status":"delivered"}'
    if name == "remember":
        return "Noted."
    if name == "reflect":
        if not s["night"]:
            return text(s, "kazusa-results", "reflect-awake")
        about = (args or {}).get("about") if isinstance(args, dict) else None
        if about == "today":
            return text(s, "kazusa-results", "reflect-day")
        return "Kept."
    if name == "recall":
        return text(s, "kazusa-results", "recall-nothing")
    if name == "list_chats":
        return "No new messages."
    if name == "change_state" and isinstance(args, dict):
        return text(s, "kazusa-results", "state-changed", name=args.get("name"), value=args.get("value"))
    if name in ("manage_chat", "create_group", "continue_work"):
        return '{"status":"ok"}'
    return "Done."
