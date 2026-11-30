# Roleplay context and chat retrieval migration

Reduce the amount of old dialogue in character prompts. In v3, chat and activity
history made up 85% of Kikyou's prompt text. An eight-hour cutoff still retained
672 of 684 records for late Subaru. Compare shorter prompts on the same scenes
before attributing any change in character voice to retrieval.

Each numbered section below is one PR into `main`. Each PR states what it
changes and how it is accepted. Measure each PR on the conversation lab against
the commit before it, with the same scenes, models and judge rubric. Do not keep
the old assembly path behind a switch: the A/B baseline is the previous commit.

Perception's decision context (`decision-context.ts`) keeps its own short
history and is out of scope.

## 0. Prompt boundary (done, #107)

- [x] Kazusa supplies the roleplay system prompt. It renders the full authored
      wiki card and resolves wiki links to page names. NakedClaw suppresses host
      boilerplate, auto timestamps, and model identity text. Kazusa simulation
      time remains part of the scene.
- [x] Keep the original tool contracts, including `talk` for huddle membership
      and `send_message` for both in-person speech and phone texts. Use the
      existing addresses. The native host owns the tool loop.
- [x] Pin chat history for the admitted run. Current sends and their receipts
      belong to the pending exchange and appear in history on the next turn.

## 1. Replace the records with a small dialogue layer

The core experiment. The pooled 16-hour records of every chat and the task
ledger go away, replaced by three smaller sections. They ship together: cutting
the other chats without the inbox would hide open requests, and cutting the
records without the activity section would hide what the character did today.

- [x] **Order.** System text: `roleplay-conventions` and the full card (plus
      `SOUL.md` for the system agent, as now). Native schemas stay in the
      provider's tools field in deterministic order. Context messages:

      1. `MEMORY.md` with its dated plans (changes at sleep).
      2. Recent activities (below).
      3. Other chats (below).
      4. Active chat tail (below).
      5. Situation: time, place and presence, activity, feelings, states.
      6. On your mind (wiki recall; earlier episodes join it in §3).

      The tool-call digest goes away. NakedClaw then appends the stimulus, the
      native tool exchange and any adopted steers. Slow sections carry a stable
      stamp, not the current sim time, so they stay in the provider's cache.

- [x] **Guidance travels in the stimulus.** Perception already writes each
      delivery from skill text (check-ins, `before-replying`). It also inlines
      the guidance for why the character is woken: `task-lifecycle` for a
      check-in or no activity, `task-interrupt` for anything during an ongoing
      activity, and `in-person` when someone is here. It inserts the skill body,
      not a `[kazusa:skill=…]` marker for the engine to expand, so chat text has
      nothing to inject and the context engine reads no tags. A steer adopted
      mid-run carries only guidance the run does not already have. The context
      engine stops loading these skills. Retrieval already ignores everything in
      a delivery but its perceived lines.

- [x] **Recent activities.** Task-ledger records from the last 16 sim hours,
      with the start floored to the existing grid. Use a similar saw-tooth
      pattern as our existing chat history with 4 hour platform - so when it
      reaches 20 hrs we move the new starting point 4 hours forward.
- [x] **Other chats.** Replaces "Chats awaiting your reply". One row per chat:
      address, title, members, last sender and up to 50 tokens of the last line.
      A chat is listed if its last message is within 16 sim hours, or within 1
      hour when the character sent it. Newest first, capped at 8 rows. Only
      messages the character has read (receipts) show text. Unread ones show a
      count, so the inbox cannot bypass perception. Rows for the chats in the
      active tail are left out.
- [x] **Active chat tail.** From the canonical message database, which has
      stable ids, sequence, sender identity and receipts. The catalog does not
      have those. Scope: the chats that triggered the turn, plus the huddle the
      character is in. Idle and deadline wakes outside a huddle get no tail.
      Keep up to the last sim hour as a contiguous newest tail. The budget is
      the character card's estimated tokens, with a 500-token floor so a short
      card still gets a usable tail. Count the incoming stimulus against the
      budget. Share the budget across several triggered chats. Keep an oversized
      new input and trim older lines first. Exclude pending stimuli by message
      id. Current-run sends are already excluded by the per-run snapshot.
- [x] **Settings.** Remove the settings that no longer apply: memory window,
      forgetting step, room to grow, memory size, and recent actions (the
      digest). `contextEngine.shortTermHours` stays in the plugin config,
      deprecated and ignored, since every world's `openclaw.json` has it. Do not
      migrate them, since old overrides that fail to parse are already ignored.
      Update `@kazusa/client`, the web Settings → Context page,
      `contextSettingsBase`, and the Settings section in
      [context assembly](context_engine.md).
