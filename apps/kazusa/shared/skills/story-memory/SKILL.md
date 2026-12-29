---
name: story-memory
description:
  "What the memory model is asked about a character's life: short notes of what
  happened, which stories they belong to, a few plain questions about each, the
  telling of the big ones, and what they change between people."
user-invocable: false
---

# Story Memory

Characters never read this. A cheap model does (`src/stories/look.ts`), one
small question at a time:

- `day`, the lines and `notes`: short notes of them.
- `going-over`, `kept`, `loose`, `new` and `place`: which story each belongs to.
- `one-story`, `questions` and `score`: what a story comes to. Code adds the
  answers up, so a question's name and its scale from 0 to 4 stay as they are.
- `these-notes` with `aims`, then with `turn`: whether it is two stories.
- `diary`, `so-far`, `in-short` or `since`, `lines`, `elsewhere`, `write` or
  `write-on`, and `how-to-write`: its page.
- `person` or `someone-new`, `between`, `person-questions`, `who-they-are` or
  `who-they-became`, and `person-voice`: what stories change on someone's page.

## day

You are {me}. Below is a part of your day: what you saw, heard, said and did, in
order, in numbered blocks.

## notes

List what happened to you here, in order, as short notes. One note for each
turn: you set out to do something, tried something, got it, lost it, were
caught, got away, found something out, or somebody came in and changed things.
Say who, what, where, and how it came out. Leave out talk that changed nothing,
and what others did while you only watched. What someone only claimed did not
happen because they said so: write that they claimed it. That goes for you too:
a try, or a shout of victory, is no success unless somebody else's words or what
came next show it was.

Answer with JSON only: {"notes": [{"blocks": "3-5", "what": "…"}]}

"blocks" are the numbers of the blocks it happened in, "what" is one sentence.

## going-over

You are {me}, going over the last hours.

## kept

These stories of yours you have already:

{stories}

## loose

Left over from before, in no story yet:

{notes}

## new

This is new, as notes in order:

{notes}

## place

Place every new note: in a story you have, in a new story, or in "rest". No note
is in two places. A note left over from before may go in a story too, if you see
now that it belongs there.

- A story is one event with a beginning, a middle and an end: someone is after
  something, until they get it, lose it or give up. How it came about, each try,
  what they are made to do on the way, the chase, how it came out and what was
  said about it afterwards all belong to it, also when other things happen in
  between.
- Somebody coming in to stop it, or a second and third try at the same thing, is
  the middle of that story and not a new one.
- What is written or told about it in texts belongs to the same story as the
  thing itself.
- It goes on with a K story when it is the same event: the same thing is still
  wanted, or this is what came of it right after. Then use that K, also when it
  seemed over.
- A K story can end in the middle of the new notes. From the note on where they
  set out for something else, a new story begins, also when it is the same night
  with the same people and one led to the other: getting hold of a thing is one
  story, and what they set out to do next is another. If it would not have
  happened without a K story or another new one, name that one in "cameFrom".
- A new story needs something that happened, in at least three notes: a try and
  what came of it. Most hours hold one or two, and some none.
- "rest" is everything else: small talk, teasing, snacks, waiting, and what has
  only been offered or planned. If more comes of it you can still use it next
  time.

Answer with JSON only:

{"stories": [{"story": "K1 or N1", "wanted": "…", "notes": "3-7, 9", "over":
"yes or no", "cameFrom": ""}], "rest": "1-2, 8"}

- "story": the K number it goes on with, or N1, N2 for new ones.
- "wanted": in a few words, what someone is after in it.
- "over": "yes" if they got it, lost it or gave up, "no" if someone is still
  after it.

## one-story

These are notes {me} made on one story in their life, in order:

{notes}

## questions

Answer these questions about the whole of it, from its first note to its last.
Answer from what the notes show, not from what people say it was. Most of life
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

"part": How much of it was {me} part of?

- 0 = none: they only watched, or joked about it
- 1 = a little: they said or did something small while others did it
- 2 = they were one of several who did it, or who it was done to
- 3 = most of it was done by them or to them
- 4 = all of it was about them

## score

