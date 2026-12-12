#!/usr/bin/env python3
"""Turn replay: send recorded brain turns to the world's model again, with one
thing changed, and keep every tool call the model makes.

A recorded turn is the first model call of a brain run, as the recorder kept it
(`.state/recorder/prompts/*.jsonl.gz`): system prompt, context messages, the
stimulus and the tools. The runner sends it, answers each tool call with the
simulator (`sim.py`: what Kazusa would return, worded by the `kazusa-results`
skill of --repo), and asks again until the model stops calling tools or
--steps model calls are spent. Nothing reaches a world.

A variant is a Python file that may define any of:
  system(text) -> text                 the system prompt
  tools(list) -> list                  tool schemas (OpenAI function format)
  messages(list, row) -> list          the context messages (role/content dicts)
  SAMPLER = {...}                      extra request fields (frequency_penalty, ...)
  prompt(text, row) -> text            the stimulus (row["set"] is the set row,
                                       so one recorded turn can carry several probes:
                                       give each set row its own "key")
  tool_result(name, args, state) -> str | None   overrides the simulator
  RULE = "gap" | "turn"                how a second activity choice is judged
                                       ("gap": main's 2-minute gap; "turn": one per run)
  WALK_KEEPS = True                    a walk over keeps its activity's full length
                                       (main: the lease ends at the door)
  REPO = "/path"                       whose skills word the results (else --repo)

Each output row is one sample: the set row, every call (name, arguments as sent,
result), the closing text, token usage and how it ended.

Usage:
  replay.py SET.jsonl OUT.jsonl [--variant v.py] [--samples 2] [--steps 8]
            [--workers 8] [--world W] [--repo R] [--limit N] [--dry-run]
Key: VENICE_API_KEY in the environment, or --key-world W to read it from a lab
world's auth profiles (never printed or written).
"""
import argparse, concurrent.futures as cf, glob, gzip, importlib.util, json, os, subprocess, sys, threading, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sim  # noqa: E402

V6_WORLD = "/Users/f1yingbanana/Documents/GitHub/kazusa/apps/kazusa/old-worlds/world-v6-2026-12-06"
REPO = os.path.abspath(os.path.join(HERE, "../../../.."))
BASE = os.environ.get("REPLAY_BASE", "https://api.venice.ai/api/v1")
MODEL = os.environ.get("REPLAY_MODEL", "google-gemma-4-31b-it")
EFFORT = os.environ.get("REPLAY_EFFORT", "low")


def load_rows(world, run_ids):
    want, found = set(run_ids), {}
    index = os.path.join(world, ".state/recorder/prompts")
    for f in sorted(glob.glob(os.path.join(index, "*.jsonl.gz"))):
        with gzip.open(f, "rt") as fh:
            for line in fh:
                head = line[:400]
                if not any(r in head for r in want - found.keys()) and '"runId"' in head:
                    # runId sits near the start of every line
                    continue
                r = json.loads(line)
                if r.get("runId") in want and r["runId"] not in found:
                    found[r["runId"]] = r
                if len(found) == len(want):
                    return found
    return found


def system_text(world, sha):
    with gzip.open(os.path.join(world, f".state/recorder/prompts/system/{sha}.txt.gz"), "rt") as f:
        return f.read()


def text_of(content):
    if isinstance(content, str):
        return content
    return "\n".join(p.get("text", "") for p in content or [] if isinstance(p, dict) and p.get("type") == "text")


def to_openai(messages):
    out = []
    for m in messages:
        role = m.get("role")
        if role == "user":
            out.append({"role": "user", "content": text_of(m.get("content"))})
        elif role == "assistant":
            parts = m.get("content") or []
            calls = [p for p in parts if isinstance(p, dict) and p.get("type") == "toolCall"]
            msg = {"role": "assistant", "content": text_of(parts) or None}
            if calls:
                msg["tool_calls"] = [{"id": c["id"], "type": "function", "function": {
                    "name": c["name"], "arguments": json.dumps(c.get("arguments") or {})}} for c in calls]
            out.append(msg)
        elif role == "toolResult":
            out.append({"role": "tool", "tool_call_id": m.get("toolCallId"), "content": text_of(m.get("content"))})
    return out