- [x] **Instrumentation.** Log estimated tokens per section on each assembly.
- [x] **Tools.** A character's tool schemas came to about 2.9k estimated tokens
      (12 tools; the provider counted about 3.8k). Said once instead of twice:
      the `level→level` pairs (an enum of 16 in both task tools, now prose with
      the levels, still validated in code), the sticker names when they are the
      mood names, and a state's options (`change_state` points at `start_task`'s
      `changes`). `view_image` (never of use to characters) and the unread
      `start_task.metadata` are gone. About 2.5k now (11 tools), measured on the
      lab cast.
- [x] **Provider cache.** Measured, not changed: a character's next turn reads
      nothing from GLM-5.3-flash's cache, through OpenRP or not. z.ai reuses a
      cache only when an earlier request is a prefix of the new one (a repeat,
      or a run continuing); a new turn changes the situation, so it never is.
      DeepSeek flash reuses any shared opening. Kazusa's opening is
      byte-identical across a character's turns through the system text, tools
      and `MEMORY.md` (synthetic two-turn capture, 10 sim minutes apart).
- [ ] **Accept.** Lab A/B against the previous commit. Compare prompt tokens by
      section, the tail/card ratio, cache reads, tool calls per ordinary
      reaction (target 2–3), `send_message` and `start_task` error rates (the
      digest that kept them down is gone), and median and tail latency. Do not
      score quality. Project token count when histories grow for legacy system.
      Tests must cover multiple phone chats, a four-person huddle, idle and
      deadline wakes, an oversized message, and a steer carried in by a send.
      Each historical line must appear only once.

## 1b. The nightly review sees the day's chats

Found while building §1. The night (`sleep-consolidation#night`) and the look
back after play (`#looking-back`) tell the character to go over "everything in
your records since you last slept". Those records were the day's chats; after §1
a review sees only recent activities and the tail, so what sleep writes to
`MEMORY.md` and the wiki misses the day's conversations.

- [ ] Give the review the day's records since the character last slept (chats
      from `Messaging.messageLog`, read lines only, plus activities), newest
      kept under a budget of about 16k tokens. The night offer cannot carry
      them: it arrives in `start_task`'s result, and NakedClaw caps live tool
      results at 16k chars (32k from a 100k-token window). Likely shape: going
      to bed commits the sleep, then the review is delivered as a turn of its
      own (the by-hand `consolidate` path), its stimulus the offer plus the day.
      That needs a larger stimulus cap (`STIMULUS.text`, 32k) and letting one
      oversized item through Perception's batch limit (`maxBatchChars`, pinned
      at 48k in every world).
- [ ] **Accept.** In the sleep lab, a night after a busy day of chats records
      the day's promises and impressions as it did before §1.

## 2. Chat search over canonical messages

A tool that lets a character look up what was said, with no decay. It is the
safety valve for the shorter tail, and it builds the lexical episode reader that
§3 reuses.

