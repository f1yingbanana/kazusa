# Character Context Engine

Perception is a separate in-process attention gate using the Decision Model API,
not a second generative session or a context-engine profile. Its steering
transport still needs a supported host entry point. See
[Perception](perception.md).

Implemented in `plugins/kazusa/src/context-engine/`, registered through native
`api.registerContextEngine("kazusa", ...)`, selected by
`plugins.slots.contextEngine: "kazusa"`. It assembles context; it does not route
stimuli or own brain admission. See [Perception](perception.md).

## Roleplay-first world brains (current)

See the [chat context migration checklist](chat-context-migration.md) for the
planned replacement of broad verbatim chat history.

World-character brain turns with a wiki card return a complete
`AssembleResult.systemPrompt`. NakedClaw advertises `owned-system-prompt` and
preserves it at the native model boundary: no host system boilerplate, late
model identity, generic inbound metadata or automatic timezone stamps. The old
`host-prompt.ts` regex handler is removed. The per-run prompt policy keeps native
composition and fallback for cardless brain turns, with the host clock
suppressed. Card-backed characters, including the system agent, require owned
assembly.
The host leaves space for the replacement system text, and Kazusa charges it
once when packing the prompt.

The system text contains the stable `roleplay-conventions` skill and the full
authored character wiki page. For the system agent it also includes authored
operator guidance from the workspace `SOUL.md`. The first context message
contains the full authored `MEMORY.md`, including its dated plans. Only
wiki-link markup is replaced with resolved page names. Frontmatter, private sections, and custom
authored text stay in place. Character/world skill overrides still take
precedence over base defaults.

After `MEMORY.md`, assembly keeps the existing order: bounded historical
ledgers, state-selected task and in-person guidance, past-tool summaries,
transcript summaries, and the live situation before the current stimulus and
native assistant/tool-result exchange. Idle, deadline, chat, sighting, sleep
review, look-back, and steer inputs remain native brain-channel deliveries.
The channel allows `NO_REPLY`. Human CLI requests follow their own reply policy.

Kazusa freezes the whole scene at the first assembly of a run. This includes
the card, `MEMORY.md`, simulation time, activity, location, presence, desires,
states, inbox, recall, historical ledgers, and the selected skill text. The
opening context remains a record of what the character saw when the turn began.
Current actions and new stimuli arrive through native tool receipts and adopted
steers. A new run reads the resulting world state. A smaller continuation
budget may trim older records and past-tool summaries from the frozen source.
Each continuation keeps the most recent ledger start while those records fit.

NakedClaw supplies `assemble.runId` at turn start and omits it on the
tool-result continuation path. That later assembly uses the ID of the run
executing in the brain session, recorded by `model_call_started`. A steer can
register a separate delivery ID while it waits for the host to adopt it into
that same running turn. Picking the latest registered delivery would mistake
the waiting steer for a new run and reread history. Preferring the executing
run preserves its snapshot through the tool loop and any adopted steer.

World brains use the original native tool surface and addresses. `talk` manages
in-person huddles. `send_message` delivers spoken lines and phone texts. The
isolated synthetic Gateway check is `scripts/testing/roleplay/native-smoke.mjs`.

The sections below also describe the shared assembly and the admin prompt path.

## Memory layers and session convention

| Purpose                                      | Session key                           |
| -------------------------------------------- | ------------------------------------- |
| Single execution lane                        | `agent:<owner>:brain`                 |
| Task experiences and in-character monologues | `agent:<owner>:tasks`                 |
| Direct conversation                          | `agent:<owner>:chat:direct:<peer-id>` |
| Group conversation                           | `agent:<owner>:chat:group:<group-id>` |

IDs are stable lowercase `[a-z0-9][a-z0-9_-]*`, not display names. Use canonical
keys; do not guess ambiguous legacy `:chat:<id>` keys. Alice and Bob own
separate views of their dialogue; a group's stable ID is shared across its
members' private views. Only record events a character could perceive.

