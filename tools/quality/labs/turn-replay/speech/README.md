# Speech replay set

What PR 9 (speech as one string) was measured with. 500 recorded v6 chat
prompts (`set.jsonl`, drawn at random with seed 9 from the 27,580 in
`old-worlds/world-v6-2026-12-06/.state/recorder/prompts`), sent again to the
world's model with the speech tools swapped, every tool call followed with a
neutral result, up to four model calls a run.

- `render-tools.mjs <checkout>` writes the speech tools as that checkout words
  them; `variant.py` (the turn-replay variant contract, `SPEECH_TOOLS=<that
  file>`) puts them in each recorded prompt with the character's own stickers
  and faces.
- `score.mjs` runs each speech call through the code that would have run it
  (`conversations.ts` of `main`, repairs and all, or of the branch) and keeps
  the bubbles delivery would send.
- `metrics.py` reports, on the runs every variant answered: refused calls by
  reason, runs whose speech went into closing text instead, words per bubble,
  markup left in delivered lines, and stickers.

The replay keeps rendered prompts, so history in them is v6's: days 5 to 7,
long lines and old markup included. Length and copying are proven by a lab
window, not here.
