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

- [x] Reuse the wiki pipeline's concerns. Seeds are the people present, the
      place and the incoming senders. Independent search texts are new stimuli,
      the ongoing or recent activity, and the dated plans. Episodes are ranked
      per source and fused with wiki ranks, so the scores stay comparable.
      Preserve the owner and knowledge-depth checks and the per-concern caps.
      The memory prefetch runs the reader alongside the wiki search, on the
      wiki's concerns, each searched on its own and interleaved, with the wiki's
      RRF weights (keyword, mention, seed). Seeds and names only lift lines that
      match a concern's words: alone, they rank whatever was said last. What was
      said is one concern per chat (`spokenByChat`): in one text, the 24-word
      search cap let a long chat crowd out a short one's message (lab).
- [x] Limit to the last 72 sim hours with a recency decay. A 24-sim-hour
      half-life is the first candidate. Evaluate recency and diversity
      separately from wiki relevance. The window is read in SQL (`since`), and
      the decay multiplies each line's fused score.
- [x] Inject episodes inside On your mind under their own budget, limited by
      relevance (§4's threshold once there is one), not by a count. After the
      wiki entries, about 1,000 tokens (`DIALOGUE.episodeTokens`), the keyword
      floor standing in for a threshold. Chosen best first, shown in the order
      they happened.
- [x] The tail gives way to the episodes: remove from the active tail every line
      a fetched episode covers, so the live tail keeps only what no episode
      holds. Show as little live tail as possible: verbatim recent dialogue is
      what wears down a character's voice (the reason for §1). `recall` works
      the other way round only because the tail is frozen when the run starts: a
      tool result can't shrink it, so `recall` leaves out what the tail shows.
      In each chat, the tail drops every covered line and every line before the
      newest covered one, so it stays contiguous (`uncovered`). An earlier line
      no episode holds is shown nowhere, on purpose: the search could reach it
      and didn't pick it, so it lost on relevance. The tail is there for
      continuity, which runs from the last relevant point on; older lines come
      back only when they bear on the moment. "Not picked" can also mean cut by
      the episode budget or by the keyword floor (relative to the best hit, so
      one strong older episode can sink a middling recent line); that is §4's
      threshold to tune, not a reason to keep the old tail. The tail never fills
      up with recent lines for their own sake.
- [x] **Lab check** on a world-lab clone (2026-11-30, 16,800 messages in the
      last 72 sim hours). Koyuki asked Yuuka for a budget sheet by text. Three
      hours later, and again within the hour, Yuuka's turns brought back the
      request and her own terms as one episode. The second time it held every
      line of the tail's hour, so the tail was empty. Across 9 turns, all 140
      recalled lines checked were the owner's own read lines, and none was
      repeated in the tail. Tests cover each huddle member getting only their
      own episodes (`messaging/episodes.test.ts`) and the tail giving way
      (`context-engine.test.ts`).
- [ ] **Accept.** The lab A/B against §2 should show fewer missed commitments
      and no loss of voice, with a shorter tail: each line appears at most once,
      in an episode or in the tail. Report retrieval precision on a labelled
      sample. Tests must show that each huddle member gets canon, their own
      impressions, and only their own episodes.

## 4. Semantic episode recall

Expected: lexical alone did poorly in the wiki test before it moved to lexical
plus vectors plus graph hops. Still measured against §3, so the gain is a
number.

- [x] Persist episode chunks with the same boundaries and 3 overlapping lines. A
      chunk is final once a silence or the size cap closes it. Store source ids,
      sequence range, sim times, medium, chat, location when known, and the
      frozen audience. Each new message joins its chat's open chunk in the same
      transaction as its save; only a chunk the cap closed shares 3 lines with
      the next, since what follows a silence is another conversation
      ([chat search](messaging.md#chat-search)). On the lab world 84% of chunks
      close at the cap (huddles run long), averaging about 330 tokens and 9
      lines.
- [x] The tail starts from what the index doesn't hold yet (the active chat's
      lines after its last closed chunk) and reaches back as below. This
      replaced `uncovered`, which depended on what one turn's search returned.
      Both recalls leave out the tail's lines (`turnChats.shown`), so no line
      appears twice.
- [x] **The tail, decided by measurement**: the open chunk, the conversation's
      last 2 closed chunks (`tailStart`: face to face, walking back stops at a
      chunk a silence closed; in a text chat it crosses silences, below), and
      its last 10 sim minutes of lines, newest first under a cap of its own
      (2,000 tokens), separate from recall's. Two closed chunks carry slow
      conversations (a text answered hours later); the 10 minutes carry fast
      ones (a busy huddle closes a chunk every minute or two). Either alone
      missed what the other kept.
- [x] Score keywords per chunk as well as per line, as an FTS table over chunk
      text (speaker names left out, so a name doesn't match every chunk its
      owner speaks in). Per-line vectors are skipped (short lines embed poorly,
      at about ten times the vectors). A closed chunk ranks by vector when its
      vectors are there and by its words only until then: with vectors, chunk
      keywords only added noise. Line hits only bring up conversations no closed
      chunk holds yet (another chat's open one); ranking such a chunk by its
      whole text did no better and would re-index it on every message.
- [x] An episode is the chunk a hit is in, the reader's own lines of it. Growing
      a window around each hit and merging neighbours made 1,000–1,700-token
      episodes and did no better. What doesn't fit the budget is skipped for
      what does.
- [x] A huddle member who joined or left mid-chunk would be ranked by lines they
      never took in. They get a chunk hit only when they took in (received and
      read) at least half its lines, checked in the query. Their lines there
      don't rank by keywords either: in busy huddles those slivers took room and
      found little. A chunk the turn shows whole never sets a floor.
- [x] Embed final chunks in the background, outside the delivery lock, with the
      existing provider and the content-hash/model-version cache
      (`chunk_vectors`, by text hash and model). Resume from a checkpoint by
      close order after a restart or missed notifications; a pass every 2 s, so
      no notification is needed. Retry failed batches with a doubling wait.
      Rebuild from the messages when the chunk table is lost (16,806 messages in
      0.4 s), reusing vectors by hash.
- [x] Reuse the turn's query vectors (`queryVectorsFor`, kept two minutes), each
      turn's missing texts in one request: the concerns in both forms (below)
      when Perception hands over the messages, the moment in its context at
      prefetch. Serve lexical results when a chunk vector or the provider is
      missing.
- [x] **Recall, decided by measurement**: at most 3 chunks, each chunk ranked by
      vector clearing the reader's curve (the mean cosine of every chunk they
      heard in the window plus 0.75 standard deviations), so the bar follows the
      register of their chats; a fixed floor tuned on long role-play scenes
      (0.6) found a quarter of the engineered set's short exchanges. Two query
      vectors, the stimulus and the stimulus with the last 4 lines before it,
      each its own list: each alone found what the other missed. Text chats
      close after 1 sim hour of quiet instead of 12, so a text conversation is
      indexed and embedded within the hour (an open chunk has no vector). The
      vector query names who said each stimulus line (`searchConcerns`), as
      chunks are embedded, while keywords search the words alone: on the same
      code the live set found 82 of 91 with names and 80 without, the engineered
      set 79 and 84 of 86 (its small cast talks in every background chat); the
      live data decided. The 24 h half-life stays: a power law (steep for an
      hour, a long tail) found no more on the real pool and lost two-day-old
      promises on the engineered set. (Without vectors, chunks rank by their
      words; line hits bring up other chats' open conversations; neither passes
      the curve.)
- [x] **A query shaped like what it searches, decided by measurement.** Each
      concern is embedded twice in the same request: with who said each line
      (`Name: words`) for the chats, and as its words alone for the wiki.
  - _A name moves a short line's vector a long way._ With
    `text-embedding-3-small`, a line of 8–10 words and the same line after
    `Alex: ` score 0.77–0.82 alike; said by Alex and by Priya Nair, 0.63–0.73; a
    30-word line 0.87. The named line scores about 0.40 against the bare name,
    the plain one 0.13: in a short query the name is about a third of the
    direction, less as the line grows.
  - _Chats: names help where they tell conversations apart._ Chunks are
    transcripts with a speaker on every line, so their vectors hold who was
    talking. A named query matches that form and favours the conversations that
    person was in, a real cue for an episode, as people recall a conversation
    partly by who it was with. Where many people talk in many chats it tells
    them apart (the live set, 82 of 91 against 80); where a small cast talks in
    every chat it only adds noise (the engineered set, 79 of 86 against 84). The
    curve is relative to the reader's own chunks, so a shift common to all of
    them costs little.
  - _Wiki: names pull away from the topic._ Pages are prose about a subject,
    with no speakers; the only page with a strong pull towards a name is that
    person's own, which the sender already brings up as a seed. One shared named
    vector lowered the cosine of the expected page in 11 of the fixture worlds'
    12 paraphrase cases, by 0.03–0.1 (the one that rose expected the speaker's
    own page), and under the wiki's fixed 0.38 floor found 9 of them rather
    than 10. Keyword cases were unchanged (92 of 92).
  - _Two forms cost no extra request_, only some tokens: a turn makes two query
    requests, the concerns at handoff and the moment in its context at prefetch.
    A concern without speakers (what they are doing, their plans) has one text
    and one vector.
- [x] Limit episodes by relevance, not count: the curve is a first threshold;
      §5's links give a second, structured route.
- [x] **Accept** (2026-11-30). Two test sets, both run through the real
      chunking, tail and recall.

      *The real pool*: fifty moments replayed in order from the lab world's
      16,806 messages (a character reading a line from someone else, 12+ sim
      hours in, one per reader and chat). At each, passive recall ran as the
      brain would. Blind Sonnet judges labelled, whole, every chunk a plausible
      ranking reaches (about 960 chunks, 91 needed); a needed chunk is found
      when half its lines are shown (tail or recall), precision is
      needed-or-related over recalled chunks. Pooled labels understate the
      misses: each new way of looking surfaced a few more needed chunks no
      ranking found, so every figure is a ceiling. A first pass labelled only
      returned lines and overstated recall the same way (it read 86%).

      *The engineered set* (`messaging/recall-bench`, in the tests, vectors
      saved so it runs offline): fifty scripted moments, five of each of ten
      kinds (continuity, an old promise, told in one chat and asked in another,
      asked by who said it, a paraphrase, Japanese, a late joiner, a competing
      scene, a wiki alias, a neighbouring chunk), written in the world's
      register over everyday chats that share people and subjects with them.
      It fails on any line a reader never heard coming back.

      | Setting                                         | Real: found / precision | Engineered: found |
      | ----------------------------------------------- | ----------------------: | ----------------: |
      | Line BM25 (§3), last hour as the tail           |             68% / 0.69 |                 — |
      | Open chunk as the tail, floor 0.45, 1,000 tok   |             73% / 0.80 |               85% |
      | + 2 closed chunks in the tail                   |             89% / 0.65 |               94% |
      | + last 10 min, curve, two queries (simulated)   |             92% / 0.56 |               94% |
      | **Shipped, end to end** | **90% / 0.54** | **92%** |

      Recall's precision falls as the tail grows because its easiest wins move
      into the tail; hits are the first metric, precision the second. What is
      still missed, by cause (real pool unless named): a beat minutes back in a
      very fast scene, where every chunk embeds alike (3); a needed chunk
      crowded out of 3 slots by related ones (3); a vague line about a plan 14
      hours old, outweighed by fresher chunks (2); no signal at all (1); and on
      the engineered set an alias ("the old lighthouse" for Cape Ise, "the blue
      notebook" for the ledger, 3) and an inference (satay sauce and a peanut
      allergy, 1). The harness, labels and these analyses are kept outside the
      repo (`semantic-episodes-eval`).

      Index lag under load: the 145-character demo world's busiest real hour
      (8,991 messages) replayed at 4× (10 messages/s) onto its earlier 34,307,
      the index running as in the Gateway. 1,707 chunks closed; the time from
      close to saved vector was 1.4 s at the median, 6.8 s at p95, 7.4 s at
      most, and none was left behind. A message's save, chunking included,
      took 0.6 ms (p99 15 ms). The cold backlog (3,562 chunks) embedded in
      44 s.

      Prefetch latency: the episode read takes about 10 ms at the median on
      the lab world and 12 ms (p95 17) on the demo world, against §3's 14 ms
      and 22 ms. On a live lab clone (2026-11-30) the whole memory prefetch,
      wiki and query embeddings included, took 106–452 ms over four turns.
      There Koyuki texted Yuuka, five hours on, that the audit file still had
      her under review for a receipt Yuuka had cleared at noon; passive recall
      brought back Yuuka's noon verdict and she wrote to Noa what she had
      checked. No line appeared twice. (That run predates the tuning.)

- [x] Fast-scene cases in the engineered set (card night: a line every half
      minute, the latest pointing back 7–17 minutes): 7 of 7 needed lines, 2 by
      the tail and the rest by recall, which needs the context vector (5 of 7
      without it).
- [x] **End to end** (the shipped code on both sets, 2026-11-30): the real pool
      finds 82 of 91 needed chunks (90%), 70 of them by the tail, recall's
      precision 0.54, the tail averaging about 790 tokens and recall about 500;
      the episode read takes 15 ms at the median (p95 21). The engineered set
      finds 79 of 86 needed lines (92%): what it misses is mostly the alias and
      inference cases §5 and the knowledge in the wiki are for. Live on the lab
      clone, Koyuki texted Yuuka that Noa wanted the written note by tonight:
      Yuuka's tail held the text exchange from noon to her last message across
      its silences (450 tokens), recall brought 3 episodes led by her Noa
      thread, no line twice, the prefetch 683 ms, and she answered "sent at
      17:13 and 17:14, before you even asked".

## 5. Episode–wiki links

Expected, for the same reason as §4. Measured against §4, and the links are
checked by hand before they are enabled.

- [x] Link adjacent episodes, and link episodes to wiki pages by lexical
      mentions first, then by cosine similarity above a tuned threshold. Include
      personal pages, limited to the episode's witnesses.
  - _A page the moment names_ (`linkedPages`: by name or alias, as `mentionsIn`
    reads names, among the pages the reader can see; not their own card, a day,
    or who is in front of them, already a seed) reaches the chunks that name it
    (`findChunks` over its names, each confirmed by `mentionsIn` on the chunk's
    words) and those whose vector stands out for one of its passages: more than
    1.5 standard deviations above the reader's mean cosine to that passage over
    every chunk they heard in the window. Cosines between a chat and a page are
    high across the board (on the lab world the best page for a chunk scores
    0.53–0.68, p10–p90, and a page the chunk names scores 0.38–0.62), so a fixed
    floor can't separate them; a curve per page can, as the reader's curve does
    for the query in §4.
  - _A hub links nothing._ A page linked to more than a fifth of the chunks they
    heard in the window (and more than 3) says nothing about any one of them: a
    cafeteria they eat in daily, a friend in every chat.
  - _Ranking._ Each page brings 2 linked chunks, those that name it first and
    then those near it by vector, each the most relevant to the query first, as
    one more list in the fusion, weighing 2 against a chunk vector's 1 (1.5–3
    measured alike). Names first measured the same as one order by relevance on
    both sets, and on the lab clone it kept a name link a vector link had
    displaced.
  - _A hit brings its neighbour_ (shipped in §5, removed in §7, which found more
    chunks better than neighbours at the same tokens): the chunk before or after
    it in the same conversation, one the size cap cut and not a silence) when
    the neighbour stands out for the query too, 2.5 standard deviations above
    the reader's mean, and fits the budget. At 0.5 it fired on most moments of
    the real pool (in busy scenes neighbouring chunks embed alike) and precision
    per chunk fell from 0.54 to 0.45; at 2.5 it found one more needed chunk at
    the same precision.
  - _Resolved at recall, not stored._ A link table would cost about 31 ms of CPU
    a chunk to build (mentions plus cosine against the world and every witness's
    own pages, lab world) and go stale with each wiki edit: a new alias, a page
    sleep writes after the day's chats. Followed at recall, links see the wiki
    as it is, cost nothing to index, and the reader is always the episode's
    witness: only their own pages link their chunks.