Outgoing chat records use `assistant`, incoming records `user`, including
messages sent by another LLM character. `send_message` owns these writes and
native `__openclaw` sender attribution, derived from the tool caller. See
[the messaging contract](messaging.md) for the exact metadata shape. Perception
and its claiming hook never write chat transcripts.

Every ledger message contains one text block with all readable content and media
summaries, so one native catalog text item equals one experience. All chat
authorship comes exclusively from `__openclaw` metadata projected as
`sender.identity.id`. Self requires that ID to match the owner; native role does
not establish authorship. Missing attribution is `unknown`, including outgoing
items whose metadata OpenClaw 2026.10.5 omits from the catalog. Body prefixes
and direct-chat keys never establish authorship. Task monologues already
represent thoughts; no `:thoughts` stream. Chat/task ledgers are not execution
sessions. `sessions_send` to a ledger would start an unwanted run. Perception
targets `:brain` when appropriate; inbound chat notifications enter through the
claiming hook after their producer has persisted the chat. OpenClaw 2026.10.5
ignores `session.mainKey`, so it cannot rename the default `main` session into
`brain`.

- A world-character brain reads identity from its World Wiki card and puts
  curated long-term `MEMORY.md` at the start of turn context. On the native
  bootstrap path, `characters/card.ts` supplies the World Wiki card in place
  of `IDENTITY.md` and drops `SOUL.md` for world characters.
- `memory/`: tool-recalled archive, not another eagerly loaded context stream.
  Native `/new` and `/reset` may load daily notes; we do not override that.
  Shared recall configuration lives under `memory.search`.
- Taskman's `tasks` keyed store: scheduling truth and the source of the pinned
  current-activity view. Inject type, description, start, check-in, and status;
  omit internal IDs and metadata. Null explicitly means no activity was chosen.
  Task history and monologues still come from the task ledger.
- The owner's personal wiki: retrieve relevant impressions using the pending
  perception, preserve recorded dates, and inject bounded whole cards as
  subjective recollections. No world-wiki or other-character private retrieval.
- The turn under way (`brainHistory`), and no past brain turns. With `prompt`
  set, `messages` holds only history from before this turn, and the host appends
  the turn itself after what `assemble` returns, on every model call. Without
  it, the turn is cut from `messages` at the last user message.

  Past turns are in the ledgers, which record settled actions. Replaying them
  was measured live on 2026-10-31: 66k tokens a call against 13k, and double
  sends in 18 of 24 runs against 3 of 24, since the model copies its recent tool
  calls. So past turns come back only as a **tool-call digest**
  (`tool-history.ts`): one line per call, arguments as a shape with no words
  said, and the outcome or error. It is what was missing: on the live world on
  2026-11-02, 414 of 1,626 `send_message` calls failed (169 named no chat, with
  a correct call earlier in the same session), and 59 of 221 `start_task` calls
  (invalid `afterwards`, a second activity). Budget: 600 tokens, 4,000 for the
  system agent; 0 turns it off. Not yet measured live: watch the double-send
  rate, since the digest still shows recent calls.

  The calls are the brain trace's: `readBrainTurns`
  (`perception/brain-trace.ts`) reads the brain transcript the host keeps, the
  same read the client's brain view uses, and the digest prints one line per
  tool call, each turn's under the sim time its prompt starts with (perception
  stamps every delivery; the transcript's own timestamps are the host's wall
  clock). The run under way is left out by its id (`currentBrainRun`, the
  delivery id the brain channel dispatches with, known before the run starts).
  Neither shortcut works: when the host passes `prompt`, `messages` is empty,
  and the first model call is assembled before the host writes the prompt, so
  the newest turn may be the last finished run (both seen live on 2026-11-03).

## Time convention

