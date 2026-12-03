#!/usr/bin/env python3
"""
Persona uniqueness, collapse and register metrics over a Kazusa world's chat,
for one sim-time window. Read-only on the message database.

Adapted from the literature (see README.md):
- who-said-it: leave-one-out nearest-centroid speaker attribution on line
  embeddings (top-1, top-5, mean rank percentile). Falls when voices merge.
- Vendi score (Friedman & Dieng 2023) of lines and of character centroids:
  the effective number of distinct lines / voices.
- effective rank and LID (MLE) of a fixed-size line sample: how many
  dimensions the population actually uses (Chameleon's Limit, 2604.24698).
- voice vs scene: cosine of same speaker across chats, of different speakers
  in the same chat, against different speakers in different chats. Raw
  cosine is meaningless alone (2609.33936); the differences are the signal.
- card fidelity: is a character's centroid closer to their own card's voice
  lines than to other cards'.
- echo (SPASM, 2604.09212): a line reusing a content 4-gram another speaker
  said in the same chat in the last 12 lines; contagion: 5-grams used by 3+
  speakers in 2+ chats.
- lexicon per 100 words: the DeepSeek-1017 slop families from chat-drift,
  plus v5 example leakage, shouting, hostility, agreement, apology.

Usage: persona_metrics.py --db messages.sqlite --cards <shared/wiki/characters>
  --sim-from ISO --sim-to ISO [--embed-env WORLD] --out file.json
"""
import argparse, hashlib, json, math, os, random, re, sqlite3, subprocess, sys
from collections import Counter, defaultdict
from datetime import datetime, timezone

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
from runs import OUT, ROOT

os.makedirs(OUT, exist_ok=True)
CACHE = os.path.join(OUT, "vectors.sqlite")

# ---------------------------------------------------------------- lexicon

SLOP = {
    "lamps": r"\b(?:lamp(?:s|light|post|posts)?|lanterns?|wicks?|gas ?light)\b",
    "times": r"\b(?:\d{1,2}:\d{2}|(?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|ninety|\d+) minutes?|quarter (?:past|to)|half past|o'clock|on the dot|on the hour)\b",
    "clerks": r"\b(?:clerks?|clerical|desk sergeants?|registrars?|bookkeep(?:er|ers|ing))\b",
    "ledgers": r"\b(?:ledgers?|logbooks?|log books?|dockets?|tally|tallies|tallied|receipts?|invoices?|columns?|entries|in the book|on the books?)\b",
    "counting": r"\b(?:count(?:s|ed|ing)?|recount(?:ed)?|(?:once|twice|three times|four times)|(?:first|second|third|fourth|fifth) (?:time|one|line|page))\b",
    "detective": r"\b(?:the case|on the case|on record|for the record|off the record|the particulars|duly|evidently|indeed|i daresay|daresay|whereupon|precinct|gumshoe|dame|the matter at hand|the facts|testimony|statements?|alibi|inquir(?:e|y|ies)|noted|filed|file it|the latter|the former|nevertheless|a good deal|mind you|quite so|so to speak|i should think)\b",
}
# Words and names from the examples the v5 tool descriptions and
# roleplay-conventions added (seeded-word check, as lamps/ledgers were).
EXAMPLES = r"\b(?:iced (?:coffee|latte|matcha)|coffee|latte|matcha|slimes?|slime girls?|rock ?stars?|guitars?|riffs?|ramen|caf[eé]s?|stray arrow|diamond sword|virgin|takeshi|alice|kenji|sara|space cadet|emergency ramen council|weirdest \w+ ever)\b"
REGISTER = {
    "examples": EXAMPLES,
    "hostile": r"\b(?:stupid|idiots?|moron(?:s|ic)?|shut up|whatever|ugh+|tch|tsk|hmph|annoying|pathetic|don'?t care|go away|leave me alone|get lost|useless|loser|dumb|scram|buzz off|none of your business|not my problem|so what|beat it|get out|irritating|tiresome|spare me)\b",
    "agree": r"\b(?:you'?re (?:so |totally |absolutely )?right|good point|fair point|fair enough|exactly|absolutely|of course|agreed|i agree|totally|definitely|great idea|sounds (?:good|great|perfect)|you got it|will do|understood)\b",
    "apology": r"\b(?:sorry|apologi[sz]e|apologies|my bad|forgive me)\b",
    # Stiff words the v4 prompts used, which v4's characters echoed (15281a64).
    "prompt_v4": r"\b(?:requests?|reports?|check-?ins?|awaiting|assignments?|answer(?:s|ing)? to|for the record|log(?:ged|ging)? (?:it|that|off)|for the log|status update)\b",
    # Phrases only the v5 prompts use.
    "prompt_v5": r"\b(?:wrapping up|wrap(?:ped)? up|unreplied|noteworthy|loose ends|gut (?:take|feeling)|weirdest \w+ ever|total disaster|so embarrassing)\b",
    "stammer": r"\b(\w)(?:\.\.\.|…)\1",
    "elongated": r"\b\w*([a-z])\1\1\w*\b",
}
ACRONYMS = {"SCHALE", "GSC", "ARONA", "OK", "TV", "PE", "AM", "PM", "HQ", "ID", "UI", "AI", "DIY", "FBI", "VIP", "RPG", "CEO", "SOS", "BGM", "NPC", "LOL", "OMG", "GPS", "RC", "DM", "UFO"}
SHOUT = re.compile(r"\b[A-Z]{3,}\b")
WORD = re.compile(r"[a-z]+(?:'[a-z]+)?")
STOP = set((
    "the and to a of in it is you that for on with i not at be this from but was have as are or if my we me so she he her his they them your out up all no just one what do can will an by there now when then into get go has had got its it's i'm don't that's you're we're "
    "our us am did does how oh okay ok yeah yes like here too about"
).split())
SYSTEM_ACTION = re.compile(r"^leaves, heading (?:toward|to|for)\b")
CRE = {k: re.compile(v, re.I) for k, v in {**SLOP, **REGISTER}.items()}


