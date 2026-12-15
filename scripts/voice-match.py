"""
Matches each character's wiki recording to the nearest ElevenLabs Voice Library
voice, by speaker embeddings and a few measures of pitch and timbre.

Run with the venv in `.cache/voices/venv` (numpy, soundfile, sherpa-onnx), `-I`:

  library             lists the library's free Japanese young and middle-aged female voices
                      (no creator price: `fiat_rate` unset, `rate` at most 1)
                      into `.cache/voices/elevenlabs/library.json` and fetches
                      each one's preview (its Japanese one where it has one)
  embed <world>       embeds every preview and every `voice/reference.wav`
                      (cached in `.cache/voices/elevenlabs/embeddings.npz`)
  match <world> <id>... ranks the library for each id, best first
  auto <world> [<id>...]  the whole match for each id (all with a recording
                      when none): shortlist, bare pass, cues on the two best
  steer <world> [<id>...]  pitch words sized to each pick's pitch gap, before
                      the heard cue (`descriptions.json`), tried on the pick
  rescore <world>     every try scored again on today's scale; best one picked
  page <world> <out>  a listening page of every pick, with verdict buttons
  assign <picks.json> <world>...  writes each pick into `voice/voice.json`
                      (`voices.elevenlabs` and `style`)
  try <world> <id> <voice[=style]>...  says their wiki line in each voice on
                      ElevenLabs (style as Kazusa's `[style]` cue) and scores
                      it against their wiki clip; clips kept in `tries/`

The key is read from `~/.config/kazusa/elevenlabs.key`. Embeddings come from
two speaker-verification models (3D-Speaker CAM++ and ERes2NetV2, both trained
on Chinese speakers) in `.cache/voices/models`; scores are cosine similarity
after taking away the mean of everything embedded, so what every young Japanese
female voice shares doesn't count.
"""

import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import sherpa_onnx

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache" / "voices"
EL = CACHE / "elevenlabs"
PREVIEWS = EL / "previews"
MODELS = {
    "campplus": CACHE / "models" / "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
    "eres2netv2": CACHE / "models" / "3dspeaker_speech_eres2netv2_sv_zh-cn_16k-common.onnx",
}
RATE = 16000
API = "https://api.elevenlabs.io"


def key() -> str:
    return (Path.home() / ".config" / "kazusa" / "elevenlabs.key").read_text().strip()


def api(path: str, body: dict | None = None, raw: bool = False, tries: int = 5):
    import time
    import urllib.error

    for attempt in range(1, tries + 1):
        request = urllib.request.Request(
            API + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"xi-api-key": key(), "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                data = response.read()
                return (data, dict(response.headers)) if raw else json.loads(data)
        except urllib.error.HTTPError as error:
            if attempt == tries or (error.code < 500 and error.code != 429):
                raise
        except (urllib.error.URLError, TimeoutError):
            if attempt == tries:
                raise
        time.sleep(2 ** attempt)


# Grown-up voices too: teachers, officers and older students sound adult.
AGES = ["young", "middle_aged"]


def library() -> None:
    voices = []
    for age in AGES:
        page = 0
        while True:
            query = urllib.parse.urlencode(
                {"language": "ja", "gender": "female", "age": age, "page_size": 100, "page": page}
            )
            data = api(f"/v1/shared-voices?{query}")
            voices += [{**v, "age": age} for v in data["voices"]]
            if not data.get("has_more"):
                break
            page += 1
    free = [
        v for v in voices
        if v.get("fiat_rate") is None and (v.get("rate") or 1) <= 1 and v.get("free_users_allowed", True)
    ]
    for v in free:
        ja = [l for l in v.get("verified_languages") or [] if l.get("language") == "ja" and l.get("preview_url")]
        v["preview"] = (ja[0]["preview_url"] if ja else None) or v.get("preview_url")
    free = [v for v in free if v["preview"]]
    EL.mkdir(parents=True, exist_ok=True)
    keep = ["voice_id", "name", "age", "descriptive", "use_case", "category", "cloned_by_count", "preview", "description"]
    (EL / "library.json").write_text(
        json.dumps([{k: v.get(k) for k in keep} for v in free], ensure_ascii=False, indent=1)
    )
    PREVIEWS.mkdir(parents=True, exist_ok=True)

    def fetch(v):
        out = PREVIEWS / f"{v['voice_id']}.mp3"
        if not out.exists():
            urllib.request.urlretrieve(v["preview"], out)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, free))
    print(f"{len(voices)} listed, {len(free)} free with a preview")


