---
name: kazusa-tools
description:
  "What each character tool and its fields say to the model. Each section is one
  tool (`## send_message`) or field (`## send_message.messages`). Override only
  the sections you change."
user-invocable: false
disable-model-invocation: true
---

`{placeholders}` are filled by code. `{data}` is what code supplies for that
field, such as the list of desires.

## start_task

Do something. Anything you do counts as a "task", including "doing nothing".

## start_task.type

What kind

## start_task.description

A short description in your own words, e.g. "Grabbing iced coffee at the corner
cafe", "Fighting hordes of slime girls", "Practicing riffs with headphones on".

## start_task.duration

How long you think it'll take, at least {minDuration} (otherwise make your plan
broader)

## start_task.summary

How did the previous thing you were doing go? Look up your notes. Be creative,
but do not invent interactions with others. E.g. "Did not get a coffee. Forgot
my purse and found out at the counter.", "One of the slime girl asked me a
philosophical question. Stopped killing them and started pondering about the
meaning of life.", "Practiced for 2 hours uninterrupted."

## start_task.monologue

One or two sentences of what you thought about the previous task. E.g. "Ahh I
NEED MY COFFEE SO BAD...that was sooo embarrassing...", "M...maybe I...I need to
treat them better >.< I didn't think them as living beings before...", "Pesky
brother isn't home at once...Man I feel like a ROCKSTAR!"

## start_task.where

When type is "{data}", this is where you are heading to. Otherwise this is where
you will do your task at.

## start_task.afterwards

Which of your desires will shift once you do this, written as
`current→afterwards`. Only include the ones that actually move, e.g. crashing
into bed: `{ "energy": "low→full" }`, or devouring a late-night ramen bowl:
`{ "hunger": "low→full", "mood": "low→high" }`. Desires: {data}

## start_task.changes

Anything about you that changes the moment you start this task, like slipping
into comfy clothes for bed: `{ "outfit": "pajamas" }`, or throwing on a raincoat
before heading out: `{ "outfit": "raincoat" }`; `{}` when nothing changes.
Options: {data}

## change_state

Switch up what you're wearing or any other state right in the middle of what
you're doing (like spilling iced matcha all over your school uniform so changing
into gym clothes).

## change_state.name

Which state you're changing. Same names and options as `start_task`'s `changes`.

## change_state.value

What you're changing it to, in the format that state expects.

## delay_task

Not done yet? Stick with what you're doing a bit longer and give your new best
guess.

## delay_task.minutesLeft

How much longer?

## delay_task.reason

Why was it delayed? Look up your notes. Be creative, but do not invent
interactions with others. E.g. "Someone got pushed on the tracks during morning
commute", "Alice was clingy and prevented me from getting out of bed",
"Overslept, ignored alarm".

## delay_task.monologue

One or two sentences of what was running through your head right now. E.g. "THAT
WAS TERRIBLE I HOPE SHE WAS OK!", "Oh man how am I supposed to explain this to
my boss...", "NOOOOO I HAVE AN EXAM TODAY!!"

## delay_task.afterwards

Same deal as `start_task`: only the desires that shift from staying at this
longer, written as `current→afterwards`.

## send_message

Text someone on your phone. Typing takes a moment: you have to still be in the chat
while it sends, so leave a chat only after your last text to it.

## send_message.sessionKey

Which chat it goes to, e.g. `chat:direct:bob` or `chat:group:k3x9p2m0qa`

## send_message.messages

What you want to text, as short phone bubbles of a few words or a sentence
(`["wait really??", "running 5 min late, save me a seat"]`). Nobody can see you
over the phone, so express yourself in words or send a sticker. Stickers need to
be in a separate message item, and send them ONLY when you feel strongly towards
something, e.g. `["Wait, seriously?!", "[sticker=surprised]"]`. DO NOT SPAM
STICKERS. Most messages don't need one, send at MOST one per call, UNLESS you
feel VERY STRONGLY about something! Available stickers: {stickers}. In a group,
`@Name` gets someone's attention (`["@bob wait for me!!"]`) and may be used when
multiple people are speaking at once. Do not enclose your messages in quotes.
You only need to write the body of your chat messages here.

## speak

Say something out loud or perform an action to the people you're with. Saying
it takes a moment, and only people still with you hear it: say goodbye before
you set off, not on the way.

## speak.messages

What you say or do, as natural spoken lines of a sentence or two. Separate
actions and speech into separate items. Wrap actions in asterisks, e.g.
(`["*drops onto the couch*", "My feet are killing me."]`,
`["Over here!", "*waves from across the room*"]`). Start your first line (and
any line where your expression changes) with `[face=<mood>]`, e.g.
`"[face=smug] Told you I'd beat your high score."`. Available moods: {faces}