def tokenize(text):
    return WORD.findall(text.lower())


def grams(words, n):
    out = set()
    for i in range(len(words) - n + 1):
        g = words[i:i + n]
        if sum(1 for w in g if w not in STOP) >= 2:
            out.add(" ".join(g))
    return out


# ---------------------------------------------------------------- reading

def read_lines(db_path, sim_to):
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    rows = db.execute(
        "SELECT m.sequence, c.chat_id, m.sender, m.sender_name, m.timestamp, m.created_at, m.body "
        "FROM messages m JOIN chats c ON c.n = m.chat WHERE m.timestamp < ? ORDER BY m.timestamp, m.sequence",
        (sim_to,),
    ).fetchall()
    db.close()
    out = []
    for seq, chat, sender, name, ts, ca, body in rows:
        try:
            b = json.loads(body)
        except Exception:
            continue
        p = b.get("params") or {}
        typ = p.get("type") or "speech"
        text = p.get("text") if isinstance(p.get("text"), str) else ""
        text = text.strip()
        guest = bool(re.match(r"^(?:guest:|user:)", sender))
        if not text or typ == "sticker" or b.get("byPlayer"):
            continue
        if sender == "arona":
            continue
        if typ == "action" and SYSTEM_ACTION.match(text):
            continue
        out.append(dict(seq=seq, chat=chat, sender=sender, name=name, sim=ts, real=ca,
                        type=typ, text=text, guest=guest,
                        audience=len(b.get("audience") or [])))
    return out


def card_lines(cards_dir, cid):
    f = os.path.join(cards_dir, f"{cid}.md")
    if not os.path.exists(f):
        return []
    page = open(f, encoding="utf8").read()
    m = re.search(r"^## (?:voice examples|speaking style)[^\n]*\n", page, re.I | re.M)
    if not m:
        return []
    rest = page[m.end():]
    end = re.search(r"^## ", rest, re.M)
    rest = rest[: end.start()] if end else rest
    return [l[1:].strip() for l in rest.split("\n") if l.startswith(">") and len(l) > 3]


# ---------------------------------------------------------------- embeddings

def sha(t):
    return hashlib.sha1(t.encode()).hexdigest()


def embed(texts, world):
    texts = list(dict.fromkeys(texts))
    db = sqlite3.connect(CACHE)
    db.execute("CREATE TABLE IF NOT EXISTS vectors (hash TEXT PRIMARY KEY, vec BLOB)")
    have = {}
    hashes = [sha(t) for t in texts]
    for i in range(0, len(hashes), 900):
        chunk = hashes[i:i + 900]
        q = "SELECT hash, vec FROM vectors WHERE hash IN (%s)" % ",".join("?" * len(chunk))
        for h, v in db.execute(q, chunk):
            have[h] = v
    missing = [t for t, h in zip(texts, hashes) if h not in have]
    db.close()
    if missing:
        tmp = os.path.join(OUT, f".pending-{os.getpid()}.json")
        json.dump(missing, open(tmp, "w"))
        env = dict(os.environ, OPENCLAW_STATE_DIR=os.path.join(world, ".state"),
                   OPENCLAW_CONFIG_PATH=os.path.join(world, "openclaw.json"))
        r = subprocess.run(["node", os.path.join(HERE, "embed.mjs"), tmp, CACHE], cwd=world,
                           env=env, capture_output=True, text=True)
        if r.returncode:
            raise SystemExit("embed failed: " + r.stderr[-2000:])
        os.remove(tmp)
        return embed(texts, world)
    return {t: np.frombuffer(have[h], dtype=np.float32) for t, h in zip(texts, hashes)}