All Kazusa experience/chat **message timestamps are simulation milliseconds**.
Capture `clock.time()` when the event occurs and pass it as the native
`message.timestamp`. Task transitions/delays and `send_message` follow this
contract. Deferring admission must not change an event's occurrence time.

OpenClaw session `updatedAt`, transcript envelope creation time, and cron `at`
schedules remain wall-clock. Do not replace `Date.now()` globally or alter host
bookkeeping. Read the inner message timestamp, not the envelope timestamp. There
is no reliable conversion of old wall-clock messages using today's clock speed:
pauses, speed changes, and advances destroy that assumption. Existing
untimestamped records are omitted; old wall-clock records are not migrated or
silently retimed. A real migration requires historical clock mapping.

Native brain-run transcript timestamps remain operational host data; the
simulation timestamp contract applies to the character's experience/chat
ledgers, not a global rewrite of every OpenClaw-generated message.

At assembly, capture one simulation instant. Include only records with
`now - shortTermHours * 3_600_000 <= timestamp <= now`. Default is 16 simulated
hours, at least 1: a whole day of verbatim records cost 13-16k tokens a turn,
and characters copied its running bits (2026-11-13); 16 hours halved the tokens.
Pausing the world freezes this window; an explicit clock advance moves it.
Gateway downtime does not advance the saved simulation clock.

Each selected record displays its compact simulation timestamp in UTC format
`ddd YYYY-MM-DD HH:mm` (e.g. `Fri 2026-10-23 08:00`). Dropping ISO seconds, `T`,
and `Z` saves token budget across dozens of historical records. A start entry's
timestamp supplies the start time; its text supplies duration and deadline.
Delay text supplies the new deadline and remaining simulated minutes **at that
update**. Subtract elapsed simulation time to infer what remains now. A delay
extends the prior deadline; it is not a duration starting from the update.

A task can outlive the window or lose its ledger start to budget selection. The
pinned current-activity view independently preserves the current commitment. Its
check-in is a cue to reassess progress, not evidence of completion. A later
successful task-tool result supersedes the snapshot.

## Selection and token budgets