- [x] Check eligibility on every graph hop across all sources. Inaccessible wiki
      pages and chat records must never enter the ranked candidates.
  - Stimulus to page: the wiki's own rules (`sightOf`, shared with `retrieve`):
    a page they don't know never searches their chats, by its names or by its
    vectors, and a page's vectors are only those of passages their depth lets
    them read (a page they have heard of links by its lead, not its inner
    sections; another character's own page never). The names the concerns
    mention for line search now pass the same check.
  - Page to chunk, and chunk to neighbour: only chunks they took in half of in
    the window (`findChunks` and `nearestChunks`, as in §4), and only the lines
    of them they received and read. Tests try each hop: a chat they weren't in,
    one they joined for its last line, unread lines, a chunk older than the
    window, a neighbour they didn't hear, one across a silence, a passage above
    their depth, another's page, an unknown page named in the stimulus.
- [x] **Accept** (2026-11-30). Measured on the §4 sets, end to end.

      | Setting                       | Real: found / precision | Engineered: found |
      | ----------------------------- | ----------------------: | ----------------: |
      | §4 shipped (names checked)    |          82/91 / 0.53 |             79/86 |
      | + links                       |          83/91 / 0.54 |             83/86 |
      | + neighbours                  |          83/91 / 0.53 |             79/86 |
      | **Both, shipped**             |      **84/91 / 0.54** |         **83/86** |

      Precision is as §4 counts it (the labelled chunk an episode overlaps
      most); per recalled chunk it is 0.56 against 0.54, and with each episode
      relevant when any chunk it shows half of is, 0.54 against 0.52. The
      real-pool figures are end to end: the replayed store, tail and recall as
      shipped, with each reader's pages from today's lab wiki and its page
      vectors (so a page written after a moment may link at it). §4's row
      differs from §4's own table only in that the names the concerns mention
      now pass the wiki's eligibility (precision 0.54 before, 0.53 after).
      There is no simulated row.

      What links found: on the real pool a Trinity Library Committee chunk
      the moment named (m27), and with the neighbour bar a chunk 26 minutes
      back in the same conversation (m45); still missed are the §4 causes (a
      beat in a fast scene, a chunk crowded out, a vague plan 14 hours old).
      On the engineered set both aliases (the old lighthouse for Cape Ise, the
      blue notebook for the ledger), and the inference once the wiki knows what
      satay is served with (the scenario has a `satay` page now; the dish's
      page stands out for the peanut chunk by vector). The hub cafeteria
      scenario brings nothing, and nothing a reader never heard came back.

      Live on a lab clone (2026-11-30, its own port, real model turns):
      Momoi texted Koyuki "Wanna hang out at Sensei's café later this
      afternoon? Is it usually crowded around then?". The café's page answers
      to that alias; a day earlier Koyuki had read Noa's note that "the SCHALE
      Café fills after 16:00". Recall brought that chunk by name (without
      links it brought two breakfast huddles), the prefetch's recall took
      259 ms, and Koyuki answered "I've heard it's busiest after 16:00". In an
      earlier try on the same clone, Kotori was asked about the Hackers'
      Lounge; the chunks naming the Veritas clubroom had lines she never read,
      so they never came, as they shouldn't; that run is what put names
      before vectors.

      Cost: no index, nothing stored. At prefetch the page step (`linkedPages`)
      takes 3 ms at the median (p95 6) on the lab world, and the episode read
      5.5 ms at the median (p95 14) against 5.1 (p95 8) without links, the
      hub's early stop included. About 0.8 pages are named per moment.

