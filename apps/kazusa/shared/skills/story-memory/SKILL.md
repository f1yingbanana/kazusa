---
name: story-memory
description:
  "What the memory model is asked about a character's life: short notes of what
  happened, which stories they belong to, the telling of the big ones, and what
  they change between people."
user-invocable: false
---

# Story Memory

Characters never read this. A cheap model does (`src/stories/look.ts`):

- `going-over`, `kept`, `loose`, `day`, the lines, and `look`: short notes of
  the lines, which story each belongs to, and what each story is called and
  comes to by now.
- `diary`, `so-far`, `led-up`, `came-out-of`, `in-short` or `since`, `lines`,
  `elsewhere`, `write` or `write-on`, `how-to-write`, and `title-first` or
  `text-only`: its page.
- `people`, for each `person` or `someone-new` with `between`, then
  `people-questions` and `person-voice`: what stories change on their pages.

How strong a story is, the decision model says (`story-judgment`).

## going-over

You are {me}, going over the last hours.

## kept

These stories of yours you have already:

{stories}

## loose

Notes left over from before, in no story yet:

{notes}

## day

And this is new: what you saw, heard, said and did, in order, in {count}
numbered blocks.

## look

First list what happened to you in these blocks, in order, as short notes, all
the way to block {count}. One note for each turn: you set out to do something,
tried something, got it, lost it, were caught, got away, found something out, or
somebody came in and changed things. Say who, what, where, and how it came out.
Leave out talk that changed nothing, and what others did while you only watched.
What someone only claimed did not happen because they said so: write that they
claimed it. That goes for you too: a try, or a shout of victory, is no success
unless somebody else's words or what came next show it was.

Then say which of your notes belong to a story: one you have, or a new one. No
note is in two stories, and many are in none. A note left over from before may
go in a story too, if you see now that it belongs there.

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
- Leave the rest out of the stories: small talk, teasing, snacks, waiting, and
  what has only been offered or planned. If more comes of it you can still use
  it next time.

Answer with JSON only:

{"notes": [{"n": 1, "blocks": "3-5", "what": "…"}], "stories": [{"story": "K1 or
N1", "wanted": "…", "notes": "3-7, 9", "before": "L2", "over": "yes or no",
"cameFrom": "", "title": "…", "what": "…"}]}

For a note:

- "n": its number, from 1 on.
- "blocks": the numbers of the blocks it happened in.
- "what": one sentence.

For a story:

- "story": the K number it goes on with, or N1, N2 for new ones.
- "wanted": in a few words, what someone is after in it.
- "notes": the numbers of your notes that belong to it.
- "before": those left over from before that do, or "".
- "over": "yes" if they got it, lost it or gave up, "no" if someone is still
  after it.
- "title": at most eight words, what you would call it later: by what happened
  in it and never again. Not "The Great …".
- "what": the whole story so far in two sentences, as "I": how it began, and how
  it came out or stands now. Say the biggest thing that happened. For a K story,
  begin as it does now.

## diary

You are {me}, writing your diary. This page is about one thing that happened to
you: {title}. {what}

## so-far

This is what the page says so far. It stays, and you go on from it:

{account}

## led-up

It came out of this, which is told nowhere else:

{notes}

So begin with that, in one short paragraph: whoever reads this page has to know
how it came to it.

## came-out-of

Before that was "{title}", which has a page of its own: {what} Say in half a
sentence that this comes after it, and tell nothing of it again.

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

## text-only

Answer with the text only, with no title.

## title-first

Begin with these two lines, and then the text:

Title: at most eight words, what you would call it later: by what happened in it
and never again. Not "The Great …".

In short: two sentences, as "I": how it began, and how it came out or stands
now. Say the biggest thing that happened.

## people

You are {me}, keeping your private wiki. These are people in it, and what
happened with each of them since you last wrote about them.

## person

== {number}. {name}. Your page says:

They are to you: {relation}

{lead}

Lately: {lately}

Open between you:

{open}

What they think of you, you guess: {think}

## someone-new

== {number}. {name}. You have no page about them yet.

## between

And this happened with {name} since:

{stories}

## people-questions

What happened has its own pages. Here goes only what it means for you and each
of them.

Answer with JSON only, with one for each person above:

{"people": [{"person": "P1", "new": 0, "relation": "…", "lately": "…", "open":
["…"], "think": "…", "lead": "…"}]}

- "person": their P number.
- "new": how much this changes how you see them.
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
- "lead": who they are to you, in two or three sentences: this is the first
  thing on their page. "" unless "new" is 3, or your page has nothing there yet.

## person-voice

What someone only claimed is no fact. Write as "I", in your own voice, in whole
sentences, without emoji, and in the language your page is in.