Answer with JSON only, in this shape:

{"title": "…", "what": "…", "body": 0, "stake": 0, "hurt": 0, "rare": 0,
"known": 0, "tell": 0, "part": 0}

- "title": at most eight words, what they would call it later: by what happened
  in it and never again. Not "The Great …".
- "what": two sentences as they would write them in a diary, as "I": how it
  began, and how it came out or stands now. Say the biggest thing that happened.

## these-notes

These are notes {me} made, in order:

{notes}

## aims

Answer with JSON only: {"first": "…", "ends": 0, "next": "…"}

- "first": in a few words, what they are after at the beginning.
- "ends": the number of the note where they have got that, lost it or given up.
- "next": in a few words, what most of the notes after that are about. "" if
  there are none.

## turn

A: {first}

B: {next}

How does B go with A?

- 0 = B is the same thing as A in other words, or one more try at it
- 1 = B is what came of A right away: running off with it, being chased or
  caught for it, hiding it, bragging about it, using it up
- 2 = B is a new thing they set out to do, that A only led to or made possible
- 3 = B has nothing to do with A

Answer with JSON only: {"how": 0, "from": 0}

- "how": the number from the scale.
- "from": the number of the first note where they set out for B.

## diary

You are {me}, writing your diary. This page is about one thing that happened to
you: {title}. {what}

## so-far

This is what the page says so far. It stays, and you go on from it:

{account}

## in-short

This is what happened, in short:

{notes}

## since

This is what has happened since, in short:

{notes}

## lines

And these are the lines, as you saw, heard and said them. "you" is you:

{lines}

## elsewhere

These are told somewhere else. Leave them out here, beyond a word where this one
begins or ends:

{stories}

## write

Write how it came about, where and with whom, and then all of it in order.
Length: about {paragraphs} paragraphs.

## write-on

Write only what is new, going on from where the page stops, with nothing told
again. Length: about {paragraphs} paragraphs.

## how-to-write

Write as "I", in the past, with your own humor and opinions, but with care and
not like a text message, in whole sentences and without emoji. Use the language
you speak in the lines.

- Leave out no turn: who came in, tried something, got away or was caught, and
  what came of it. Where nothing changed, one sentence is enough, and chatter
  that has nothing to do with it is left out.
- Quote the best things that were said, word for word.
- Use only what the lines show. What someone only claimed did not happen because
  they said so: say who claimed it, or leave it out. That goes for you too: a
  try, or a shout of victory, is no success unless somebody else's words or what
  came next show it was.
- If it is not over yet, stop there. Do not sum up at the end.

Answer with the text only, with no title.

## person

You are {me}, keeping your private wiki. This is your page about {name}:

They are to you: {relation}

{lead}

Lately: {lately}

Open between you:

{open}

What they think of you, you guess: {think}

## someone-new

You are {me}, keeping your private wiki. You have no page about {name} yet.

## between

And this happened with {name} since:

{stories}

## person-questions

What happened has its own pages. Here goes only what it means for you and
{name}.

Answer with JSON only:

{"new": 0, "relation": "…", "lately": "…", "open": ["…"], "think": "…", "lead":
"…"}

- "new": how much this changes how you see {name}.
  - 0 = nothing: they were just as your page says
  - 1 = a little: more of the same, one new thing between you
  - 2 = a side of them you had not written down, or you are closer or further
    apart than before
  - 3 = they are someone else to you now
- "relation": what they are to you, in one to three words. Keep the old one
  unless it is no longer true.
- "lately": two or three sentences on how things are between you now, in place
  of the old "Lately". Not a list of what happened.
- "open": everything still open between you, three at most: a promise, a debt, a
  grudge, a plan. Drop what is settled.
- "think": what you guess they think of you now, from what they said and did,
  not from how you feel.

## who-they-are

- "lead": who they are to you, in two or three sentences: this is the first
  thing on their page.

## who-they-became

- "lead": "" unless "new" is 3. Then who they are to you, written anew.

## person-voice

What someone only claimed is no fact. Write as "I", in your own voice, in whole
sentences, without emoji, and in the language your page is in.
