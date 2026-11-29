# Roleplay-first native prompt evaluation

The current implementation uses the normal OpenClaw/NakedClaw brain channel,
model runner and tool execution. Kazusa owns the character system prompt and
uses the original native tools, including `talk` and `send_message`.

## Current native checks

- `node scripts/testing/roleplay/native-smoke.mjs`: an isolated Gateway and
  loopback fake provider exercise actual persistence, delivery, activity and
  memory tools. Checks the full authored card in system text, authored memory
  first in context, a stable opening through continuations, native tool
  receipts, and absence of same-turn ledger echo.
- `node scripts/testing/roleplay/prepare-replays.mjs`: recover seven v2 fixtures
  read-only from the exported snapshots and canonical local transcript stores.
- `node scripts/testing/roleplay/prepare-requests.mjs`: render full prepared
  prompts locally after the fake Hibiki replay has captured the native schemas.
- `node scripts/testing/roleplay/replay.mjs --fake`: exercise all fixture worlds
  without external requests. Fake speech is only a routing check.
- `node scripts/testing/roleplay/replay.mjs --run --skip-complete`: send the
  prepared cases and native tool-loop continuations to the configured provider.
  This exports private context and requires authorization for that destination.
- `node scripts/testing/roleplay/summarize-replays.mjs`: decode raw SSE into
  `turns.json` and `turns.md`, retaining requested tools, native executed
  results, provider-returned reasoning and the original v2 trace beside the raw
  captures.

Use `--case ID` to select one case and `--port NUMBER` for its isolated Gateway.
New output is under `exports/roleplay-native-tools-replay/`, with synthetic
smoke evidence under `exports/roleplay-native-tools-smoke/`. The original v3
captures and their fixtures remain under `exports/roleplay-v3-evaluation/`.
Provider credentials are kept in memory; request captures omit authorization
headers. Test worlds are temporary and do not resume, abort, or change the
paused real Gateway.

The historical provider payloads were partially redacted. Replays use the
captured full card, MEMORY and scene, plus canonical chat/activity records
reconstructed as of capture time. They are not byte-identical old requests.
Personal wiki identity stubs support known-contact resolution; frozen retrieved
recollections are provided, but full historical private page stores are not
reconstructed. Historical activity leases are seeded on the first activity
execution to avoid creating an extra expired-lease wake. Peer agents are held by
synthetic players, so this is a single-character response test rather than a
multi-agent continuation. Score observed outputs as exploratory examples, not
statistical evidence of reduced drift.

## Earlier direct-provider experiment

The files `compare.mjs`, `prompt.mjs`, `roleplay-first.md` and their tests are
retained as the earlier November 17 direct-provider experiment. They do not
represent the implemented runtime or the seven v2 native replays.

### Original direct experiment notes

This is an isolated provider replay, not a change to the production Gateway. It
starts with the prompt we want the character to read and calls the configured
Isoquant model directly. OpenClaw cannot append a system footer, bootstrap
files, cache markers, room-event wrapper, or delivery instructions along this
path. Tools are sent as definitions and are never executed. The paused world is
not resumed or modified.

The editable instruction is `roleplay-first.md`. `prompt.mjs` projects captured
character facts and scenes into it. The projection removes source-file headings,
YAML frontmatter, private-knowledge annotations on the owner's own card,
OpenClaw markers, repeated procedural skills, the past tool-call digest, and the
old before-replying policy. Wikilinks become readable names. Faces and stickers
become textual descriptions. Existing body/mood values are placed first in the
scene, without guessing a feeling from a numeric need. Routing IDs and travel
options are retained in a separate tool-reference message. Ordinary Markdown
headings and dates remain to preserve readable structure and chronology.

Three frozen scenes are selected by physical line in the private local state-lab
HTTP capture `scripts/testing/state-lab/corpus/lab-2026-11-17.jsonl`:

- Line 5: Koyuki receives an apology for a broken promise.
- Line 9: Yuuka hears that a promise was kept.
- Line 44: Koyuki and Noa's breakfast banter.

These are full historical HTTP requests, not v2's redacted SQLite snapshots. The
original capture used GLM and a November 5 simulation clock. Both comparison
arms use the currently configured DeepSeek route and identical inference
parameters and full captured tools (14). No historical execution outcome is
presented as a new model result. The cleaned arm deliberately changes several
prompt features together; this is an initial quality test, not an ablation that
identifies which individual feature caused a difference.

Prepare the exact requests and readable prompt files locally:

```sh
node scripts/testing/roleplay/compare.mjs
```

Run two repetitions of each arm (12 independent first completions), after
approval to send the selected private scenes to the configured provider:

```sh
node scripts/testing/roleplay/compare.mjs --run --repeats 2
```

Output defaults to `exports/roleplay-first-test/`. Each arm has a request JSON
and a readable prompt. `manifest.json` records source, character, model, context
sizes and tool hashes. A live run writes responses and `wire-requests.jsonl`,
which captures the actual outgoing request bodies through undici diagnostics.
The authorization header and provider key are not logged. Calls have a
180-second timeout, concurrency two, and no automatic retries.

The corpus is private and ignored. A new source must preserve the selected scene
positions; name/layout checks fail rather than silently selecting other people.
The request builder rejects tool-loop continuations. It does not generate
fictional tool results to manufacture a whole turn. This experiment cannot prove
multi-day drift or live delivery behavior.