def samples(path: Path) -> np.ndarray:
    pcm = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(pcm, dtype=np.float32).copy()


def pitch(x: np.ndarray) -> np.ndarray:
    """F0 per voiced 40 ms frame by normalized autocorrelation, 120-900 Hz."""
    frame, hop = 640, 160
    lo, hi = RATE // 900, RATE // 120
    energy_floor = np.percentile(np.abs(x), 90) * 0.1
    f0 = []
    for start in range(0, len(x) - frame, hop):
        w = x[start:start + frame]
        if np.sqrt(np.mean(w * w)) < energy_floor:
            continue
        w = w - w.mean()
        ac = np.correlate(w, w, "full")[frame - 1:]
        if ac[0] <= 0:
            continue
        ac = ac / ac[0]
        lag = lo + int(np.argmax(ac[lo:hi]))
        if ac[lag] > 0.5:
            f0.append(RATE / lag)
    return np.array(f0)


def timbre(x: np.ndarray) -> dict:
    """Pitch (median and spread, in semitones), brightness and breathiness."""
    f0 = pitch(x)
    spec = np.abs(np.fft.rfft(x[: len(x) // 512 * 512].reshape(-1, 512) * np.hanning(512), axis=1)) ** 2
    loud = spec.sum(1) > np.percentile(spec.sum(1), 50)
    spec = spec[loud]
    freqs = np.fft.rfftfreq(512, 1 / RATE)
    centroid = float(np.median((spec * freqs).sum(1) / spec.sum(1)))
    high = spec[:, freqs > 4000].sum(1) / spec.sum(1)
    semis = 12 * np.log2(f0 / 440) if len(f0) else np.array([np.nan])
    return {
        "f0": float(np.median(f0)) if len(f0) else float("nan"),
        "spread": float(np.subtract(*np.percentile(semis, [90, 10]))),
        "centroid": centroid,
        "breath": float(np.median(high)),
    }


def extractors():
    out = {}
    for name, path in MODELS.items():
        config = sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(path), num_threads=4)
        out[name] = sherpa_onnx.SpeakerEmbeddingExtractor(config)
    return out


def embed_one(ex, x: np.ndarray) -> np.ndarray:
    stream = ex.create_stream()
    stream.accept_waveform(sample_rate=RATE, waveform=x)
    stream.input_finished()
    return np.array(ex.compute(stream), dtype=np.float32)


def describe(path: Path, ex) -> dict:
    x = samples(path)
    return {"emb": {n: embed_one(e, x) for n, e in ex.items()}, "timbre": timbre(x)}


def store_path() -> Path:
    return EL / "embeddings.npz"


def load_store() -> dict:
    if not store_path().exists():
        return {}
    data = np.load(store_path(), allow_pickle=True)
    return data["store"].item()


def embed(world: Path) -> None:
    store = load_store()
    ex = extractors()
    items = [(f"el:{p.stem}", p) for p in sorted(PREVIEWS.glob("*.mp3"))]
    items += [
        (f"wiki:{p.parent.parent.name}", p)
        for p in sorted((world / "workspaces").glob("*/voice/reference.wav"))
    ]
    for name, path in items:
        stamp = path.stat().st_mtime
        if name in store and store[name]["stamp"] == stamp:
            continue
        store[name] = {**describe(path, ex), "stamp": stamp}
    np.savez(store_path(), store=np.array(store, dtype=object))
    print(f"{len(store)} embedded")


def scorer(store: dict):
    """Cosine after centring on the mean of everything, per model, averaged."""
    means = {
        m: np.mean([v["emb"][m] for v in store.values()], axis=0) for m in MODELS
    }

    def unit(e, m):
        c = e - means[m]
        return c / np.linalg.norm(c)

    def score(a: dict, b: dict) -> float:
        return float(np.mean([unit(a["emb"][m], m) @ unit(b["emb"][m], m) for m in MODELS]))

    return score


def match(world: Path, ids: list[str], top: int = 8) -> None:
    store = load_store()
    lib = {v["voice_id"]: v for v in json.loads((EL / "library.json").read_text())}
    score = scorer(store)
    for id in ids:
        ref = store[f"wiki:{id}"]
        ranked = sorted(
            ((score(ref, store[f"el:{v}"]), v) for v in lib if f"el:{v}" in store), reverse=True
        )
        t = ref["timbre"]
        print(f"\n== {id}  f0 {t['f0']:.0f} Hz  spread {t['spread']:.1f} st  centroid {t['centroid']:.0f}  breath {t['breath']:.3f}")
        for rank, (s, v) in enumerate(ranked[:top], 1):
            u = store[f"el:{v}"]["timbre"]
            print(
                f"{rank:2}. {s:.3f}  {v}  {lib[v]['name'][:40]:40}  f0 {u['f0']:.0f}  spread {u['spread']:.1f}"
                f"  centroid {u['centroid']:.0f}  breath {u['breath']:.3f}"
            )


def distance(a: dict, b: dict) -> float:
    """How far two voices are in pitch, pitch range and brightness, in rough steps of what an ear notices."""
    return (
        abs(12 * np.log2(a["f0"] / b["f0"]))  # pitch counts most to the ear
        + abs(a["spread"] - b["spread"]) / 3
        + abs(np.log2(a["centroid"] / b["centroid"])) / 0.3
    )


WEIGHT = 0.05


def fit(similarity: float, a: dict, b: dict) -> float:
    """Speaker similarity, less a little per semitone of pitch and per step of range or brightness apart."""
    return similarity - WEIGHT * distance(a, b)


MODEL = "eleven_v4"
TRIES = EL / "tries"


def line_of(world: Path, id: str) -> str:
    voices = json.loads((world / "art-sources" / "voices" / "voices.json").read_text())["voices"]
    return voices[id]["ja"].replace("\n", "")


def speak(world: Path, id: str, voice: str, style: str = "", seed: int = 1) -> tuple[Path, int]:
    """Their wiki line in `voice`, with `style` as Kazusa's cue; cached."""
    import hashlib

    text = line_of(world, id)
    said = f"[{style}] {text}" if style else text
    tag = hashlib.sha1(f"{MODEL}|{voice}|{said}|{seed}".encode()).hexdigest()[:10]
    out = TRIES / id / f"{voice}-{tag}.mp3"
    if out.exists():
        return out, 0
    out.parent.mkdir(parents=True, exist_ok=True)
    audio, headers = api(
        f"/v1/text-to-speech/{voice}?output_format=mp3_44100_128",
        {"text": said, "model_id": MODEL, "seed": seed},
        raw=True,
    )
    out.write_bytes(audio)
    (out.with_suffix(".json")).write_text(json.dumps({"voice": voice, "style": style, "text": said}, ensure_ascii=False))
    return out, int(headers.get("character-cost") or headers.get("Character-Cost") or 0)


def tries(world: Path, id: str, specs: list[str]) -> None:
    """Each spec is `voice[=style]`: say their line with seeds 1 and 2, score each against the wiki clip."""
    store = load_store()
    score = scorer(store)
    ex = extractors()
    ref = store[f"wiki:{id}"]
    lib = {v["voice_id"]: v["name"] for v in json.loads((EL / "library.json").read_text())}
    t = ref["timbre"]
    print(f"\n== {id}  f0 {t['f0']:.0f}  spread {t['spread']:.1f}  centroid {t['centroid']:.0f}  breath {t['breath']:.3f}")
    spent = 0
    for spec in specs:
        voice, _, style = spec.partition("=")
        scores, us = [], []
        for seed in (1, 2):
            path, cost = speak(world, id, voice, style, seed)
            spent += cost
            d = describe(path, ex)
            scores.append(score(ref, d))
            us.append(d["timbre"])
        u = {k: float(np.mean([x[k] for x in us])) for k in us[0]}
        print(
            f"fit {fit(float(np.mean(scores)), t, u):.3f}  sim {np.mean(scores):.3f} ({scores[0]:.2f}/{scores[1]:.2f})  {lib.get(voice, voice)[:24]:24}  {style or '-':40}  f0 {u['f0']:.0f}"
            f"  spread {u['spread']:.1f}  centroid {u['centroid']:.0f}  breath {u['breath']:.3f}"
        )
    print(f"characters billed: {spent}")


def auto(world: Path, ids: list[str], workers: int = 4) -> None:
    """For each id: shortlist by preview (plus two grown-up voices for anyone who
    sounds adult), say their line bare in each, then try their heard cue on the
    two best; keep the best `fit`, a cue winning ties within 0.02. Results in `elevenlabs-runs.json`
    beside the picks, picks merged into `elevenlabs.json`."""
    import threading

    store = load_store()
    score = scorer(store)
    library = json.loads((EL / "library.json").read_text())
    lib = {v["voice_id"]: v["name"] for v in library}
    grown = [v["voice_id"] for v in library if v.get("age") == "middle_aged"]
    out_dir = world / "art-sources" / "voices"
    # Heard by an audio model (see describe-prompt): a cue per voice, and how old it sounds.
    heard = json.loads((out_dir / "descriptions.json").read_text())
    runs_file = out_dir / "elevenlabs-runs.json"
    runs = json.loads(runs_file.read_text()) if runs_file.exists() else {}
    runs = {i: r for i, r in runs.items() if i not in ids or r.get("cue") == heard.get(i, {}).get("cue")}
    lock = threading.Lock()
    local = threading.local()

    def measure(id, voice, style, seeds):
        if not hasattr(local, "ex"):
            local.ex = extractors()
        ref = store[f"wiki:{id}"]
        sims, ts, cost = [], [], 0
        for seed in seeds:
            path, c = speak(world, id, voice, style, seed)
            cost += c
            d = describe(path, local.ex)
            sims.append(score(ref, d))
            ts.append(d["timbre"])
        t = {k: float(np.mean([x[k] for x in ts])) for k in ts[0]}
        sim = float(np.mean(sims))
        return {"voice": voice, "name": lib[voice], "style": style, "sim": sim,
                "fit": fit(sim, ref["timbre"], t), "timbre": t, "seeds": list(seeds)}, cost

    def one(id):
        ref = store[f"wiki:{id}"]
        t = ref["timbre"]
        by_sim = sorted(lib, key=lambda v: -score(ref, store[f"el:{v}"]))
        by_fit = sorted(lib, key=lambda v: -fit(score(ref, store[f"el:{v}"]), t, store[f"el:{v}"]["timbre"]))
        shortlist = by_sim[:4] + by_fit[:2]
        if heard.get(id, {}).get("age") in ("young adult", "adult"):
            shortlist += [v for v in by_fit if v in grown][:2]
        shortlist = list(dict.fromkeys(shortlist))
        cue = heard.get(id, {}).get("cue", "")
        spent = 0
        bare = []
        for v in shortlist:
            r, c = measure(id, v, "", (1,))
            bare.append(r)
            spent += c
        bare.sort(key=lambda r: -r["fit"])
        tried = []
        for r in bare[:2]:
            full, c = measure(id, r["voice"], "", (1, 2))
            spent += c
            tried.append(full)
            if cue:
                s, c = measure(id, r["voice"], cue, (1, 2))
                spent += c
                tried.append(s)
        # The heard cue says who they are in words, so it stays unless it
        # clearly pulls the voice away from their clip.
        def kept(r):
            return r["fit"] + (0.02 if r["style"] else 0)
        tried.sort(key=lambda r: -kept(r))
        best = tried[0]
        with lock:
            runs[id] = {"target": t, "cue": cue, "shortlist": bare, "tried": tried, "pick": best, "characters": spent}
            runs_file.write_text(json.dumps(runs, ensure_ascii=False, indent=1))
            print(f"{id}: {best['name'][:30]} [{best['style'] or '-'}] fit {best['fit']:.3f} ({spent} chars)", flush=True)

    todo = [i for i in ids if i not in runs]
    with ThreadPoolExecutor(workers) as pool:
        for future in [pool.submit(one, i) for i in todo]:
            try:
                future.result()
            except Exception as error:  # one failure shouldn't stop the rest
                print(f"failed: {error}", flush=True)
    picks_file = out_dir / "elevenlabs.json"
    picks = json.loads(picks_file.read_text()) if picks_file.exists() else {}
    for id, run in runs.items():
        if id in picks and picks[id].get("by", "").startswith("pilot"):
            continue
        p = run["pick"]
        picks[id] = {"voice": p["voice"], "name": p["name"], "style": p["style"], "fit": round(p["fit"], 3), "by": "auto"}
    picks_file.write_text(json.dumps(dict(sorted(picks.items())), ensure_ascii=False, indent=1))
    print(f"{len(picks)} picks, {sum(r['characters'] for r in runs.values())} characters billed")


def measurer(world: Path, store: dict):
    """A thread-safe `measure(id, voice, style)`: their line said with seeds 1 and 2, scored."""
    import threading

    score = scorer(store)
    local = threading.local()

    def measure(id: str, voice: str, style: str) -> tuple[dict, int]:
        if not hasattr(local, "ex"):
            local.ex = extractors()
        ref = store[f"wiki:{id}"]
        sims, ts, cost = [], [], 0
        for seed in (1, 2):
            path, c = speak(world, id, voice, style, seed)
            cost += c
            d = describe(path, local.ex)
            sims.append(score(ref, d))
            ts.append(d["timbre"])
        t = {k: float(np.mean([x[k] for x in ts])) for k in ts[0]}
        sim = float(np.mean(sims))
        return {"voice": voice, "name": name_of(voice), "style": style, "sim": sim,
                "fit": fit(sim, ref["timbre"], t), "timbre": t, "seeds": [1, 2]}, cost

    return measure


# The heard cue's own pitch words describe the clip ("slightly low"), but the
# voice reads them as orders, so they come out before pitch words of our own.
PITCHY = re.compile(r"\b(?:very |slightly |rather )?(?:high|low|mid|middle)(?:-pitched| pitched)?\b,?\s*")


def heard_core(cue: str) -> str:
    core = re.sub(r",\s*voice\b", " voice", PITCHY.sub("", cue))
    return re.sub(r"\s+", " ", core).strip(" ,")


STEER = [
    "slightly {d}-pitched than normal",
    "{w}-pitched voice, {d} than normal",
    "very {w}-pitched voice, much {d} than normal",
    "extremely {w}-pitched voice, far {d} than normal",
]


def steer_words(semis: float, level: int) -> str:
    up = semis > 0
    return STEER[level].format(w="high" if up else "low", d="higher" if up else "lower")


def steer(world: Path, ids: list[str], workers: int = 4) -> None:
    """For each auto pick a semitone or more off their clip's pitch: say pitch
    words sized to the gap before the heard cue, once more a step stronger if
    still 2 off. Tries join `elevenlabs-runs.json`; `rescore` picks."""
    store = load_store()
    out_dir = world / "art-sources" / "voices"
    runs_file = out_dir / "elevenlabs-runs.json"
    runs = json.loads(runs_file.read_text())
    picks = json.loads((out_dir / "elevenlabs.json").read_text())
    measure = measurer(world, store)

    def one(id):
        pick, spent = runs[id]["pick"], 0
        target = store[f"wiki:{id}"]["timbre"]["f0"]
        gap = 12 * np.log2(target / pick["timbre"]["f0"])
        if abs(gap) < 1:
            return id, [], 0
        core = heard_core(runs[id].get("cue", ""))
        level = 0 if abs(gap) < 2 else 1 if abs(gap) < 4 else 2
        out = []
        while True:
            style = ", ".join(x for x in (steer_words(gap, level), core) if x)
            r, c = measure(id, pick["voice"], style)
            spent += c
            out.append(r)
            left = 12 * np.log2(target / r["timbre"]["f0"])
            if abs(left) < 2 or np.sign(left) != np.sign(gap) or level == len(STEER) - 1 or len(out) == 2:
                return id, out, spent
            level += 1

    todo = [i for i in (ids or picks) if picks.get(i, {}).get("by") == "auto"]
    total = 0
    with ThreadPoolExecutor(workers) as pool:
        for id, out, spent in pool.map(one, todo):
            total += spent
            known = {(t["voice"], t["style"]) for t in runs[id]["tried"]}
            runs[id]["tried"] += [r for r in out if (r["voice"], r["style"]) not in known]
            for r in out:
                print(f"{id}: [{r['style'][:60]}] f0 {r['timbre']['f0']:.0f} for {store[f'wiki:{id}']['timbre']['f0']:.0f}, fit {r['fit']:.3f}", flush=True)
    runs_file.write_text(json.dumps(runs, ensure_ascii=False, indent=1))
    print(f"{total} characters billed")


def rescore(world: Path, workers: int = 4) -> None:
    """Score every try again on today's scale (adding voices or clips moves the
    mean every similarity is measured from, so old and new numbers don't
    compare) and pick the best per auto pick, a try carrying the heard cue
    winning within 0.02. Bills only tries whose clip is missing."""
    store = load_store()
    out_dir = world / "art-sources" / "voices"
    runs_file = out_dir / "elevenlabs-runs.json"
    runs = json.loads(runs_file.read_text())
    picks_file = out_dir / "elevenlabs.json"
    picks = json.loads(picks_file.read_text())
    measure = measurer(world, store)

    def one(id):
        core = heard_core(runs[id].get("cue", ""))
        seen = list(dict.fromkeys((t["voice"], t["style"]) for t in runs[id]["tried"] if len(t["seeds"]) == 2))
        tried, spent = [], 0
        for voice, style in seen:
            r, c = measure(id, voice, style)
            tried.append(r)
            spent += c
        tried.sort(key=lambda r: -(r["fit"] + (0.02 if core and core in r["style"] else 0)))
        return id, tried, spent

    ids = [i for i, p in picks.items() if p.get("by") == "auto" and i in runs]
    total = 0
    with ThreadPoolExecutor(workers) as pool:
        for id, tried, spent in pool.map(one, ids):
            total += spent
            best = tried[0]
            runs[id]["tried"], runs[id]["pick"] = tried, best
            picks[id] = {"voice": best["voice"], "name": best["name"], "style": best["style"], "fit": round(best["fit"], 3), "by": "auto"}
    runs_file.write_text(json.dumps(runs, ensure_ascii=False, indent=1))
    picks_file.write_text(json.dumps(dict(sorted(picks.items())), ensure_ascii=False, indent=1))
    print(f"{len(ids)} picks scored again, {total} characters billed")


PAGE_STYLE = """
body{font:15px/1.45 system-ui,sans-serif;max-width:880px;margin:2em auto;padding:0 1em;color:#1d1d1f}
h1{font-size:22px}.bar{position:sticky;top:0;background:#fff;padding:8px 0;border-bottom:1px solid #ddd;display:flex;gap:12px;align-items:center;z-index:1}
section{border-bottom:1px solid #e5e5e5;padding:14px 0}h2{font-size:16px;margin:0 0 2px}.line{color:#555;margin:0 0 4px}.heard{color:#555;font-size:13px;margin:0 0 8px}
.row{display:grid;grid-template-columns:110px 1fr 280px;gap:8px;align-items:center;margin:3px 0}.row span{font-size:13px}
.low{color:#b3261e;font-weight:600}.num{font-variant-numeric:tabular-nums;color:#666;font-size:13px}
audio{height:30px;width:280px}.verdict{display:flex;gap:8px;margin-top:6px;align-items:center}
.verdict button{border:1px solid #bbb;background:#fff;border-radius:6px;padding:2px 10px;cursor:pointer}
.verdict button.on{background:#1d1d1f;color:#fff}.verdict input{flex:1;padding:3px 6px}
"""

PAGE_SCRIPT = """
const store=JSON.parse(localStorage.getItem('voice-verdicts-heard')||'{}');
function save(){localStorage.setItem('voice-verdicts-heard',JSON.stringify(store));document.getElementById('count').textContent=Object.keys(store).length+' marked'}
document.querySelectorAll('section').forEach(sec=>{const id=sec.id,v=store[id]||{};
 sec.querySelectorAll('.verdict button').forEach(b=>{if(v.verdict===b.dataset.v)b.classList.add('on');
  b.onclick=()=>{sec.querySelectorAll('.verdict button').forEach(x=>x.classList.remove('on'));b.classList.add('on');store[id]={...(store[id]||{}),verdict:b.dataset.v};save()}});
 const n=sec.querySelector('input');n.value=v.note||'';n.oninput=()=>{store[id]={...(store[id]||{}),note:n.value};save()}});
document.addEventListener('play',e=>{document.querySelectorAll('audio').forEach(a=>{if(a!==e.target)a.pause()})},true);
document.getElementById('copy').onclick=()=>{navigator.clipboard.writeText(JSON.stringify(store,null,1));document.getElementById('copy').textContent='Copied'};
document.getElementById('sort').onchange=e=>{const m=document.querySelector('main');[...m.children].sort((a,b)=>e.target.value==='fit'?a.dataset.fit-b.dataset.fit:a.id.localeCompare(b.id)).forEach(x=>m.appendChild(x))};
save();
"""


def page(world: Path, out: Path) -> None:
    """A listening page: per character the wiki clip, the pick, the pick bare and the best other voice."""
    import html
    import shutil

    voices = json.loads((world / "art-sources" / "voices" / "voices.json").read_text())["voices"]
    picks = json.loads((world / "art-sources" / "voices" / "elevenlabs.json").read_text())
    runs_file = world / "art-sources" / "voices" / "elevenlabs-runs.json"
    runs = json.loads(runs_file.read_text()) if runs_file.exists() else {}
    heard_file = world / "art-sources" / "voices" / "descriptions.json"
    heard = json.loads(heard_file.read_text()) if heard_file.exists() else {}
    out.mkdir(parents=True, exist_ok=True)
    sections = []
    for id in sorted(picks):
        pick = picks[id]
        d = out / id
        d.mkdir(exist_ok=True)
        source = voices[id]
        src = (CACHE / ("bluearchive.wiki" if "bluearchive.wiki" in source["wiki"] else "bluearchive.fandom.com")) / source["file"]
        shutil.copy(src, d / ("wiki" + src.suffix))
        rows = [("Wiki", "", None, f"{id}/wiki{src.suffix}")]
        options = [("Pick", pick["voice"], pick["style"], pick.get("fit"))]
        run = runs.get(id)
        if pick["style"]:
            bare = next((t for t in (run or {}).get("tried", []) if t["voice"] == pick["voice"] and not t["style"]), None)
            options.append(("Pick, no cue", pick["voice"], "", bare["fit"] if bare else None))
        cue = heard_core((run or {}).get("cue", ""))
        if cue and cue not in pick["style"]:
            with_cue = next((t for t in run["tried"] if cue in t["style"]), None)
            if with_cue:
                options.append(("Heard cue", with_cue["voice"], with_cue["style"], with_cue["fit"]))
        if run:
            other = next((t for t in run["tried"] if t["voice"] != pick["voice"]), None)
            if other:
                options.append(("Next best", other["voice"], other["style"], other["fit"]))
        for n, (label, voice, style, f) in enumerate(options):
            path, _ = speak(world, id, voice, style, 1)
            shutil.copy(path, d / f"{n}.mp3")
            grown = " (grown-up)" if age_of(voice) == "middle_aged" else ""
            rows.append((label, f"{name_of(voice)}{grown}" + (f" · [{style}]" if style else ""), f, f"{id}/{n}.mp3"))
        fit_value = pick.get("fit") or 0
        body = "".join(
            f"<div class=row><b>{html.escape(label)}</b><span>{html.escape(what)}"
            + (f" <span class=num>fit {f:.2f}</span>" if f is not None else "")
            + f"</span><audio controls preload=none src='{html.escape(src_)}'></audio></div>"
            for label, what, f, src_ in rows
        )
        flag = " <span class=low>low fit</span>" if fit_value < 0.15 else ""
        sections.append(
            f"<section id='{id}' data-fit='{fit_value}'><h2>{id}{flag}</h2>"
            f"<p class=line>{html.escape(source['ja'].replace(chr(10), ''))}</p>"
            + (
                f"<p class=heard>Heard as {html.escape(heard[id]['age'])}: {html.escape(heard[id]['description'])}</p>"
                if id in heard else ""
            )
            + body
            +
            "<div class=verdict><button data-v=ok>OK</button><button data-v=change>Change</button>"
            "<input placeholder='Note (which option, or what to change)'></div></section>"
        )
    (out / "index.html").write_text(
        f"<!doctype html><meta charset=utf-8><title>Character voices</title><style>{PAGE_STYLE}</style>"
        "<h1>Character voices on ElevenLabs</h1>"
        "<p>Each character's wiki clip, then their pick: a free library voice on eleven_v4 saying the same line, "
        "with the cue an audio model wrote from listening to the clip, unless the cue pulled it away. Fit is speaker similarity less pitch, range and brightness gaps; "
        "under 0.15 is flagged. Verdicts are kept in this browser; Copy gives them as JSON to paste back.</p>"
        "<div class=bar><select id=sort><option value=id>A to Z</option><option value=fit>Lowest fit first</option></select>"
        "<button id=copy>Copy verdicts</button><span id=count class=num></span></div>"
        f"<main>{''.join(sections)}</main><script>{PAGE_SCRIPT}</script>"
    )
    print(f"{len(sections)} characters → {out / 'index.html'}")


_LIBRARY: dict = {}


def voice_info(voice: str) -> dict:
    if not _LIBRARY:
        _LIBRARY.update({v["voice_id"]: v for v in json.loads((EL / "library.json").read_text())})
    return _LIBRARY.get(voice, {})


def name_of(voice: str) -> str:
    return voice_info(voice).get("name", voice)


def age_of(voice: str) -> str:
    return voice_info(voice).get("age", "")


def assign(plan: Path, worlds: list[Path]) -> None:
    """Writes each pick of `plan` ({id: {voice, name, style?}}) into `voice/voice.json`:
    `voices.elevenlabs` and `style`, keeping the rest."""
    picks = json.loads(plan.read_text())
    for world in worlds:
        n = 0
        for id, pick in picks.items():
            dir = world / "workspaces" / id
            if not dir.exists():
                continue
            file = dir / "voice" / "voice.json"
            file.parent.mkdir(exist_ok=True)
            current = json.loads(file.read_text()) if file.exists() else {}
            current.setdefault("voices", {})["elevenlabs"] = {
                "id": pick["voice"], "name": pick["name"], "source": "preset",
            }
            if pick.get("style"):
                current["style"] = pick["style"]
            else:
                current.pop("style", None)
            ordered = {k: current[k] for k in ("style", "recording", "voices") if k in current}
            file.write_text(json.dumps(ordered, ensure_ascii=False, indent=2) + "\n")
            n += 1
        print(f"{world}: {n} voices")


if __name__ == "__main__":
    command, *args = sys.argv[1:] or [""]
    if command == "library":
        library()
    elif command == "embed" and len(args) == 1:
        embed(Path(args[0]).resolve())
    elif command == "auto" and len(args) >= 1:
        world = Path(args[0]).resolve()
        ids = args[1:] or sorted(
            json.loads((world / "art-sources" / "voices" / "voices.json").read_text())["voices"]
        )
        auto(world, ids)
    elif command == "steer" and len(args) >= 1:
        steer(Path(args[0]).resolve(), args[1:])
    elif command == "rescore" and len(args) == 1:
        rescore(Path(args[0]).resolve())
    elif command == "page" and len(args) == 2:
        page(Path(args[0]).resolve(), Path(args[1]).resolve())
    elif command == "assign" and len(args) >= 2:
        assign(Path(args[0]).resolve(), [Path(w).resolve() for w in args[1:]])
    elif command == "try" and len(args) >= 3:
        tries(Path(args[0]).resolve(), args[1], args[2:])
    elif command == "match" and len(args) >= 2:
        match(Path(args[0]).resolve(), args[1:])
    else:
        sys.exit(__doc__)