- [x] Review a sample of links by hand for irrelevant pages before enabling: 40
      links from replayed lab moments (20 by name, 20 by vector, 37 pages), each
      with the page, the moment that named it and the chunk, are in the PR for
      the user to judge. The PR enables links; merging it is that go-ahead.

## 6. One recall

People have one memory and one way of retrieving from it; what differs is who
supplies the cue. Passive recall is direct retrieval: the moment matches a
memory well enough that it comes back unasked. Active recall (`recall`) is
generative retrieval: the character builds cues, judges what comes back and
tries other words, so the loop is theirs, not the tool's. Both read one graph
per reader:

- **Units.** Wiki passages (`chunksOf`: a page's name and summary, its lead,
  each section bullet, open thread, note and dated history line, each with BM25
  and a vector) and chat chunks (§4). A dated note is the hinge: it says when
  and from whom something was learned, so it can find the conversation it came
  from.
- **Links**, each followed at recall, each hop checked for the reader: a chunk
  names a page or is near one by vector (§5); a note came from a chunk (when,
  who, which words); a passage the cues reached searches the chats by its own
  words and vector; an episode brings the pages it names; a page links to a page
  (the wiki's graph hop). (§5 also brought a chunk's neighbour in the same
  conversation; §7 removed that hop.)
- **Settings**, not code paths. Passive: cues from the moment, a high bar, older
  chats fainter (24 h half-life, 72 h; §7 replaced the half-life with an age
  weight). Active: cues the character chose, a lower bar, and no fading for
  their chat history, which they can scroll.