def unit(M):
    return M / np.linalg.norm(M, axis=1, keepdims=True).clip(1e-9)


def vendi(X):
    """Vendi score (q=1) with the cosine kernel on unit rows."""
    n = len(X)
    if n < 2:
        return float(n)
    K = X @ X.T / n
    w = np.linalg.eigvalsh(K)
    w = w[w > 1e-12]
    return float(np.exp(-(w * np.log(w)).sum()))


def eff_rank(X):
    Xc = X - X.mean(0)
    s = np.linalg.svd(Xc, compute_uv=False)
    p = s / s.sum()
    p = p[p > 1e-12]
    return float(np.exp(-(p * np.log(p)).sum()))


def lid_mle(X, k=20):
    D = 1 - X @ X.T
    D = np.sqrt(np.clip(2 * D, 0, None))
    np.fill_diagonal(D, np.inf)
    s = np.sort(D, axis=1)[:, :k]
    s = np.clip(s, 1e-9, None)
    l = -1 / (np.log(s[:, :-1] / s[:, -1:]).mean(1))
    return float(np.median(l))


def spread(items, n):
    if len(items) <= n:
        return list(items)
    return [items[round((i + 1) * len(items) / n) - 1] for i in range(n)]


# ---------------------------------------------------------------- measure

def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%a %m-%d %H:%M")