- [x] Add an FTS5 table over the message bodies in the existing message
      database. FTS5 is SQLite's built-in BM25 index, the same one the wiki's
      keyword signal uses (`memory/index.ts`), so chats share its tokenizer,
      `searchQuery` and `bm25()` scoring. Triggers keep it current in the same
      transaction as each write, so it never lags and needs no checkpoint or job
      queue. Backfill is a single `rebuild`. It persists with the messages
      instead of being rebuilt in memory at every start, as the wiki's is. Its
      `unicode61` tokenizer does not split CJK text; §4 covers that. It indexes
      the words as heard (`heardAs`), through an external-content view, so they
      are stored once ([chat search](messaging.md#chat-search)).
- [x] Read authorization: the character's own `received` rows, which record the
      audience at the time of each message. Apply it inside the query, before
      ranking. Lines they have not read (`unread`) are left out too.
- [x] Episode window: expand each hit along its chat's sequence to about 300–400
      tokens. Stop at a 30-sim-minute silence or an audience change. Merge
      overlapping windows. Silence decided by medium (2026-11-30): 15 sim
      minutes in person, 12 sim hours in text chats, where replies wait for the
      reader's activity to end. Episodes fill about 1,500 tokens rather than a
      fixed count, and leave out what the turn already shows. Match exact
      entities as well: a person, a place, or a page name in the query matches
      the sender or a mention.
- [x] Expose it through `recall`, which returns episodes after wiki entries. No
      separate tool. Wording comes from `kazusa-tools`.
- [x] **Accept.** Unit tests for eligibility: a character who left a group, or
      joined it later, never sees lines outside their own audience
      (`messaging/episodes.test.ts`, with unread lines, window boundaries,
      merging, ranking and entities; the `recall` output in
      `memory/tools.test.ts`). Lab check that a promise made more than an hour
      earlier in a chat is found when asked about: on a world-lab clone
      (2026-11-30), asked 2h14m later with an empty tail, Yuuka called `recall`
      and named both things she had promised Noa, which were in neither her
      activities nor `MEMORY.md`. Seen there and fixed since: the question being
      answered came back as an episode, and a reply Perception deferred past 30
      minutes landed in its own episode, apart from the request.

## 3. Earlier episodes come to mind

Passive recall: the §2 reader runs in the prefetch, alongside the wiki.

- [ ] Reuse the wiki pipeline's concerns. Seeds are the people present, the
      place and the incoming senders. Independent search texts are new stimuli,
      the ongoing or recent activity, and the dated plans. Episodes are ranked
      per source and fused with wiki ranks, so the scores stay comparable.
      Preserve the owner and knowledge-depth checks and the per-concern caps.
- [ ] Limit to the last 72 sim hours with a recency decay. A 24-sim-hour
      half-life is the first candidate. Evaluate recency and diversity
      separately from wiki relevance.
- [ ] Inject episodes inside On your mind under their own budget, limited by
      relevance (§4's threshold once there is one), not by a count.
- [ ] The tail gives way to the episodes: remove from the active tail every line
      a fetched episode covers, so the live tail keeps only what no episode
      holds. Show as little live tail as possible: verbatim recent dialogue is
      what wears down a character's voice (the reason for §1). `recall` works
      the other way round only because the tail is frozen when the run starts: a
      tool result can't shrink it, so `recall` leaves out what the tail shows.
- [ ] **Accept.** The lab A/B against §2 should show fewer missed commitments
      and no loss of voice, with a shorter tail: each line appears once, in an
      episode or in the tail. Report retrieval precision on a labelled sample.
      Tests must show that each huddle member gets canon, their own impressions,
      and only their own episodes.

## 4. Semantic episode recall

Expected: lexical alone did poorly in the wiki test before it moved to lexical
plus vectors plus graph hops. Still measured against §3, so the gain is a
number.

- [ ] Persist episode chunks with the same boundaries and 3 overlapping lines. A
      chunk is final once a silence or the size cap closes it. Store source ids,
      sequence range, sim times, medium, chat, location when known, and the
      frozen audience.
- [ ] Embed final chunks in the background, outside the delivery lock, with the
      existing provider and the content-hash/model-version cache. Resume from a
      checkpoint after a restart or missed notifications. Retry failed batches.
      Rebuild from the messages when the chunk table is lost.
- [ ] Reuse the turn's query vectors. Serve lexical results when a chunk vector
      or the provider is missing.
- [ ] Limit episodes by relevance, not count: with vectors (and §5's links), set
      a retrieval threshold, for `recall` and passive recall alike. Until then
      the keyword floor and a token budget stand in.
- [ ] **Accept.** Index lag under load (145-character demo world), precision
      against §3 on the same labelled sample, and prefetch latency.

## 5. Episode–wiki links

Expected, for the same reason as §4. Measured against §4, and the links are
checked by hand before they are enabled.

- [ ] Link adjacent episodes, and link episodes to wiki pages by lexical
      mentions first, then by cosine similarity above a tuned threshold. Include
      personal pages, limited to the episode's witnesses.
- [ ] Check eligibility on every graph hop across all sources. Inaccessible wiki
      pages and chat records must never enter the ranked candidates.
- [ ] **Accept.** Precision must not drop. Review a sample of links by hand for
      irrelevant pages before enabling.

## Closeout

- [ ] Run a longer controlled simulation, including sleep, failed activities and
      provider retries, before claiming less drift. Compare register drift per
      character with a blind labeller (see the conversation lab).

## Decided

- **Recent activities keep monologues.** In-character thoughts should reinforce
  each character's own voice. Watch them for drift in the closeout run.
- **One tool.** Episodes come back through `recall`, not a new `chat_search`.

See [context assembly](context_engine.md), [messaging](messaging.md), and
[wiki retrieval](memory.md#72-retrieval-prefetch).
