# Gate lab

Replays the attention gate (Jev's `wake_decision`) on moments a run recorded,
with the shipped rubric or a variant, and scores the answers against blind
labels. `gate.mts` has the usage in its header: `cases`, `packets`, `run`,
`score`.

How a set is made: the run's `decisions.sqlite` (only ignored and deferred
decisions were kept, with their lines, activity and time) is cut into strata
(addressed while asleep, direct chats, guests, group lines naming them, group
lines not naming them with and without a question, banter, stickers), 30 cases
each, at most three a character per stratum. Each case is rebuilt with the
plugin's own `assembleDecisionBatch` from the run's `messages.sqlite`: the
chat's earlier lines as the character received them, where the conversation
stood, the character's card and `MEMORY.md`, and their activity.

Labels: three blind judges per case, given what a person would see (who, doing
what, the chat, the new lines) and nothing the gate is told, answer
REACT_NOW, LATER or LET_PASS. `score` maps them to WAKE, DEFER and IGNORE.

Limits: memories and wiki are the world's now, not at that moment; what came
to mind is left out; every case is an idle brain. The run is the proof.

## Results, v6 (2026-12-09)

240 cases, judges unanimous on 194.

| Variant | Addressed: WAKE or DEFER | Not addressed: IGNORE or DEFER | Judges let it pass: IGNORE or DEFER | Agreement with judges |
|---|---|---|---|---|
| v19, as in v6 | 64% | 92% | 93% | 53% |
| v19 with the facts | 66% | 97% | 97% | 56% |
| v20 without the facts | 98% | 92% | 80% | 68% |
| v20 with the facts | 100% | 98% | 83% | 70% |
| v20b with the facts | 97% | 98% | 90% | 73% |
| v20c with the facts (shipped) | 92% | 98% | 89% | 74% |

v20b adds to v20 that a line which only closes, thanks or signs off, or a
sticker alone, asks nothing even in a direct chat (v20 woke for 11 of them).
v20c adds that someone asleep wakes for nothing that can wait; the only change
it made here is that more stickers sent to them pass unanswered (57% to 73%).
Addressed lines to sleepers: 30 of 30 DEFER (v19: 27 DEFER, 2 WAKE, 1 IGNORE).
