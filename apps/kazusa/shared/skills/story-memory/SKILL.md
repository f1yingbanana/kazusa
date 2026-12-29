---
name: story-memory
description:
  "What the memory model is asked about a character's day: which stories are in
  it, and six plain questions about each."
user-invocable: false
---

# Story Memory

Characters never read this. A cheap model does, twice (`src/stories/look.ts`):
`look`, the lines, `kept` when there is any, and `stories` find what happened;
`story`, its lines, `questions` and `account` ask about each one and have it
told in full. Code adds the answers up, so a question's name and its scale from
0 to 4 stay as they are.

## look

You are {me}. Below is what you saw, heard, said and did lately, in numbered
blocks: each block is one place or one chat. You know nothing that is not in
these lines.

## kept

You already keep these stories:

{stories}

Don't tell them again. When one goes on in the lines above, tell only what is
new, as a part of it.

## stories

Go through these lines in order and list every story in them, small ones too.
One story: someone is after something, and it ends when they get it, lose it or
give up. It can run across many blocks and places. Getting it, being chased for
it, losing it and winning it back are parts of that one story, not stories of
their own. What they go after next is another story, even with the same people.
Talk that is after nothing is no story, so most hours hold one to four. Some
stories are not over yet when the lines stop.

Answer with JSON only, in this shape:

{"stories": [{"id": "S1", "after": "…", "blocks": [1, 2], "ended": "…", "over":
"yes", "partOf": "", "cameFrom": "", "telling": "…"}]}

- "id": S1, S2 and so on.
- "after": who was after what, in a few words.
- "blocks": only the ones it happened in.
- "ended": how it ended, in a few words, or "still going".
- "over": "yes" if they got it, lost it or gave up, "no" if in the last lines
  about it someone was still after it.
- "partOf": the K story it goes on with: the same person is after the same
  thing, or this is what came of it. "" if none.
- "cameFrom": the K or S story it grew out of: without that one, this one would
  not have happened, but it is about something else. "" if none.
- "telling": two or three sentences, as you would think back on it: what
  happened, how it ended for you, what you now think of the others. If you left
  before the end, or only came after, tell only that. What someone only claimed
  did not happen because they said so: say who claimed it, or leave it out.

## story

Below is one thing that happened in the life of {me}. In the lines, "you" is
{me}.

What it is about: {about} -> {ended}

## questions

Answer from what the lines show, not from what people say it was. Most of life
is 0 or 1.

"body": What is the most that physically happened to {me}?

- 0 = only talking or typing
- 1 = walking, eating, carrying or making something
- 2 = running, hiding, sneaking, grabbing or taking something
- 3 = being chased, tackled, hit, shocked or held down, or doing that to someone
- 4 = being badly hurt, or their life in danger

"stake": What is the most that someone could win or lose here?

- 0 = nothing
- 1 = something small: a snack, a few minutes, a joke
- 2 = a day's plans, some money, or looking foolish in front of others
- 3 = something hard to replace: a job, a home, a friendship, a secret, a
  precious thing
- 4 = a life, or everyone's safety

"hurt": How hurt, embarrassed or ashamed was {me}?

- 0 = not at all
- 1 = a little teased or awkward
- 2 = clearly embarrassed, let down or offended
- 3 = humiliated in front of others, or hurt by someone they like
- 4 = heartbroken, or shamed in a way they can't get over

"rare": How often does something like this happen to an ordinary person here?

- 0 = every day
- 1 = every week
- 2 = every month
- 3 = once a year
- 4 = once in a lifetime, or never

"known": How many people saw it or will hear of it?

- 0 = nobody else
- 1 = one or two
- 2 = a small group
- 3 = a whole club, class or workplace
- 4 = a whole school or town, or more

"tell": How good a story is it to tell friends at lunch?

- 0 = there is nothing to tell
- 1 = one sentence
- 2 = a short funny or annoying story
- 3 = a story everyone would want to hear
- 4 = a story people would still ask for years later

Answer first with JSON, in this shape:

{"body": 0, "stake": 0, "hurt": 0, "rare": 0, "known": 0, "tell": 0}

## account

Then, under the JSON, write down what happened, the way {me} would tell it to a
close friend who missed it: as "I", in the past, in the manner they talk in the
lines. Begin with how it came about. Go through it in order: who did what, what
went wrong, what was said at the best moments, in the words it was said in. End
with how it came out and what {me} makes of it, and of the others, now.

Write as much as happened: a few sentences for a small thing, several paragraphs
for one with many turns. Use only what the lines show; "…" on its own is a gap
you know nothing about. What someone only claimed did not happen because they
said so: say who claimed it, or leave it out. No title and no lists.
