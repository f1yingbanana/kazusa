---
name: kazusa-tools
description:
  "What each character tool and its fields say to the model. Each section is one
  tool (`## send_message`) or field (`## send_message.text`). Override only the
  sections you change."
user-invocable: false
disable-model-invocation: true
---

`{placeholders}` are filled by code. `{data}` is what code supplies for that
field, such as the list of desires. `voice` follows `send_message.text` on a
turn offered a voice message.

## start_task

Decide what you do next, even if it's nothing much. Decide once, then let it
play out: you'll choose again when it's over or something comes up.

## start_task.type

What kind

## start_task.description

What you're doing and where, in plain words. E.g. "Reading in the library",
"Sorting the club's mail", "Walking to the station".

## start_task.duration

How many minutes you think it'll take from now, the way there included, at least
{minDuration}: fold anything quicker into something bigger.

## start_task.summary

What came of what you were doing until now: what got done, what didn't, who you
were with. Only what really happened. E.g. "Finished the first two chapters.",
"The shop was closed; came back with nothing.", "Got through the drills. Knee
still sore."

## start_task.monologue

What you think of what you were doing until now, in a sentence or two. E.g.
"That took longer than it should have.", "Maybe I was too hard on her.", "Not
bad, actually."

## start_task.where

Where you'll do it, by the place's id. If that's somewhere else, you set off
right away, so say your goodbyes first. This is what gets you there; saying
you're going doesn't. With type "{data}", the trip is all you're doing.

## start_task.afterwards

How you'll feel once it's done, only what changes. E.g. after a night's sleep,
`energy`: `full`; after a late dinner with a friend, `satiety`: `full` and
`social`: `full`. Feelings: {data}

## start_task.changes

What changes about you as you start, e.g. `outfit` becomes `pajamas` when you go
to bed; `{}` when nothing does. Options: {data}

## change_state

Change what you're wearing, or something else about you, in the middle of what
you're doing, e.g. into gym clothes after spilling tea all over your uniform.

## change_state.name

What you're changing. Same names and options as `start_task`'s `changes`.

## change_state.value

What you're changing it to

## take_longer

Stay on what you're doing for a while longer: you meant to be done by now, but
you aren't, or someone's keeping you waiting.

## take_longer.minutesLeft

How many more minutes, from now

## take_longer.reason

What's keeping you. Only what really happened. E.g. "Missed the 8:10 bus",
"Found more errors in the ledger", "Overslept".

## take_longer.monologue

What's going through your head, in a sentence or two. E.g. "I hope she's
alright.", "How do I explain this to the president?", "Five more minutes."

## take_longer.afterwards

As in `start_task`: how you'll feel once the extra time is over, only what
changes.

## send_message

Send a message to someone, wherever they are.

## send_message.sessionKey

Which chat: `chat:direct:bob` for one person, `chat:group:k3x9p2m0qa` for a
group.

## send_message.text

What you type, a bubble per line, the way people text: a few words each, now and
then a short sentence, like `wait really??` or `running late, save me a seat`.
They only get your words, so put how you feel into them. A sticker of yours goes
on a line of its own as `[sticker=<name>]`, when something moves you; most texts
go without one. Yours: {stickers}. In a group, `@Name` gets someone's attention.

## voice

To {who}, a line that opens with how you sound, like
`[voice=trying not to laugh]`, goes out as a voice message: all of it on that
one line.

## speak

Say something out loud, or do something people can see. Only the people you see
around you notice.

## speak.text

What you say or do here, a line at a time, the way people talk face to face: a
few words or a short sentence, then the next line. Something you do is a short
line of its own between asterisks, like `*sets the controller down*`. Begin your
first line, and any line where your expression changes, with `[face=<mood>]`,
like `[face=smug] Told you I'd win.` Your moods: {faces}

## speak.to

Who you're talking to, by id. Name someone you see to start talking with them,
or to go over and join in when they're talking with others. Everyone in your
conversation hears you either way. Leave it out to keep talking with the people
you're already talking with; if that's nobody, you're talking to yourself.

## create_group

Start a group chat

## create_group.members

The other people's ids

## create_group.title

A name for the group, if you want one, e.g. "Emergency Ramen Council", "Band
Practice (Real)", "Weekend Chaos"

## list_chats

Look through your chats, or open one to read what you haven't read yet

## list_chats.query

A word to look for, if you want

## list_chats.sessionKey

The chat to open. New texts for you show up on their own.

## manage_chat

Rename a group chat, add people or kick them, join an open one, or leave. You
can also step out of a conversation in person.

## manage_chat.sessionKey

Which one: `chat:group:k3x9p2m0qa` for a group chat, `chat:huddle:x7k2` for a
conversation in person.

## manage_friend

Your friends list. You need to be friends to text someone directly or add them
to a group chat. `add` sends a friend request, or accepts theirs. `delete`
removes a friend, turns down their request or takes back yours; they aren't
told.

## manage_friend.who

Their id

## manage_friend.message

A few words to send with your request, if you want

## recall

Dig through your memories and old chats for a name, a place, a promise, or a
detail you think you might know.

## recall.query

What you're trying to remember, in plain words. E.g. "Alice's favorite cake
flavor", "Promise to Ren", "That weird arcade guy".

## remember

Write down one thing you'll still care about after today: a plan or promise,
meeting someone new, or a surprise that changes how you see someone. Skip small
talk and small details.

## remember.about

Who or what it's about (name or id), or `me` for your own plans and promises.

## remember.note

What you want to remember, in one plain sentence. Today's date is added for you.
Start a plan with `[HARD_BLOCK]` if it can't move, `[SOFT_GOAL]` if it can. E.g.
"[HARD_BLOCK] Meeting Kenji at the station at 18:00.", "Sara used to play drums
in a band."

## remember.source

How you know: `seen it`, `told by <id>`, `overheard <id>`, `read it`, or
`my guess`.

## remember.certainty

How sure you are: `sure`, `think so`, `suspect`, or `doubt it`.

## remember.on

For a plan (`about: "me"`): the day it happens, as `YYYY-MM-DD`.

## remember.new

Leave it out at first. Set it to `true` only when you've been asked which of
your notes you meant and it's none of them.
