"""This branch: a direct-chat partner beside them is marked in the tail and the
inbox, someone who just left shows as Just left, texting someone awake beside
them is refused toward `speak`, and speaking to someone not there says who is."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import presence_sim as p  # noqa: E402

HERE = "here with you now"


def messages(history, row):
    near = p.awake(row)
    left = p.LEFT.get(row.get("runId"), [])
    out = []
    for m in history:
        c = m.get("content")
        if m.get("role") != "user" or not isinstance(c, str):
            out.append(m)
            continue
        c = re.sub(r"^### chat:direct:([a-z0-9_-]+)$",
                   lambda x: x.group(0) + (f" ({HERE})" if x.group(1) in near else ""), c, flags=re.M)
        c = re.sub(r"^(- chat:direct:([a-z0-9_-]+)) \(\2\)",
                   lambda x: f"{x.group(1)} ({x.group(2)}" + (f", {HERE})" if x.group(2) in near else ")"),
                   c, flags=re.M)
        if left and "### Where you are" in c:
            line = "Just left: " + "; ".join(f"{n} `{i}` {mins} min ago" for i, n, mins in left) + "."
            c = re.sub(r"^(With you: .*)$", lambda x: x.group(1) + "\n" + line, c, count=1, flags=re.M)
        out.append({**m, "content": c})
    return out


def tool_result(name, args, state):
    row = state["row"]
    if name == "send_message":
        peer = p.peer_of(args)
        if peer and peer in p.awake(row):
            label = next((f"{n} `{i}`" for n, i, _ in p.with_you(row) if i == peer), f"`{peer}`")
            return f"{label} is right here with you, so this wasn't sent as a text. Say it to them with `speak`."
    if name == "speak":
        gone = p.absent(args, row)
        if gone:
            here = ", ".join(f"{n} `{i}`" for n, i, _ in p.with_you(row)) or "nobody you've noticed"
            just = {i for i, _, _ in p.LEFT.get(row.get("runId"), [])}
            if gone[0] in just:
                return f"{gone[0]} just left, so they can't hear you. With you now: {here}."
            return (f"{gone[0]} isn't here with you, so they can't hear you. With you now: {here}. "
                    f"To talk with {gone[0]} in person, go where they are first.")
    return None


def prompt(text, row):
    """The incoming line of a direct message from someone beside them."""
    near = p.awake(row)
    return re.sub(r"\(chat:direct:([a-z0-9_-]+)\):",
                  lambda x: f"(chat:direct:{x.group(1)}, {HERE}):" if x.group(1) in near else x.group(0), text)