What each setting does and where it is stored: [Settings](#settings).

1. Parse the native assembly `params.sessionKey` for the owner and `:brain`
   suffix. This is the authoritative identity, including tool continuations. Do
   not consult `runtimeContext.sessionTarget` or its store path: the harness may
   omit it. Resolve the owner's store/workspace through native config helpers;
   other sessions receive no private ledger injection.
2. Discover only that owner's task/direct/group ledgers. Read native
   `readSessionTranscriptCatalogPage` pages (`limit: 200`, the host's page
   maximum) newest-first; there is no total history count cap. Follow opaque
   cursors, including across empty pages containing only omitted activity. Stop
   when a dated entry is older than the cutoff. This requires writers to append
   in nondecreasing simulation-time order; backdated imports require a different
   retrieval policy. The reader has no SQL timestamp-bound option. It returns
   ISO timestamps projected from native `message.timestamp`, not envelope
   creation times. Skip undated/invalid timestamps and future items. Retain
   native `SessionCatalogTranscriptItem` objects, keyed by session; reverse each
   stream into append order so equal-time records remain ordered.
3. Filter the simulated-time window. Keep visible text, including authored
   monologues; exclude tool internals, hidden reasoning, and `NO_REPLY`.
4. Budget the owned prompt for card-backed characters or the native memory
   addition for host-composed runs. Include `task-lifecycle` for missing or due
   activities and `task-interrupt` for ongoing ones. Simulation time leads the
   situation message.
   Reserve the pinned current-activity view, then recent whole brain turns and
   bounded whole personal-wiki impressions. Preserve tool pairs and recovery
   summaries. Fail clearly if mandatory additions do not fit; do not silently
   clip instructions. Host handling of assembly errors remains native.
5. Pool task and chat messages, newest-first. Include a whole record if it fits
   the remaining shared budget; otherwise skip it and try older records. Count
   session labels and timestamp/sender wrappers too. Accept the native catalog's
   display normalization/redaction and 6,000-character per-item clipping. Add no
   quotas or further message clipping, extra short-term cap, or busy-chat
   sampling.
6. Regroup selected records by session ID; display each group chronologically.
   This is recency-first packing, not a smallest-message-first knapsack that
   maximizes count at the expense of recent experience.

The engine calls OpenClaw's public `agent-core.estimateTokens` directly. It is a
character-weighted heuristic (including non-Latin text), not a downloaded
model-specific tokenizer. The installed 2026.10.5 runtime omits declarations for
this public export and the transcript runtime; narrowly scoped `.d.ts` shims
describe only the used surfaces and should go when upstream fixes them. Do not
import hashed internal bundles or copy their estimation algorithm.

The host's `tokenBudget` supplies the authoritative assembly budget and performs
final request admission, factoring in model context windows, completion
reserves, prompt overhead, and provider usage. Keep native
`agents.defaults.contextTokens`, `bootstrapMaxChars`, and
`bootstrapTotalMaxChars` for their respective limits. Kazusa caps a turn at
`maxContextTokens` ([Settings](#settings)) and partitions what is left of the
host's `tokenBudget` across mandatory system additions and the current activity,
what comes to mind, and the records. New tool results can grow the active turn
after initial assembly; this is not a hard per-request token guarantee.

## Settings

Every time a character thinks, Kazusa sends their model one request: who they
are, how they behave, where they are and what's on their mind, what happened to
them lately, and what just reached them. That request is their **context**. This
section explains what fills it and what the settings in **Settings → Context**
(and each character's **Memory and context** section) change.

### What a turn sends

In order, from what never changes to what changes every turn:

1. **Who they are**: their World Wiki page and stable roleplay conventions.
2. **What they carry forward**: full authored `MEMORY.md` and dated plans.
3. **What happened lately**: their records of the last while (everything they
   did, saw, said and were told), oldest first. New records join at the end.
4. **How to act now**: the guidance for this moment (choosing an activity, or
   being interrupted in one; being with someone in person).
5. **Their recent tool calls**, so they don't repeat a mistake.
6. **The situation**: the time, their activity, where they are, what comes to
   mind, how they feel, and who is waiting for a reply.
7. **What just happened**, the reason they're thinking now.

The order matters for cost. Model providers keep the start of a request they
have just seen and charge much less to read it again, but only up to the first
thing that changed. Kazusa keeps everything that is the same from turn to turn
at the front, so only the new end costs full price.

### The settings

They are grouped as on the page: the size of a turn, what a character remembers,
what comes to mind, and cost tuning.

#### Turn size: maximum context

The upper limit of one turn, everything included (default 64,000 tokens): their
identity files, rules and tools, what comes to mind, their memory, the
situation, and room for the reply. Models often allow far more (some a million
tokens), and a busy character's day can reach 100,000 tokens or more, so this is
what keeps a turn's cost in check. If the model's own limit is smaller, that one
applies.

**Use the model's whole window** removes the limit: a turn may then send
everything the model allows. A character's settings show what their model
allows. With memory also set to use all the room left, a busy character's turns
can grow very large, and so can their cost.

Everything else shares this limit. The parts with their own limits below take
what they need first, and memory gets the rest, unless you give it a limit of
its own.

#### What they remember

- **Memory window** (default 24 hours): how far back their records reach.
  Anything older is not in the turn, but they can still remember it when
  something reminds them (`recall`), or from what their nightly sleep wrote into
  their memory.
- **Use all the room left** (on by default): memory takes whatever the maximum
  leaves after everything else. Turn it off to set a **memory size** in tokens;
  a limit costs less per turn and makes them forget sooner.
- **Recent actions** (default 600 tokens): a short digest of their last tool
  calls, so they don't repeat a mistake.

##### Forgetting step and room to grow

These two, also under **What they remember**, decide how old memories are let
go. They keep the start of the request the same for as long as possible, so the
provider can keep reusing it:

- **Forgetting step** (default 4 hours): the records begin at a whole step of
  this many sim hours at or before the short-term limit (with 24 hours and a
  4-hour step, a character remembers 24 to 28 hours back). So the start moves
  once per step, not on every turn.
- **Room to grow** (default 75% kept): when the records outgrow their room, the
  oldest are dropped until they fill this share of it. The start then stays put
  while new records fill the rest, and only moves again when they outgrow it.

A bigger step and a smaller share keep more of each turn cached (cheaper,
faster), at the cost of a little less memory right after a trim. In a simulated
week at 64,000 to 128,000 tokens, the defaults moved the start about 5 times a
day instead of every waking hour, and cut the records the provider had to read
at full price by about two thirds.

#### What comes to mind

Brought up from their wiki and surroundings each turn, by what is going on:

- **Wiki memories** (default 8000 tokens): how much of what they know about the
  people, places and things in the moment comes to mind (the "On your mind" part
  of a turn), from their own wiki and what the World Wiki says they would know.
  The people and places lists below are counted on their own.
- **People they know** (default 20): the people most in their life, listed so
  they can reach them. "Most in their life" is what they have done together,
  recently and often (talking, texting), so a friend they talk to every day
  stays on the list and someone met once drifts off it.
- **Places** (default 16): their home, then places named in what just happened
  or in their plans, then the places they go to most; and, separately, as many
  of the places around them.

What brings memories up is what they notice: what was just said to them, who is
there, where they are. When an activity ends and nothing else is going on, they
think of what they just did and what they planned for today, so the end of class
brings up the friend they promised to meet. Of what comes up, the people and
places they know best come first.

Nothing is listed twice: someone in front of them, or already in what they
recall, isn't repeated among the people they know, and the same goes for places.
To start an activity somewhere, a character can name a place, or use their own
words for one they know; if the words could mean several, they are asked which.

### World and character settings

The world's settings apply to everyone. Any character can override any of them
(Customize in their inspector); each override is independent, and **Use world
default** puts it back. Settings are saved in the world's state, not in
OpenClaw's config file, so changing them never restarts anything; the next turn
uses them.

The plugin config in `openclaw.json` can set the starting values the world's
settings fall back to: under `plugins.entries.kazusa.config`, `contextEngine`
(`maxContextTokens`, `shortTermHours`, `ledgerMaxTokens`,
`toolHistoryMaxTokens`, `ledgerGridHours`, `ledgerTrimTo`), `memory`
(`maxTokens`, `rosterLimit`) and `location` (`listLimit`).

## State-selected skill resolution (SkillLoader)

`roleplay-conventions` belongs to the owned prompt for characters with a wiki
card, including the system agent. Brain turns select a task skill
from the current activity: missing or due means `task-lifecycle`, and ongoing
means `task-interrupt`. Selection does not depend on whether the host
supplies `run.prompt`, and incoming chat content never chooses system
instructions. Skills are full injected bodies, not a hint to read a file.

- **Only Kazusa's own skills**: the loader serves the engine's skills, rubrics
  and wording, nothing else; OpenClaw loads every skill characters can read.
  Each is `<place>/<name>/SKILL.md` in one of three places, the first found
  winning: the character's `<workspace>/skills`, the world's `shared/skills`
  (under the Gateway's cwd), Kazusa's `apps/kazusa/shared/skills` (beside the
  plugin's `rootDir`). No other OpenClaw tier, grouped layout or name
  normalization.
- **Frontmatter Parsing & Stripping**: Skills use standard YAML frontmatter
  delimited by `--- ... ---`. The loader parses frontmatter using the `yaml`
  library and strips it from the injected body so that the LLM receives only
  clean Markdown instructions.
- **Caching**: one process-wide cache of parsed files, shared by every
  registration, cleared by `clearSkillCaches()` when the skills watcher sees a
  change or ARONA runs `refresh_skills`.

## Chats awaiting a reply (the "phone glance")

The `### Current activity` situation message ends with
`### Chats awaiting your reply` when any exist: current chats where, within
`shortTermHours`, someone spoke after the character's own latest message **and
the brain was actually shown at least one of those messages**. Each line is
`- <address>: <sender id> at <sim time>` for the latest such message; the text
is already in the ledger history. Messaging computes the conversation tail from
its canonical store, not from catalog attribution (outgoing catalog records can
lack sender metadata), and keeps only messages the character has read, by their
read receipts (`markRead`): `IGNORE`d stimuli were never shown and waiting
(`DEFER`, delayed `WAKE`) ones are unread. In a text chat, showing one message
reads everything above it, as opening the chat would. This is how a character
notices a conversation they read but forgot to answer. The list is a reminder
that can be used when the character feels like replying.

## Records grouped by chat

"What you remember of the last while" keeps each chat, and `### tasks`, whole
under its address, never interleaved by time, and orders them by their latest
record, so the chat being talked in is usually last, beside the delivery whose
`(chat:...)` labels name it. Each group dates its first line and every new day;
a time shows only when the minute changes within the group (`ledgerRenderer`).

Why: interleaved by time, a busy character's 30k tokens of records scattered a
conversation through a day of every other chat, and the delivery showed only the
new lines. Live (2026-11-13, GLM-5.3-flash), characters kept restating demands
and plans they had made minutes earlier in the same conversation. The cache
holds: while one conversation goes on, it stays last and everything above it is
unchanged; a new record elsewhere moves that chat to the end, re-reading from
where it was.

## Transcript envelope & speaker attribution

The Context Engine packages selected experience records into a single synthetic
user message containing the stream groups directly (e.g. `### tasks`,
`### chat:direct:bob`). The roleplay guidance identifies older lines as
history. `kazusa-deliveries` supplies the record wording.

Stream keys are formatted via `formatSessionHeader(sessionKey)` by stripping
`agent:<id>:` (e.g. `agent:alice:tasks` becomes `tasks`,
`agent:alice:chat:direct:bob` becomes `chat:direct:bob`).

Each record inside a session group is formatted by `formatEnvelopeRecord`:

1. **Tasks Stream**: Output is `\n\n[<time>] <text>` (pure factual record, no
   speaker prefix).
2. **Chats of either native role**: Use `sender.identity.id`, projected from
   persisted `__openclaw.senderIdentity`, for direct and group chats. Render
   `(self)` only when that explicit ID matches the ledger owner; otherwise use
   the stable ID. Display labels are not identity.
3. **Missing attribution**: Output is `\n\n[unknown <time>] <text>`. Never infer
   identity from native role, text or the peer address. OpenClaw 2026.10.5 omits
   outgoing sender metadata from its catalog projection, so those entries remain
   unknown until a bounded native reader exposes it. See
   [messaging](messaging.md).

Records within each group are rendered in strict chronological order, even
though they were greedily selected in recency-first order to maximize the
preservation of newest experiences.

## Tier 3 memory guidance (`buildMemorySystemPromptAddition`)

`buildMemorySystemPromptAddition` from `openclaw/plugin-sdk/core` is included in
`systemPromptAddition`. It does **not** inject raw memory entries. Instead, it
injects procedural tool-use instructions for OpenClaw's native Tier 3 archival
retrieval tools (`memory_search`, `memory_get`). If these tools are not present
in `run.availableTools`, the helper evaluates to `undefined` and costs 0 tokens.

## Multi-media and visual perception architecture

OpenClaw supports native multi-media understanding (`tools.media`) and image
inspection (`view_image`). In Kazusa's multi-agent simulation, multi-media
operates under a **grounded semantic preflight + on-demand inspection** model:

1. **Context-Engine Informed Preflight**:
   - When an incoming chat or environmental stimulus contains multi-media (e.g.
     an image attachment `[attachment: id=<uuid> type=image/jpeg]`), the media
     understanding processor must receive the full context assembled by the
     Context Engine (current simulation time, participant identities, spatial
     location, and recent conversation thread).
   - Grounding the vision prompt in the agent's situation ensures semantic
     descriptions capture narrative-relevant details (e.g. "A map of Kivotos
     District 7 with a red marker on Abydos High" rather than generic OCR "A map
     with text").
2. **Text-Only Ledger Representation**:
   - The resulting semantic summary is stored directly in the recipient's
     `:chat:*` ledger as an inline block: `[Image: <description>]` along with
     the attachment identifier/file path, preserving any accompanying user text.
   - Raw image bytes/vision tokens are **never** injected into the character's
     `:brain` context during normal turn assembly. This saves ~1,600–2,000
     tokens per image and keeps context assembly within token budgets.
3. **On-Demand Re-Examination via `view_image`**:
   - If an agent or interlocutor later refers back to the image (e.g. "Wait,
     zoom in on that marker" or "Look at the image again!"), the agent's system
     prompt and available tools provide OpenClaw's canonical
     `view_image(path, prompt)` tool.
   - The agent invokes `view_image` with the cached image path and a specific
     query prompt to inspect the high-resolution image on demand, paying vision
     tokens only during active examination turns.

This is not yet implemented and is planned for future work.

## Tier 2 Social Salience and Eager Contact Roster

In addition to Tier 3 session stream tails (`:tasks`, `:chat:direct:*`,
`:chat:group:*`), the target context engine design incorporates Tier 2 social
salience:

1. **Eager Compact Contact Roster (Working Social Cache)**:
   - **Discovery**: Automatically identifies the most recent $K$ unique
     individuals (configurable via `contextEngine.contactRosterLimit`, default
     `20`) with whom the character has sent or received messages across their
     private direct and group ledgers, or had recorded encounters.
   - **Personal Wiki Resolution**: For each identified peer, looks up the
     subjective card at
     `workspaces/<agentId>/wiki/entities/characters/<peerId>.md`.
   - **Extraction**: Reads YAML frontmatter `name`, `peer_id`, `relation_type`,
     and the concise 1-line `summary` (e.g.,
     `"Music student at Oak Hill Dorm and fellow composer."`).
   - **Context Section**: Injects a compact, high-density roster into the
     prompt:
     ```markdown
     ### Known Contacts (Recent)

     - Bob Moreno (@bob, close_friend): Music student at Oak Hill Dorm.
       [chat:direct:bob]
     - Hifumi Ajitani (@hifumi, acquaintance): Trinity library committee member.
       [chat:direct:hifumi]
     - Sensei (@sensei, mentor): SCHALE Advisor who guides students across
       Kivotos. [chat:direct:sensei]
     ```
   - Contacts are characters, Sensei included (played or not); the operator,
     outside the world, is never one.
   - **Economics & Performance**: A 20-contact list costs only ~150 tokens. This
     completely eliminates the double-turn latency penalty of an agent calling
     `list_chats` or `wiki_search` before sending a message, avoids ID
     hallucinations, and stimulates spontaneous in-character outreach.
   - **Strict Epistemic Isolation**: Contacts are resolved exclusively from the
     agent's **Personal Wiki**, never the omniscient World Wiki
     (`shared/wiki/`), guaranteeing agents never leak awareness of strangers
     they have never met.

2. **Active Peer Impressions**:
   - For the active interlocutor in a 1-on-1 direct chat, the context engine
     eagerly injects their full `## Quick Impression` block (emotional
     sentiment, open conversational threads).
   - In group chats or crowded rooms, the engine calculates salience ($S =
     \text{affinity} + \text{familiarity} + \text{recency}$) and injects
     `## Quick Impression` for only the Top-3 members.
   - Full historical entries (`## Interaction Log`) remain lazy and are
     retrieved only on demand via agent wiki tools.

## Compaction and lifecycle

Windowing selects context without modifying stored history. Kazusa owns the
entire context lifecycle (`ownsCompaction: true`) and never delegates to an LLM
summary pass. World config also keeps
`agents.defaults.compaction.enabled: false` to disable optional host
maintenance. Assembly uses the native token budget and supplies the
authoritative prompt; the existing 24-hour ledger window may legitimately
produce an expensive request.

OpenClaw can still invoke `compact()` for reply preflight, manual `/compact` or
provider overflow recovery. Return
`{ ok: true, compacted: false, reason: "Nothing to compact: Kazusa selects context during assembly." }`.
The host recognizes "nothing to compact" as a benign skip, allowing preflight to
continue without a summary, transcript rewrite or fabricated token reduction. An
unexplained no-op reason can instead make required preflight fail. Provider
overflow is not repaired by summarizing the brain: fix the assembly or active
turn that exceeded its budget. Raw transcripts and separate task/chat ledgers
remain intact and keep growing on disk. Memory consolidation into `MEMORY.md` is
a separate future workflow, not a compaction side effect we rely on.

OpenClaw persists native agent transcripts, including each character's private
copies of canonical messages; the canonical messages themselves are in Kazusa's
message database. The context engine creates no additional database or mirror.
`ingest`/`commitTurn` have no side effects. Declare the native current-turn
fence and idempotent advancement contract; the host appends the pending turn
after assembled history. Never persist synthetic memory views back into the
source ledgers.

### A turn's builds

OpenClaw assembles before submitting the stimulus and can assemble again when
the tool exchange grows. For Kazusa's admitted turns it appends the pending
stimulus, tool calls, tool results, and adopted steers after the assembled
context. Kazusa keeps one prepared snapshot per character and reuses it when
the run ID matches. The model window is cached separately per character and
model. Continuations pack the snapshot against their own remaining budget.

Task and in-person guidance are selected once. A missing or due activity picks
`task-lifecycle`, an ongoing activity picks `task-interrupt`, and company adds
`in-person`. A task started or delayed by a tool, a deadline passing, or someone
arriving or leaving can change the choice on the next run. Within this run,
tool results and new stimuli carry those developments.

If a future evaluation shows that a steer needs extra context, send the relevant
changed items as a delta with the steer bundle. Keep the original snapshot in
place so the model can tell which facts came from the opening scene and which
arrived later.

## Skill expansion and future scope

Use `pluginSkillLoader` for names, not ad-hoc paths in routing code. Behavioral
prose belongs in shared skills. Native tool schemas remain tools, not
`kazusa:tool` prose substitutions. Never expand historical conversation markers.
Perception sends trusted task markers; classifier-generated summary text escapes
marker syntax before joining a trusted wake.

Perception compiles its own Decision Model inputs, including current task and
relevant stimuli. It does not use a second context-engine assembly branch. See
[Perception](perception.md) for admission and configuration.

No incognito feature or external chat adapters. Location, desires, grounded
media, social context, and read-receipt sampling remain future work. Keep
routing and stimulus production outside context assembly.

## SDK references

- [Context-engine contract](https://docs.openclaw.ai/concepts/context-engine)
- [Compaction configuration and recovery](https://docs.openclaw.ai/concepts/compaction)
- [Native memory layers](https://docs.openclaw.ai/concepts/memory)
- [Session runtime](https://docs.openclaw.ai/plugins/sdk-runtime/agent)
- [Media overview](https://docs.openclaw.ai/tools/media-overview)
- [Media understanding](https://docs.openclaw.ai/nodes/media-understanding)
- [Chat History RPC](https://docs.openclaw.ai/gateway/protocol/rpc-session-control)
