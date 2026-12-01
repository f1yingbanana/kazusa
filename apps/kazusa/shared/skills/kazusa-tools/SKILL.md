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

Start a new activity, or wrap up your current one and switch to the next.

## start_task.type

Category of the activity.

## start_task.description

What you are doing, phrased naturally in your own everyday style (e.g. "grabbing
iced coffee at the corner cafe", "napping on a sunny bench", "practicing riffs
with headphones on").

## start_task.duration

Planned duration in simulated minutes, at least {minDuration}.

## start_task.summary

Brief factual summary of how the previous activity went (including unfinished
parts), if there was one.

## start_task.monologue

Optional: one or two candid sentences of private inner thoughts in your own
voice, as plain text.

## start_task.where

Where this activity happens: a place from Where you are (ID or name), or your
own words for a spot right where you are. With {data}, it is where you are
heading.

## start_task.afterwards

Only the desires this activity shifts, each as current→afterwards, e.g.
sleeping: { "energy": "low→full" }. Desires: {data}

## start_task.changes

Tracked state changed by starting this activity, e.g. getting changed for bed: {
"outfit": "pajamas" }. {} when it changes none. Options: {data}

## change_state

Update what you are wearing or another self-changeable tracked state
mid-activity when something genuinely changes it.

## change_state.name

Which state to change; its values are as `start_task`'s `changes` describes.

## change_state.value

New value in the format that state expects.

## delay_task

Stay with your current activity longer by estimating how much time remains from
now.

## delay_task.minutesLeft

Simulated minutes from now until you expect to finish or check in again.

## delay_task.reason

Optional brief reason.

## delay_task.monologue

Optional: one or two candid sentences of private inner monologue in your own
voice, as plain text.

## delay_task.afterwards

Same as start_task: only the desires shifted by extending the activity, written
as current→afterwards.

## send_message

Speak aloud in person or send messages by phone (`sessionKey` determines which).
Bubbles deliver one at a time, and most turns only need one or two. Returns
`delivered` (or `pending`), or if cut off mid-send, how many bubbles were `said`
`of` them, what was `heard`, and what interrupted you.

## send_message.sessionKey

The chat's reply address, e.g. chat:direct:bob or chat:huddle:k3x9p2m0qa.

## send_message.messages

Your ordered text bubbles in your voice. By text: short phone bubbles of a few
words or a sentence (`["wait really??", "running 5 min late, save me a seat"]`).
Aloud: natural spoken lines of a sentence or two. Any visible action MUST sit
alone in its own array item wrapped in asterisks
(`["*drops onto the couch*", "My feet are killing me."]`,
`["Over here!", "*waves from across the room*"]`). {data}

## send_message.faces

Face to face only, begin your first spoken line in a huddle (and any line where
your mood shifts) with `[face=<mood>]`. Available moods in what you are wearing:
{faces}.

## send_message.stickers

By text only, send a standalone item `[sticker=<name>]` (never combined with
words in the same item, e.g. `["Wait, seriously?!", "[sticker=surprised]"]`)
when a reaction fits or your mood shifts. Skip repeating the same mood
back-to-back unless the feeling is strong. Available stickers in what you are
wearing: {stickers}.

## send_message.stickers-as-moods

the same names as the moods

## create_group

Start a phone group chat with two or more people and get its address (for one
person, message `chat:direct:<id>` directly).

## create_group.members

Other agent or human IDs; you are included automatically.

## create_group.title

Optional group name.

## talk

Turn to specific people in your current location to talk aloud. Walks over to
join their huddle if they are in one, splits off a side huddle if they are a
subset of yours, or starts a new huddle if they are talking with nobody. Returns
the huddle address.

## talk.members

IDs of people physically present here whom you are turning to.

## list_chats

Find your current direct and group chats by optional title, member ID, or
session key.

## list_chats.query

Optional search filter; omit to list all your chats.

## manage_chat

Rename a group chat, add or remove group members, join an open group, or `leave`
a group chat or in-person huddle (leaving a huddle steps back while staying in
the same place).

## manage_chat.sessionKey

Address of the group chat or in-person huddle.

## recall

Only the main things come to mind by themselves. When something comes up that
you can't quite place (a name, a promise, what happened last time), think back
before you answer: one specific topic, like "what I promised Kai on Friday" or
"the café we tried last week", not everything at once.

## recall.query

The one thing you're trying to remember, in plain words.

## look_up

Check a public source for common-knowledge facts you don't know.

## look_up.topic

Topic to look up.

## reflect

Used only when prompted to review your day (going to sleep or looking back on
recent hours): update your personal view of a person, place, or topic, yourself
(`me`), or `today`. Focus on people, feelings, and takeaways rather than
temporary room objects.

## reflect.about

Who or what by name or ID, `me` for yourself, or `today` for the day.

## reflect.view

How you see them now, written candidly in your everyday first-person voice.
Because it replaces your old view, keep your core history and dynamic intact
while folding in what changed. With `me`: how you feel lately. With `today`: how
the day went in a few natural sentences.

## reflect.summary

One-line personal takeaway on them (or on `today`).

## reflect.relation

What they are to you in a few words (e.g. "best friend", "annoying rival",
"coworker I barely know").

## reflect.openThreads

Unfinished personal business, promises, or tensions between you (replaces the
old list; drop settled trivia).

## reflect.theyThinkOfMe

Your honest guess at what they think of you and how sure you are.

## reflect.goals

With `me`: what you want to do, get, or avoid in the long run. Replaces your
entire long-term goals list.

## reflect.dream

With `today`: one or two strange or playful dream sentences remixing moments
from the day.

## reflect.states

Only states shown in the sleep prompt that genuinely shifted today for a
memorable reason, formatted as instructed.

## reflect.new

Set `true` only after checking the closest memory entries shown to you and
confirming you have no existing entry for this subject yet.

## remember

Save one lasting note past today: a concrete `[HARD_BLOCK]` or `[SOFT_GOAL]`
plan/promise, meeting someone new, or something surprising that shifts how you
see someone. Skip routine small talk and minor props.

## remember.about

Who or what it concerns by name or ID, or `me` for your own plans and promises.

## remember.note

What to remember in one natural sentence in your own voice (today's date is
added automatically).

## remember.source

How you know: `seen it`, `told by <id>`, `overheard <id>`, `read it`, or
`my guess` (defaults to `seen it`).

## remember.certainty

How sure you are: `sure` (the default), `think so`, `suspect`, or `doubt it`.

## remember.on

With `about: "me"`: the date a plan happens as YYYY-MM-DD (defaults to today).

## remember.new

Set `true` only after checking the closest memory entries shown to you and
confirming none of them match.