def measure(lines, sim_from, sim_to, cards_dir, world, per_speaker=24, min_lines=8,
            sample_n=400, seed=7):
    rng = random.Random(seed)
    # Self-repetition and echo need history before the window.
    own = defaultdict(set)
    recent = defaultdict(list)  # chat -> [(sender, 4grams)]
    for l in lines:
        words = tokenize(l["text"])
        l["words"] = len(words)
        g5 = grams(words, 5)
        g4 = grams(words, 4)
        l["g5"] = g5
        l["self_rep"] = bool(g5 & own[l["sender"]])
        l["echo"] = any(s != l["sender"] and (g4 & g) for s, g in recent[l["chat"]][-12:]) if not l["guest"] else False
        l["multi"] = any(s != l["sender"] for s, _ in recent[l["chat"]][-12:])
        own[l["sender"]] |= g5
        recent[l["chat"]].append((l["sender"], g4))
    win = [l for l in lines if sim_from <= l["sim"] < sim_to and not l["guest"]]
    res = {"window": [iso(sim_from), iso(sim_to)], "lines": len(win),
           "speakers": len({l["sender"] for l in win})}
    if not win:
        return res
    words = sum(l["words"] for l in win)
    res["words_per_line"] = round(words / len(win), 1)
    res["action_share"] = round(sum(l["type"] == "action" for l in win) / len(win) * 100, 1)
    # Physical actions sent through a phone chat (direct/group), where nobody
    # can see them: in-person conduct leaking into texting.
    phone = [l for l in win if l["chat"].startswith(("direct:", "group:"))]
    res["phone_action_pct"] = round(sum(l["type"] == "action" or l["text"].startswith("*") for l in phone) / max(len(phone), 1) * 100, 1)
    res["phone_share"] = round(len(phone) / len(win) * 100, 1)
    # Said aloud with nobody else in the conversation: talking to themselves
    # (`speak` with no one named and no conversation, from 2026-12-02).
    aloud = [l for l in win if l["chat"].startswith("huddle:")]
    res["self_talk_pct"] = round(sum(l["audience"] == 1 for l in aloud) / max(len(aloud), 1) * 100, 1)
    lex = Counter()
    for l in win:
        for k, r in CRE.items():
            lex[k] += len(r.findall(l["text"]))
        lex["shout"] += sum(1 for w in SHOUT.findall(l["text"]) if w not in ACRONYMS)
        lex["exclaim2"] += l["text"].count("!!")
    res["per100w"] = {k: round(v / max(words, 1) * 100, 3) for k, v in lex.items()}
    res["per100w"]["slop"] = round(sum(lex[k] for k in SLOP) / max(words, 1) * 100, 3)
    res["self_repeat_pct"] = round(sum(l["self_rep"] for l in win) / len(win) * 100, 1)
    multi = [l for l in win if l["multi"]]
    res["echo_pct"] = round(sum(l["echo"] for l in multi) / max(len(multi), 1) * 100, 1)
    # Contagion: phrases several characters use in several chats this window.
    users = defaultdict(set)
    chats = defaultdict(set)
    for l in win:
        for g in l["g5"]:
            users[g].add(l["sender"])
            chats[g].add(l["chat"])
    cont = sorted(((len(users[g]), g) for g in users if len(users[g]) >= 3 and len(chats[g]) >= 2), reverse=True)
    res["contagion_phrases"] = len(cont)
    res["contagion_top"] = [f"{g} ({n})" for n, g in cont[:10]]

    # ---- embeddings: speech lines of 4+ words, balanced per speaker
    by = defaultdict(list)
    for l in win:
        if l["type"] == "speech" and l["words"] >= 4:
            by[l["sender"]].append(l)
    speakers = sorted(s for s, ls in by.items() if len(ls) >= min_lines)
    res["emb_speakers"] = len(speakers)
    per = {s: spread(by[s], per_speaker) for s in speakers}
    cardl = {s: card_lines(cards_dir, s) for s in speakers}
    texts = [l["text"] for s in speakers for l in per[s]] + [t for s in speakers for t in cardl[s]]
    if len(speakers) < 3:
        return res
    vec = embed(texts, world)
    X, who, chat = [], [], []
    for s in speakers:
        for l in per[s]:
            X.append(vec[l["text"]]); who.append(s); chat.append(l["chat"])
    X = unit(np.array(X, dtype=np.float64))
    who = np.array(who); chat = np.array(chat)
    sp = {s: i for i, s in enumerate(speakers)}
    idx = np.array([sp[w] for w in who])
    N = len(speakers)
    sums = np.zeros((N, X.shape[1])); cnt = np.zeros(N)
    np.add.at(sums, idx, X); np.add.at(cnt, idx, 1)
    # Leave-one-out centroids.
    ranks = []
    for i in range(len(X)):
        C = sums.copy(); n = cnt.copy()
        C[idx[i]] -= X[i]; n[idx[i]] -= 1
        C = unit(C / n[:, None])
        sims = C @ X[i]
        ranks.append(int((sims > sims[idx[i]]).sum()) + 1)
    ranks = np.array(ranks)
    res["attr_top1"] = round(float((ranks == 1).mean()) * 100, 1)
    res["attr_top5"] = round(float((ranks <= 5).mean()) * 100, 1)
    res["attr_rankpct"] = round(float((1 - (ranks - 1) / max(N - 1, 1)).mean()) * 100, 1)
    res["attr_chance_top1"] = round(100 / N, 1)
    # Fixed-N attribution (20 random speakers, averaged): comparable across windows.
    if N >= 20:
        accs = []
        for r in range(10):
            pick = set(rng.sample(range(N), 20))
            m = np.array([j in pick for j in idx])
            Xs, ids = X[m], idx[m]
            loc = {j: k for k, j in enumerate(sorted(pick))}
            li = np.array([loc[j] for j in ids])
            S = np.zeros((20, X.shape[1])); c = np.zeros(20)
            np.add.at(S, li, Xs); np.add.at(c, li, 1)
            hit = 0
            for i in range(len(Xs)):
                C = S.copy(); n = c.copy(); C[li[i]] -= Xs[i]; n[li[i]] -= 1
                hit += int(np.argmax(unit(C / n[:, None]) @ Xs[i]) == li[i])
            accs.append(hit / len(Xs))
        res["attr_top1_at20"] = round(float(np.mean(accs)) * 100, 1)
    cent = unit(sums / cnt[:, None])
    res["vendi_centroids"] = round(vendi(cent), 2)
    res["vendi_centroids_frac"] = round(vendi(cent) / N, 3)
    sub = X[rng.sample(range(len(X)), min(sample_n, len(X)))]
    res["vendi_lines_at400"] = round(vendi(sub), 1)
    res["eff_rank_at400"] = round(eff_rank(sub), 1)
    res["lid_at400"] = round(lid_mle(sub), 1)
    # Self-diversity: Vendi of each speaker's own 12 lines (12 = all distinct).
    selfv = {}
    for s in speakers:
        Xs = X[who == s]
        if len(Xs) >= 12:
            selfv[s] = vendi(Xs[np.linspace(0, len(Xs) - 1, 12).astype(int)])
    res["self_vendi_at12"] = round(float(np.mean(list(selfv.values()))), 2) if selfv else None
    # Voice vs scene.
    S = X @ X.T
    same_w = who[:, None] == who[None, :]
    same_c = chat[:, None] == chat[None, :]
    off = ~np.eye(len(X), dtype=bool)
    def mean(mask):
        v = S[mask & off]
        return float(v.mean()) if v.size else float("nan")
    sw_dc = mean(same_w & ~same_c)
    dw_sc = mean(~same_w & same_c)
    dw_dc = mean(~same_w & ~same_c)
    res["cos_same_speaker_other_chat"] = round(sw_dc, 3)
    res["cos_other_speaker_same_chat"] = round(dw_sc, 3)
    res["cos_other_speaker_other_chat"] = round(dw_dc, 3)
    res["voice_signal"] = round(sw_dc - dw_dc, 3)
    res["scene_pull"] = round(dw_sc - dw_dc, 3)
    # Card fidelity.
    have = [s for s in speakers if cardl[s]]
    if len(have) >= 5:
        Cc = unit(np.array([np.mean([vec[t] for t in cardl[s]], 0) for s in have]))
        Pc = cent[[sp[s] for s in have]]
        M = Pc @ Cc.T
        r = np.array([(M[i] > M[i, i]).sum() + 1 for i in range(len(have))])
        res["card_top1"] = round(float((r == 1).mean()) * 100, 1)
        res["card_top5"] = round(float((r <= 5).mean()) * 100, 1)
        res["card_rankpct"] = round(float((1 - (r - 1) / (len(have) - 1)).mean()) * 100, 1)
        res["card_margin"] = round(float(np.mean([M[i, i] - np.delete(M[i], i).mean() for i in range(len(have))])), 3)
        card_rank = {s: int(r[i]) for i, s in enumerate(have)}
    else:
        card_rank = {}
    # Per speaker.
    rows = []
    allby = defaultdict(list)
    for l in win:
        allby[l["sender"]].append(l)
    for s, ls in allby.items():
        w = sum(l["words"] for l in ls) or 1
        row = {"id": s, "lines": len(ls), "words": round(w / len(ls), 1),
               "self_rep": round(sum(l["self_rep"] for l in ls) / len(ls) * 100, 1),
               "echo": round(sum(l["echo"] for l in ls if l["multi"]) / max(1, sum(l["multi"] for l in ls)) * 100, 1)}
        for k in ("hostile", "examples", "agree", "apology"):
            row[k] = round(sum(len(CRE[k].findall(l["text"])) for l in ls) / w * 100, 2)
        row["shout"] = round(sum(sum(1 for x in SHOUT.findall(l["text"]) if x not in ACRONYMS) for l in ls) / w * 100, 2)
        row["slop"] = round(sum(len(CRE[k].findall(l["text"])) for l in ls for k in SLOP) / w * 100, 2)
        if s in sp:
            m = idx == sp[s]
            row["attr_top1"] = round(float((ranks[m] == 1).mean()) * 100, 1)
            row["self_vendi"] = round(selfv[s], 2) if s in selfv else None
            row["card_rank"] = card_rank.get(s)
        rows.append(row)
    rows.sort(key=lambda r: -r["lines"])
    res["speakers_table"] = rows
    return res


def parse_ms(v):
    if re.fullmatch(r"\d+", v):
        return int(v)
    return int(datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp() * 1000)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--db", required=True)
    ap.add_argument("--cards", required=True)
    ap.add_argument("--sim-from", required=True)
    ap.add_argument("--sim-to", required=True)
    ap.add_argument("--embed-env", default=os.path.join(ROOT, "apps/kazusa/world"),
                    help="a world whose openai key embeds the lines")
    ap.add_argument("--only", help="JSON list of speaker ids to keep")
    ap.add_argument("--out")
    a = ap.parse_args()
    f, t = parse_ms(a.sim_from), parse_ms(a.sim_to)
    lines = read_lines(a.db, t)
    if a.only:
        keep = set(json.load(open(a.only)))
        lines = [l for l in lines if l["sender"] in keep or l["guest"]]
    res = measure(lines, f, t, a.cards, a.embed_env)
    js = json.dumps(res, indent=1, ensure_ascii=False)
    if a.out:
        open(a.out, "w").write(js + "\n")
    else:
        print(js)


if __name__ == "__main__":
    main()
