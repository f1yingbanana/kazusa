"""Turn-replay variant: the recorded speech tools swapped for those of a
checkout (render-tools.mjs output, path in SPEECH_TOOLS). Each character keeps
its own stickers and faces, read from the recorded wording."""
import json, os, re

_TOOLS = None


def _rendered():
    global _TOOLS
    if _TOOLS is None:
        _TOOLS = json.load(open(os.environ["SPEECH_TOOLS"]))
    return _TOOLS


def tools(recorded):
    out = []
    for t in recorded:
        if t["name"] not in ("speak", "send_message"):
            out.append(t)
            continue
        was = json.dumps(t)
        stickers = re.search(r"(?:Available stickers|Yours): (.*?)\. In a group", was)
        faces = re.search(r"(?:Available moods|Your moods): ([^\"]*)", was)
        new = json.dumps(next(x for x in _rendered() if x["name"] == t["name"]))
        new = new.replace("@@STICKERS@@", stickers.group(1) if stickers else "none")
        new = new.replace("@@FACES@@", (faces.group(1) if faces else "none").rstrip("\\n ."))
        out.append({**t, **json.loads(new)})
    return out