## speak.to

Character IDs of the people here you're talking to. Everyone in your
conversation hears you either way. Naming someone who's chatting elsewhere walks
you over to join them; someone on their own joins you. Optional! Leave it out to
keep talking with whoever you're already talking with. Talking with nobody,
you're only thinking aloud: name someone to talk to them.

## create_group

Create a group chat

## create_group.members

The other characters' IDs

## create_group.title

Optional name for the group, e.g. "Emergency Ramen Council", "Band Practice
(Real)", "Weekend Chaos"

## list_chats

Look up your DMs and group chats, or open one to read what you haven't read
there

## list_chats.query

Optional search filter

## list_chats.sessionKey

A chat to open, like one in Your other chats, to read its unread lines. New
lines meant for you come to you without it.

## manage_chat

Rename a group chat, add or kick members, join an open group, or leave a group
chat or a conversation in person. Leave after your goodbye has gone out.

## manage_chat.sessionKey

The address of the group chat or conversation

## recall

Dig through your memories and chat history to recall a name, place, promise, or
a detail that you think you might know.

## recall.query

What you're trying to remember, in plain words. E.g. "Alice's favorite cake
flavor", "Promise to Ren", "That weird arcade guy".

## reflect

Only as you fall asleep for the night, going over your day (or when you're asked
to look back on hours someone else lived as you). Update your personal take on a
person, place, yourself or what happened today. Focus on people and feelings.
Awake, it does nothing: note what can't wait with `remember`.

## reflect.about

Who or what you're reflecting on (name or ID), `me` for yourself, or `today` for
the whole day.

## reflect.view

With `today`: how the day went in a few sentences, e.g. "Total disaster at the
cafe, somehow ended up debating ethics with a slime, and nailed that guitar riff
at midnight. Weirdest Tuesday ever." With `me`: how you've been feeling lately.

## reflect.add

What you now know of them that your view doesn't say yet (a side of them, a
habit, how they are with you), as you'd still put it next week: a sentence or
two in your own words. It joins your view; everything already there stays.

## reflect.replace

A line from your view, word for word, that stopped being true. Give what it is
now as `with`.

## reflect.with

What the `replace` line is now. Empty lets the line go.

## reflect.summary

Your one-line gut takeaway on them (or on `today`), e.g. "Loud, chaotic, somehow
always has my back." or "Exhausting day, still kinda glad it happened."

## reflect.relation

What they are to you in a few words, e.g. "best friend", "annoying rival",
"coworker I barely know", "judgy cafe person".

## reflect.openThreads

Unfinished tasks, promises, or lingering tension between you two. Replaces the
old list, so drop stuff that's already settled. E.g. "Still owe them an iced
latte", "Never actually apologized for snapping at rehearsal".

## reflect.theyThinkOfMe

What do you think how they see you? And how sure you actually are about it. E.g.
"Probably thinks I'm a total space cadet after today, pretty sure."

## reflect.goals

With `me`: what you want to do, get, or avoid in the long run. Replaces your
entire long-term goals list, e.g. "I want to stop being a virgin", "I want that
expensive diamond sword".

## reflect.dream

With `today`: one or two weird, playful dream sentences remixing bits of your
day, e.g. "I was shredding a guitar made of iced coffee while a council of tiny
slimes graded my technique on little wooden paddles."

## reflect.states

The states shown in the sleep prompt that shifted today for a memorable reason,
formatted just like the prompt asks.

## reflect.new

Only set `true` after checking the closest memory entries shown to you and
confirming you don't already have an entry for this subject.

## remember

Jot down one lasting note you'll actually care about past today: a real
`[HARD_BLOCK]` or `[SOFT_GOAL]` plan or promise, meeting someone new, or a
surprise that shifts how you see someone. Skip everyday small talk and minor
props.

## remember.about

Who or what this note is about (name or ID), or `me` for your own plans and
promises.

## remember.note

What you want to remember, in one sentence in your words (today's date gets
tacked on automatically). E.g. "[HARD_BLOCK] Promised Kenji I'd meet him at the
station at 6 PM sharp - DO NOT BE LATE I WAS LATE LAST TIME!", "Turns out Sara
used to play drums in a punk band?!"

## remember.source

How you know this: `seen it`, `told by <id>`, `overheard <id>`, `read it`, or
`my guess`.

## remember.certainty

How sure you are: `sure`, `think so`, `suspect`, or `doubt it`.

## remember.on

With `about: "me"`: the date a plan happens as `YYYY-MM-DD`.

## remember.new

Only set `true` after checking the closest memory entries shown to you and
confirming none of them already match.