def load_variant(path):
    if not path:
        return None
    spec = importlib.util.spec_from_file_location("variant", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def build(world, row, variant):
    system = system_text(world, row["system"])
    history = to_openai(row.get("historyMessages") or [])
    prompt = row.get("prompt") or ""
    tools = [{"type": "function", "function": {"name": t["name"], "description": t.get("description", ""),
                                               "parameters": t.get("parameters") or {"type": "object"}}}
             for t in row.get("tools") or []]
    if variant is not None:
        if hasattr(variant, "system"):
            system = variant.system(system)
        if hasattr(variant, "messages"):
            history = variant.messages(history, row)
        if hasattr(variant, "prompt"):
            prompt = variant.prompt(prompt, row)
        if hasattr(variant, "tools"):
            tools = variant.tools(tools)
    msgs = [{"role": "system", "content": system}] + history + [{"role": "user", "content": prompt}]
    return msgs, tools


def call(key, msgs, tools, max_tokens, sampler=None):
    body = {"model": MODEL, "messages": msgs, "max_tokens": max_tokens, "reasoning_effort": EFFORT, **(sampler or {})}
    if tools:
        body["tools"], body["tool_choice"] = tools, "auto"
    data = json.dumps(body).encode()
    err = None
    for attempt in range(6):
        try:
            req = urllib.request.Request(BASE + "/chat/completions", data,
                                         {"Authorization": "Bearer " + key, "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=240) as r:
                return json.load(r)
        except Exception as e:  # rate limits and timeouts: back off
            err = e
            time.sleep(4 * (attempt + 1))
    raise RuntimeError(f"model call failed: {err}")


def run_one(key, world, row, set_row, sample, variant, a):
    msgs, tools = build(world, {**row, "set": set_row}, variant)
    state = sim.new_state(row, rule=getattr(variant, "RULE", "gap"),
                          repo=getattr(variant, "REPO", None) or a.repo,
                          walk_keeps=getattr(variant, "WALK_KEEPS", False))
    usage = {"prompt": 0, "output": 0}
    sampler = getattr(variant, "SAMPLER", None) or {}
    calls, closing, ended = [], None, "steps"
    for step in range(1, a.steps + 1):
        r = call(key, msgs, tools, a.max_tokens, sampler)
        u = r.get("usage") or {}
        usage["prompt"] += u.get("prompt_tokens", 0)
        usage["output"] += u.get("completion_tokens", 0)
        msg = (r.get("choices") or [{}])[0].get("message") or {}
        keep = {"role": "assistant", "content": msg.get("content")}
        if msg.get("tool_calls"):
            keep["tool_calls"] = msg["tool_calls"]
        msgs.append(keep)
        if not msg.get("tool_calls"):
            closing, ended = msg.get("content"), "stopped"
            break
        for tc in msg["tool_calls"]:
            fn = tc.get("function") or {}
            raw = fn.get("arguments") or "{}"
            try:
                args = json.loads(raw)
            except ValueError:
                args = None
            result = None
            if variant is not None and hasattr(variant, "tool_result"):
                result = variant.tool_result(fn.get("name"), args, state)
            if result is None:
                result = sim.result(fn.get("name"), args, state)
            calls.append({"step": step, "name": fn.get("name"), "args": args if args is not None else raw,
                          "result": result, "sim": state["now"]})
            msgs.append({"role": "tool", "tool_call_id": tc.get("id"), "content": result})
        if state.get("over"):
            ended = "over"
            break
    return {**set_row, "sample": sample, "variant": a.variant_name, "calls": calls, "closing": closing,
            "ended": ended, "steps": step, "usage": usage,
            "model": sampler.get("model", MODEL), "effort": sampler.get("reasoning_effort", EFFORT)}


def key_from(world, repo):
    script = os.path.join(HERE, "provider-key.mjs")
    env = {**os.environ, "OPENCLAW_STATE_DIR": os.path.join(world, ".state"), "KAZUSA_REPO": repo}
    return subprocess.run(["node", script, "venice"], cwd=world, env=env, capture_output=True,
                          text=True, check=True).stdout.strip()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("set")
    ap.add_argument("out")
    ap.add_argument("--variant")
    ap.add_argument("--samples", type=int, default=2)
    ap.add_argument("--steps", type=int, default=8)
    ap.add_argument("--max-tokens", type=int, default=4000)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--world", default=V6_WORLD)
    ap.add_argument("--repo", default=REPO, help="whose kazusa-results words the simulator's results")
    ap.add_argument("--key-world", help="a lab world to read the Venice key from")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    variant = load_variant(a.variant)
    a.variant_name = os.path.splitext(os.path.basename(a.variant))[0] if a.variant else "recorded"
    set_rows = [json.loads(l) for l in open(a.set)]
    if a.limit:
        set_rows = set_rows[: a.limit]
    rows = load_rows(a.world, [s["runId"] for s in set_rows])
    missing = [s["runId"] for s in set_rows if s["runId"] not in rows]
    if missing:
        print(f"{len(missing)} runs have no recorded prompt; skipped", file=sys.stderr)
    done = set()
    if os.path.exists(a.out):
        for l in open(a.out):
            r = json.loads(l)
            done.add((r.get("key", r["runId"]), r["sample"]))
    jobs = [(s, k) for s in set_rows if s["runId"] in rows for k in range(a.samples) if (s.get("key", s["runId"]), k) not in done]
    if a.dry_run:
        sizes = [len(json.dumps(build(a.world, {**rows[s["runId"]], "set": s}, variant))) for s, _ in jobs]
        print(f"{len(jobs)} samples; request chars mean {sum(sizes) / max(1, len(sizes)):.0f}; "
              f"~{sum(sizes) / 4 / 1e6:.2f}M prompt tokens for the first calls")
        msgs, tools = build(a.world, {**rows[jobs[0][0]["runId"]], "set": jobs[0][0]}, variant)
        print(msgs[-1]["content"][:1500])
        return
    key = os.environ.get("VENICE_API_KEY") or (a.key_world and key_from(a.key_world, a.repo))
    if not key:
        sys.exit("No key: set VENICE_API_KEY or pass --key-world")
    lock = threading.Lock()
    t0, total = time.time(), {"prompt": 0, "output": 0}
    with open(a.out, "a") as fo, cf.ThreadPoolExecutor(a.workers) as ex:
        futs = {ex.submit(run_one, key, a.world, rows[s["runId"]], s, k, variant, a): (s, k) for s, k in jobs}
        for n, f in enumerate(cf.as_completed(futs), 1):
            s, k = futs[f]
            try:
                r = f.result()
            except Exception as e:
                print(f"fail {s['runId'][:12]} #{k}: {e}", file=sys.stderr)
                continue
            for x in total:
                total[x] += r["usage"][x]
            with lock:
                fo.write(json.dumps(r, ensure_ascii=False) + "\n")
                fo.flush()
            if n % 20 == 0 or n == len(jobs):
                print(f"{n}/{len(jobs)} in {time.time() - t0:.0f}s; tokens in {total['prompt'] / 1e6:.2f}M "
                      f"out {total['output'] / 1e6:.2f}M", file=sys.stderr)


if __name__ == "__main__":
    main()
