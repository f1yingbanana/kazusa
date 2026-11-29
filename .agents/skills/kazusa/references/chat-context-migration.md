# Roleplay context and chat retrieval migration

Reduce the amount of old dialogue in character prompts. In v3, chat and activity
history made up 85% of Kikyou's prompt text. An eight-hour cutoff still retained
672 of 684 records for late Subaru. Compare shorter prompts on the same scenes
before attributing any change in character voice to retrieval.

## 1. Keep the prompt boundary

- [x] Kazusa supplies the roleplay system prompt. It renders the full authored
      wiki card and resolves wiki links to page names. NakedClaw suppresses host
      boilerplate, auto timestamps, and model identity text. Kazusa simulation
      time remains part of the scene.
- [x] Keep the original tool contracts, including `talk` for huddle membership
      and `send_message` for both in-person speech and phone texts. Use the
      existing addresses. The native host owns the tool loop.
- [x] Pin chat history for the admitted run. Current sends and their receipts
      belong to the pending exchange and appear in history on the next turn.

## 2. Cut verbatim history

- [ ] Keep the full authored character card and stable RP guidance in the system
      text. Keep native schemas in the provider's tools field. `kazusa-tools`
      supplies descriptions and field help. Preserve deterministic order and
      stable schemas when capabilities stay the same. The provider controls
      how tool definitions are placed in its cacheable prefix. Measure cache
      reads without changing the run budget. Aim for two or three tool calls
      for an ordinary reaction.
- [ ] Start the turn snapshot with full authored `MEMORY.md` and its dated
      plans. Order the remaining sections from slower to faster changing:
      relevant wiki recall, optional earlier episodes, recent activity outcomes
      from the last 24h, other-chat previews, current place/presence, activity,
      desire and states, then the active chat tail. Log tokens by section.
      NakedClaw appends the incoming stimulus as a user message after Kazusa's
      context, followed by the native tool exchange and any adopted steers.
- [ ] Active chat tail: use up to the last hour of the triggered chat, capped at the character
      card's estimated token size. Keep a contiguous newest tail. Count the
      incoming text against the same budget and share it across chats when
      several trigger a turn. Keep oversized new input and trim older lines
      first. Idle and task-only wakes get no verbatim tail. Exclude pending
      stimuli and current-run sends already carried by the host by source ID.
- [ ] Give other chats a small inbox preview: title, members, last sender and up
      to 50 tokens of the last line. Limit the number of rows: 1h if last sender is the character themselves, 16h otherwise. This
      preserves awareness of unrelated requests and commitments even when they
      have no lexical or semantic overlap with the current stimulus.

## 3. Retrieve wiki knowledge and earlier episodes together

- [ ] Reuse the wiki pipeline and its retrieval cues when adding episode
      recall. Physically present people, place and incoming senders seed candidates.
      New stimuli, ongoing or recent activity, and dated plans supply
      independent search text. Preserve the wiki pipeline's owner and
      knowledge-depth checks, per-concern caps, rank fusion, and rendering
      of complete eligible entries within the budget.
- [ ] Create a rebuildable per-world SQLite episode index from canonical
      messages. Store stable source IDs, sequence ranges, simulation times,
      medium, conversation, location when available, and a resumable checkpoint.
      Process bounded batches outside the delivery lock, and catch up after
      missed notifications from the checkpoint. Publish consistent index updates
      and handle backfill, failed jobs, repair and deletion.
- [ ] Group messages in conversation acceptance order, with simulation time for
      gap detection. Start with 300–400 token chunks, a 30 simulation minute
      silence boundary and 3 overlapping lines. Audience
      changes are hard boundaries. Use frozen audience for read authorization.
      Use only those same lines for derived metadata. Apply eligibility before
      ranking and on every graph hop across all data sources.
- [ ] Start episode recall with local BM25 and exact entity matching over the
      last 72 simulation hours. Extend semantic retrieval to episode chunks
      using the existing embedding provider and content-hash/model-version cache
      when available. Embed new episodes in the background. Reuse existing query
      vectors where ready and serve lexical results when an episode vector or
      embedding provider is unavailable. Inject three useful episodes in total,
      under a separate recall budget. Dedupe hot-tail and overlapping episodes by
      removing covered lines from the hot-tail.
- [ ] Link adjacent episodes and match wiki entities by embedding and lexical
      analysis (need to be careful with how we do this to not link irrelevant pages), and further, when an episode is embedded, link cosine similar wiki pages. Link personal wiki entries as well for both, limited to all witnesses, and ensure that retrieval will filter wrong personal wiki access. Keep wiki and episode scores comparable through per-source
      ranking and fusion. Evaluate episode recency and diversity separately from
      wiki relevance. A 24-sim-hour half-life is a candidate.
- [ ] Create or rename a tool to serve as chat_search, which allows characters to query exactly what happened in chat history in the exact same way, without the decay.

## 4. Validate and roll out

- [ ] Compare the smaller dialogue layer before switching on episode recall. Use
      the same scenes and models as the 16-hour path, with the eight-hour
      control where useful. Compare prompt bytes/tokens by layer, active
      verbatim/card ratio, cache reads, ordinary tool calls, and median and tail
      latency. Score character voice and realism using the same rubric.
- [ ] Cover idle and deadline wakes, multiple phone chats, a four-person huddle,
      native and send-carried steers, provider retries, oversized messages,
      failed activities, and sleep. Test that each huddle member's query gets
      canon plus their own impressions and that inaccessible wiki and chat
      records never enter the ranked candidate set. Verify receipts survive
      continuations and model-visible historical speech appears once.
- [ ] Build the new index additively, backfill in bounded batches, and keep the
      existing assembly path selectable for rollback. Measure index lag,
      retrieval precision and missed commitments. Run a longer controlled
      simulation before claiming less drift.

See [context assembly](context_engine.md), [messaging](messaging.md), and
[wiki retrieval](memory.md#72-retrieval-prefetch).