- **What is shown.** An entity is its header (who or what it is, their view) and
  the passages the cues reached, not every note it has; a note and the
  conversation it came from are not both shown when one says it.

Measured on what the character sees, end to end: first, needed content found
(chat chunks and wiki passages); second, the tokens recalled (On your mind and
episodes) as small as possible; precision as a guard. Before this section, On
your mind took 2,009 tokens at the median on the real pool (p90 3,319, 10 whole
entities) against about 500 for episodes, and nothing measured which of it a
reply needed.

- [x] Measurement first. The engineered set gained a wiki (world pages for the
      cast, the reader's own pages with dated background notes, a page no reader
      may see) and ten scenarios of four kinds, where the needed content is a
      note (`wiki-note`), the conversation a note came from (`note-source`), a
      note on a page only a recalled conversation names (`episode-page`), or a
      conversation a wiki passage leads to (`passage-cue`). The bench runs
      `recollect` and scores what is rendered. On the real pool, each moment
      gets its wiki as it was that sim day (notes and pages written later left
      out), and blind Sonnet judges labelled every part of every entity any
      variant shows (2,338 parts of 50 moments, plus 100 and 47 episodes added
      later): a part is a summary, lead, view, guess, thread, note, history line
      or section (`entityParts`, each verbatim in the rendered entity). Moment
      30 is left out of every figure: its chat is an explicit sexual scene, and
      parts with sexual content (62) were never sent to judges.
