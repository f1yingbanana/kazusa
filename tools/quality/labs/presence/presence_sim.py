"""What the presence variants share: who the turn's With you listed, and the
refusals as main and as this branch word them. Text only: the replay sends
recorded prompts, so a change to how context is built is emulated here."""
import re

WITH_YOU = re.compile(r"^(?:With you|You see): (.*)$", re.M)
ENTRY = re.compile(r"(?:^|; )([^;`]*?) ?`([a-z0-9][a-z0-9_:-]*)`(?: \(([^)]*)\))?")

# Who had just gone when the two recorded presence errors happened (REPORT 2.6):
# runId -> [(id, name, minutes ago)].
LEFT = {
    "0956266ecc207d6bdc5b42639124773d5aebef30943e7177351a04009ed6c0a5": [("sensei", "Sensei", 2)],
    "82f53d721fff8f0892962a7d1979b7a0085387bb61ff18af4b0e017d7eedfdf5": [("hasumi-hanekawa", "Hasumi Hanekawa", 6)],
}


def text_of(content):
    if isinstance(content, str):
        return content
    return "\n".join(p.get("text", "") for p in content or [] if isinstance(p, dict))


def situation(messages):
    for m in messages:
        t = text_of(m.get("content"))
        if "### Where you are" in t:
            return t
    return ""


def with_you(row):
    """[(name, id, notes)] as the recorded situation listed them."""
    for m in row.get("historyMessages") or []:
        found = WITH_YOU.search(text_of(m.get("content")))
        if found:
            return [(n.strip(), i, notes or "") for n, i, notes in ENTRY.findall(found.group(1))]
    return []


def awake(row):
    return {i for _, i, notes in with_you(row) if "sleeping" not in notes}


def to_of(args):
    to = (args or {}).get("to") if isinstance(args, dict) else None
    if isinstance(to, str):
        to = [to]
    return [str(t).strip("`'\" ") for t in to or []]


def peer_of(args):
    key = str((args or {}).get("sessionKey") or "") if isinstance(args, dict) else ""
    m = re.match(r"^(?:agent:[^:]+:)?chat:direct:([a-z0-9][a-z0-9_-]*)", key.strip("` "))
    return m.group(1) if m else None


def absent(args, row):
    here = {i for _, i, _ in with_you(row)}
    me = row.get("agentId")
    return [t for t in to_of(args) if t and t != me and t not in here]
