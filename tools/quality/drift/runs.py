"""Named runs, so metrics compare runs by name instead of by path.

A run is a world that played from an opening sim time: the live world, or a
stopped copy kept for comparison. They are listed in `exports/quality/runs.json`
(local, gitignored):

    {
      "v5m": {"world": "apps/kazusa/world", "live": true,
              "opening": "2026-11-21T05:00Z", "label": "Gemma 4 31B"},
      "v4":  {"world": "apps/kazusa/old-worlds/world-before-reset-2026-12-02",
              "opening": "2026-11-21T05:00Z", "cast": "exports/quality/overlap.json"}
    }

- `world`: the world folder, relative to the repo root or absolute.
- `live`: its Gateway may still be playing it, so its last sim hour may grow.
  Databases are opened by `ro`, read-only either way.
- `opening`: the sim time the run started from. Hours are counted from here.
- `db`: optional, a copy of its `messages.sqlite` to read instead.
- `cast`: optional, a JSON list of speaker ids to keep. Use it to compare runs
  on the cast they share.
- `label`: optional, what `compare.py` calls it.
"""
import json, os, re, sqlite3
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../.."))
OUT = os.path.join(ROOT, "exports", "quality")


def parse_ms(value):
    """Epoch ms from ms or an ISO time. Pass `Z`: a bare time is local."""
    value = str(value)
    if re.fullmatch(r"\d+", value):
        return int(value)
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)


def ro(path):
    """A world database, read-only. One a Gateway has open (its `-wal` and
    `-shm` beside it) is read with locks; a stopped copy is opened immutable, so
    nothing is ever written beside it."""
    if not os.path.exists(path):
        raise SystemExit(f"No database at {path}.")
    live = os.path.exists(f"{path}-wal") and os.path.exists(f"{path}-shm")
    return sqlite3.connect(f"file:{path}?mode=ro{'' if live else '&immutable=1'}", uri=True)


def _path(p):
    return p if os.path.isabs(p) else os.path.join(ROOT, p)


class Run:
    def __init__(self, name, spec):
        self.name = name
        self.world = _path(spec["world"])
        self.live = bool(spec.get("live"))
        self.db = _path(spec["db"]) if spec.get("db") else os.path.join(
            self.world, ".state", "kazusa", "messages.sqlite")
        self.opening = parse_ms(spec["opening"]) if spec.get("opening") else None
        self.cast = _path(spec["cast"]) if spec.get("cast") else None
        self.label = spec.get("label", name)
        self.out = os.path.join(OUT, "runs", name)


def runs():
    f = os.path.join(OUT, "runs.json")
    if not os.path.exists(f):
        raise SystemExit(f"No runs: write {f} (see tools/quality/drift/runs.py).")
    return {name: Run(name, spec) for name, spec in json.load(open(f)).items()}


def run(name):
    found = runs()
    if name not in found:
        raise SystemExit(f"Unknown run {name!r}; runs.json has {', '.join(found)}.")
    return found[name]