- [x] One function for passive recall and `recall` (`recollect`, active settings
      `ACTIVE_RECALL`): the tool now follows page links and checks the wiki's
      eligibility on every name it searches by.
- [x] Entities show what bears on the moment (`inFocus`). On the labelled turns
      30 of 2,338 parts were needed, every one a note (25) or a thread (5);
      leads, views and summaries, 72% of the tokens, never were. Entities in
      front of the character carried 21 of the 30; those up by keyword alone
      cost 48k tokens for 2. What shows: the passages the cues reached; for an
      entity in front of them, named, or named in a recalled episode, its
      summary, notes, threads and sections; any note written today (the four
      needed parts the rest missed were all today's); nothing of an entity left
      with only its name.
- [x] Notes find the conversations they came from: a reached note (at most 3)
      searches its day's chunks with a line by whoever told it, nearest by
      vector, one chunk, weighing 0.5. +1 needed conversation on the real pool
      at the same precision. At weight 2, or with every reached note, it lost 3
      needed chunks there; at most 6 lost precision.
- [x] Episodes bring their pages (`episode` signal), and a named thing's
      passages reach the passages they share words with (associations), shown
      only on pages that come up anyway: when associations could raise pages,
      the 51 they raised on the real pool held no needed part (0 of 100, 2
      related) for 150 tokens a turn.
- [x] Measured and left out: other wiki passages searching the chats (+1 on the
      engineered set, precision 0.62 → 0.60 on the real pool); a floor on how
      relevant a linked chunk must be (it cost the alias cases, whose chunks sit
      below the reader's mean by construction); and §5's links by every passage
      of a page rather than its name, summary and lead, which tied a person to
      every chat their notes resembled.
- [x] **Accept** (2026-11-30), end to end on both sets, all labelled.

      | Setting | Real: chats found / precision | Real: wiki needed | Real: tokens a turn | Engineered: found / tokens |
      | --- | ---: | ---: | ---: | ---: |
      | §5 settings | 79/86 + 1 / 0.62 | 30/30 | 2,808 | 95/103 / 820 |
      | **§6 shipped** | **80/86 + 1 / 0.62** | **30/30** | **1,695** | **96/103 / 352** |

      "§5 settings" is this harness with none of §6's additions: whole
      entities, no episode pages, associations or note sources (its links by a
      page's name, summary and lead, as now). "+ 1" is a needed conversation
      the §4 pool never held, found by both.
      Tokens are On your mind and the episodes together: On your mind fell
      from 2,238 to 1,116 on the real pool and from 627 to 155 on the
      engineered set; the episodes stayed near 575 and 195. Related wiki parts
      shown fell from 364 to 248 of 387. The engineered set's 7 remaining misses:
      §4's shop closure told in another chat and two Japanese lines; a
      person's answer crowded out by chats that name them (a cost of §5's
      links); the bike's lock code (its note's source chunk ranks too low at
      weight 0.5, and found at 2); and two conversations only a wiki passage
      leads to (left out above).

      Cost: `recollect` (both wiki passes, the cues and the chats) takes 27 ms
      at the median (p95 40) on the lab world against 15 (p95 23) for §5; the
      embedding requests are unchanged (two a turn).

## 7. Recall that finds what the moment needs

The §4–§6 pools scored recall where the tail already showed most of what a
moment needed, so they rewarded little beyond it. Pool 2 asks the question
directly: of what a moment needs from before the tail, how much comes back?

- [x] **The set.** 448 candidate moments from three worlds (lab 180, the demo
      world 178, sleep-lab days 4–20 90) whose line seems to point back; blind
      Sonnet screening kept those that need something the shipped tail doesn't
      show. Candidate chunks came from many methods and deep runs; blind judges
      labelled each needed, related or irrelevant, then marked the lines of each
      needed chunk that carry what is needed. A need is one chunk's marked lines
      (needs sharing a line, from chunks the size cap overlapped, are one); it
      is met when any of its lines is shown. Reachable: some chunk the reader
      took in holds one of its lines; 12 needs no candidate held and 10 lines
      the reader never heard (absent, or asleep) are out. That leaves 144 needs
      over 83 moments. Sexual scenes and chunks were never sent to judges.
- [x] **Where the shipped recall lost them.** 3 episodes found 74 of 144 (51%)
      at about 620 tokens. The misses: candidates capped at 6 a vector, chunk
      words ignored whenever vectors existed, conversations still going in other
      chats never ranked, and 3 slots. Two thirds of the needs had a holding
      chunk in some single cue's top 3, and nine tenths in its top 10: the cues
      were there; the caps cut them, and the moment's context words, who is
      speaking and the open chats were no cues at all.
- [x] **One score** (`RECALL_WEIGHTS`, [messaging](messaging.md#chat-search)).
      Features of every chunk heard in 72 h, offline: z on the reader's curve
      for each query vector, BM25 for the concern's words and for the context's,
      age, same chat, whether and how lately the person speaking spoke in it,
      still open. A logistic model, cross-validated by moment, found 90% at 10
      chunks; trained on two worlds and tested on the third, 90–92%. Its
      weights, rounded by hand and checked again, ship as a weighted sum, so no
      model runs. Ablated, no single cue carried it except the concern's words
      (−5 points); the line search, the vectors with speaker names, and
      neighbouring chunks added nothing at equal tokens.
- [x] **Measured and left out.** Per-line vectors (the best line's z ranked no
      better than the chunk's: 53 vs 47 at 3, 74 vs 77 at 10); line retrieval
      with windows (82% at 1,450 tokens, 90% only past 3,000); every cue's own
      top picks reserved (+1–2 points for 100–300 tokens); neighbours of the
      best chunks (fewer needs than more chunks at the same tokens). Fusing the
      same cues by reciprocal rank instead found 2 points fewer at 8 chunks: the
      gain is the candidates and the cues more than the sum.
- [x] **Accept** (2026-12-01), end to end with the production code on all 83
      moments (`findEpisodes` and `recollect` replaying each world's database to
      the moment):

      | Setting | Needs found | Tokens a turn | Episodes | Labelled shown: needed or related |
      | --- | ---: | ---: | ---: | ---: |
      | 3 episodes, 1,500 tokens (§6) | 74/144 (51%) | 620 | 2.4 | 84% |
      | **10 episodes, 2,200 tokens** | **131/144 (91%)** | **1,910** | **6.3** | **72%** |

      Lab 86%, demo 92%, sleep lab 94% of their own. The variants within a
      need of it: no floor, a 2,600 budget, 12 episodes, age −0.3, open 2. The
      engineered set finds 88/93 chunks and every wiki part (98/103, from 96);
      its misses are Japanese lines with no shared words in worlds too small
      for a vector to stand out. On 35 ordinary demo-world moments (no
      pointing back), recall shows about 1,950 tokens in 6 episodes: the cost
      is every turn's, not only the moments that need it. `recollect` takes
      40 ms at the median (p95 55) on the pool's worlds.

- [x] **Precision**, defined: of what recall shows beyond the chat tail, the
      share a blind judge marked needed (N) or related (R) for that moment;
      "needed" alone is the strict form. An item is a recalled conversation
      chunk, counted as shown when at least half of the lines the reader heard
      of it are, or a part On your mind shows (a summary, note, thread, section,
      view). By count, and by tokens. Sexual content is never sent to judges and
      is left out (30 shown chunks here, 9 for 3 episodes). Every other shown
      chunk is labelled: the 109 the new setting brought that the pool's labels
      lacked were labelled blind for this.

      | Chats, pool 2 | Chunks shown (judged) | Needed | Needed or related |
      | --- | ---: | ---: | ---: |
      | 3 episodes | 268 (259) | 41% | 84% |
      | 10 episodes | 809 (779) | 23% | 72% |
      | 10 episodes, its best 3 | 436 (419) | 31% | 79% |
      | 10 episodes, 4th to 10th | 373 (360) | 14% | 63% |

      By tokens within two points. More recall costs precision: the 4th
      to 10th chunks are a third as often needed as §6's three, though most
      are still about the people or plan in play. On the held-out set, where
      only the needed lines (and, for `superseded`, the first version) count,
      17% of the shipped setting's episodes hold one, 34% of its best 3, 22%
      of §6's three.

- [x] **On your mind stays its size.** Ten episodes named more pages, and each
      came up: +166 tokens a turn. Blind labels of those parts (377, beside 381
      sampled from what both settings show): 1% needed, 8% needed or related,
      against 12% and 38%. Pages that came up only because a recalled
      conversation named them did worst among the shared ones too (0 of 20
      needed): a faint memory doesn't bring what one knows about everyone in it.
      Only the 3 strongest episodes bring their pages now (`EPISODE_PAGES`): On
      your mind 1,394 tokens a turn (§6's 1,327); the 4 needed parts the others
      found (3 of 108 moments) are lost.

- [x] **Held out** (`recall-bench/heldout.ts`), written after the weights and
      never tuned on: ten scenarios of each way a past line links to the moment,
      over a busy week of everyday chats (about 45 conversations a reader can
      tell apart), in the worlds' register (actions, faces, tics). Kinds: `far`
      (a word or name shared, 12–70 h back, another chat), `vague` (the latest
      line has none of its words, the lines before it do), `speaker` (the person
      speaking asks after what they said lately), `elsewhere` (a conversation
      still going in another chat), `same-chat` (two conversations back in this
      chat), `crowded` (one of several on the subject, by a detail),
      `superseded` (the latest version of a plan), `who-said` (one person's line
      among several), `old` (past 72 h, through `recall`). Needed lines found,
      the old ranking (§6 code) against §7, each at its best 1, 3, 5 and 10
      chunks in 2,200 tokens:

      | Chunks | §6 ranking | §7 score |
      | ---: | ---: | ---: |
      | 1 | 24/92 | 59/92 |
      | 3 (§6 shipped) | 59/92 | 84/92 |
      | 5 | 78/92 | 88/92 |
      | 10 (§7 shipped) | 85/92 | **90/92** |

      The §6 ranking missed most where its cues were missing: conversations
      still going elsewhere (6/11 at any depth) and the same chat further
      back (2/10 at 3). §7 at one chunk is weakest on `superseded` (1/10: the
      first version shares the question's words; the change comes by 3, 7/10)
      and `vague` (2/10, 10/10 by 5). Its two misses at 10: "you forgot" from
      the person who asked for an essay 13 hours before (only the speaker
      links it, and they had spoken since), and an address asked for as "where
      it is", two conversations back in the same chat.

- [x] **Before and after** (2026-12-01): what the migration buys, on the same 83
      real moments and 144 reachable needs, each prompt replayed from the
      worlds' message databases to the moment. Recall is the share of needs with
      a marked line in the prompt; tokens are the prompt's chat history and On
      your mind (the card, activities and situation are the same in all three
      and left out), one estimate for every line (name and words / 4, as lines
      render).

      | Prompt | Needs found | Chat history | On your mind | Tokens a turn (median, p90) |
      | --- | ---: | ---: | ---: | ---: |
      | v3: every chat, last 16–20 h; whole entities | 109/144 (76%) | 5,175 | 3,078 | 8,253 (7,612, 13,690) |
      | §6: tail, inbox, 3 episodes; focused | 73/144 (51%) | 947 | 1,345 | 2,292 (2,182, 3,331) |
      | **§7: tail, inbox, 10 episodes; focused** | **131/144 (91%)** | **2,218** | **1,377** | **3,596 (3,504, 4,510)** |

      v3 is the pooled records §1 removed, every line the reader took in from
      the 4-hour grid point 16–20 hours back, with On your mind as whole
      entities (the wiki ranked as now, no chat cues). §7's chat history is
      the tail (208), the inbox (53) and the recalled episodes (1,958). Per
      world:

      | World | v3 | §6 | §7 |
      | --- | ---: | ---: | ---: |
      | Lab (22 needs) | 91% at 8,792 | 45% at 2,012 | 82% at 3,266 |
      | Demo world (75) | 83% at 9,871 | 53% at 2,063 | 92% at 3,459 |
      | Sleep lab (47) | 57% at 5,536 | 49% at 2,797 | 94% at 3,993 |

      v3 found what was said in its window and nothing older; its cost grows
      with how busy the world is (p90 14,809 chat tokens in the demo world),
      §7's is capped (tail 2,000, recall 2,200). Against v3, §7 finds more
      at 44% of the tokens; against §6, it finds 58 more needs for 1,304 more
      tokens a turn.

      Compute and storage, the price of searching instead of pasting:

      | Cost | v3 | §6 | §7 |
      | --- | ---: | ---: | ---: |
      | Recall a turn (`recollect`, median / p95) | 14 / 17 ms (wiki) | 40 / 50 ms | 41 / 54 ms |
      | Query embeddings a turn | 1 request, one text per concern | 2 requests, two per concern + the context | 2 requests, one per concern + the context |
      | Chunk embeddings (background, §4) | none | each closed chunk once | the same |
      | Added to the message database | none | chunks, vectors, two FTS indexes | the same |

      The chunk index embeds about 990k tokens a sim day in the demo world
      (6,156 chunks of 280 tokens in 42 sim hours, 47,725 messages) and 480k in
      the lab: at text-embedding-3-small's $0.02 a million tokens, 2 and 1 cents
      a sim day, against the thousands of prompt tokens a turn saved. Storage:
      of the demo world's 128 MB `messages.sqlite`, the migration's tables are
      71 MB (chunk vectors 49, chunk rows 16.6, the chunks' and messages' FTS
      5.6, audiences 0.4), about 41 MB a sim day at that pace; the lab's are 31.5
      of 53 MB. Vectors are 6 KB a chunk (1,536 floats), kept by text hash, so
      re-embedding with the same model costs nothing.

## 8. Situation notes: each character's own index (plan)

People don't remember a transcript. While something happens they keep a running
model of it (who is here, what is going on, what is at stake), cut experience
into events where that model changes, and later find an event by that gist
before recalling any words. The model is subjective: two people in one
conversation keep different events of it. Kazusa's chunks are the opposite: cut
by size and silence (75% of pool 2's chunks end at the 350-token cap,
mid-conversation), the same for every listener, found by their raw words.

**Evidence** (2026-12-01, pool 2, offline, `s8-signals` in the notes folder):

- Recall's _ranking_ is saturated: open loops, shared numbers and names, time
  words, company, one's own lines, emotion, a second hop, all added nothing over
  the §7 score. What it shows is not: shown only their needed lines, the chunks
  it already picks would hold 92% of needs at 800 tokens.
- Memory cards (at most 50 words a chunk, written blind by an outside writer, no
  moment shown): as a search cue, +5–6 points; with excerpts, 69% of needs at
  800 tokens against 58%. Shown instead of the chat, a card states what the
  moment needed 69% of the time and only hints at it otherwise: an index and a
  gist, not a replacement for the words.
- Notes written by the reader would cover what matters: the reader spoke in 98%
  of the chunks that held a need (a median of 2 turns), and 87% of needed lines
  were said before the reader's last turn in that chunk.

**Design.** Written in the turn, by the character, from their side:

- **Writing.** Each brain turn the character adds a short note of what is going
  on for them: who, what is happening, what was decided, asked or promised, open
  loops, at most about 40 words. It rides on the tools a turn already ends with
  (an optional field on `send_message` and the task tools), so no extra call or
  step: about 40–60 output tokens a turn. Activities already work this way
  (`start_task`/`delay_task` descriptions).
- **Storage.** One index per character:
  `situation_notes(participant, at, chats, text)` with FTS and a vector,
  embedded in the background like chunks. A note covers the chats the turn saw
  since that character's previous note. Only its writer ever searches or sees
  it.
- **Recall.** A note matching the moment (words or vector) scores the chunks it
  covers (`RECALL_WEIGHTS.note`), as the cards did. Rendering: the best chunks
  in words (or excerpts, on the recall switch), and for weaker hits only the
  note, as "you noted then", at a third of a chunk's tokens.
- **Events.** A character's note changing subject marks an event boundary for
  them. First as a recall unit: the lines they heard between two boundaries,
  capped; shared chunks stay as they are. Later, if it measures better, close
  chunks there too.
- **Gaps.** A conversation they heard but never spoke in (2% of needed chunks)
  has no note; nor do the 13% of needed lines said after their last turn in it.
  The next note may cover these. If not, a background card at chunk close (a
  cheap model, only where the reader's last note predates most of the chunk)
  fills them.
- **Other uses.** The night review (§1b) reads the day's notes, a few thousand
  tokens, then the conversations they point to. In fast scenes the last notes
  can stand in for older verbatim lines. Sleep can turn notes into dated wiki
  notes with their source.

**Risks.**

- Notes are the character's reading, sometimes wrong: the words stay the truth,
  and a note is only an index and a gist.
- Notes can repeat or become a verbal tic. They are never shown to anyone else
  or quoted back as speech.
- The field adds schema tokens to every turn, and characters may skip it: fill
  rate is the first measure.
- Writing notes may change how characters talk. The conversation lab checks
  voice and drift.

**Steps** (one PR each, each measured before the next):

- [ ] Notes written and stored, shown in the web client, used by nothing:
      measure fill rate, length, repetition, and the extra output tokens and
      latency, on the lab.
- [ ] Notes as a recall cue and gist. A new pool from a lab run with notes on,
      labelled as pool 2: needs found at 600, 800, 1,200 and 2,000 tokens, with
      and without notes; how often a note states what was needed (cards: 69%);
      held-out set too.
- [ ] Events from notes as a recall unit, against size-cut chunks, the same way.
- [ ] §1b on notes: the sleep lab's night after a busy day.

## Things to explore

Ideas the §4 measurements pointed to, each to be measured on the two recall sets
and, where voice is at stake, the conversation lab. Human memory is the
yardstick: working memory holds a situation model, not a transcript; events are
cut at boundaries; recall is cue-driven, spreads through associations and brings
neighbouring moments with it; episodes become knowledge in sleep.

- **A situation model the brain keeps.** Planned in §8.
- **Chunks cut at events.** Close a chunk at a change of subject or of who is
  present (and, with the situation model, when the note changes), not at 350
  tokens: 84% of lab chunks close at the cap mid-conversation, which is what the
  overlap, neighbour and tail work compensates for.
- **People and place as recall cues.** The people present and the place match
  the chunk's own (audience, stored place) as cues of their own, as context
  reinstatement does for people; today they only lift lines that also match
  words, and the stored place is unused. Who said what could go the same way:
  speaker names out of chunk and query vectors alike, so a vector carries only
  the topic, and a chunk whose speakers match the stimulus's lifted by a weight
  of its own, which can count less where a small cast talks in every chat (the
  engineered set, where names cost 5 of 86).
- **Consolidated episodes in sleep.** At night, join the day's chunks of one
  conversation back into whole events and write each as a short gist episode
  linked to its chunks; recall of anything older than a day returns gist (fewer
  tokens, less verbatim dialogue). It is also the shape for §1b (the night's
  review seeing the day's chats) and where facts like an allergy land in the
  wiki, which an inference needs.
- **Gist rendering of recalled episodes.** Show a recalled chunk as its gist and
  a few key lines rather than verbatim, from the situation notes or the
  consolidated episodes.
- **A running scene summary** for in-person scenes, if the situation model isn't
  enough for references many minutes back in a fast scene.

## Open questions

- **A recall boost from use.** People remember better what they recall or
  retell. Boost a chunk when it was used, not merely recalled (recall's
  precision is 0.55–0.70, so boosting what came back would reinforce its
  mistakes): the reply shares distinctive words with a recalled chunk (lexical
  similarity first), the character asked for it with `recall`, or the matter
  comes up again. Logging recalled-versus-used would also give a free relevance
  signal from real turns. How strong, and how long does it last?
- **The tail's cap.** The tail now has 2,000 tokens of its own (it used to get
  the card's size). Is that the right size when a busy scene fills it and the
  host's budget is tight?
- **How far back passive recall reaches.** 72 sim hours, older chunks fainter by
  `ln(1 + hours)` (§7); older matters come back through `recall`, the wiki, and
  (later) consolidated episodes. Is that enough for week-old promises?
- **What a precision target is.** Hits come first; recall's precision is
  0.55–0.70 on the real pool. How much irrelevant recall a character tolerates
  before it shows in their replies is for the conversation lab to say.
- **True recall.** Pooled labels only count misses some method surfaced. A full
  read of a few moments' whole histories would bound what all rankings miss.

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
