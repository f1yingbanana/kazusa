---
name: kazusa-results
description:
  "What a character is told when a tool call is refused, and what an activity
  change says (its record and its result). Each section is one result. Override
  only the sections you change."
user-invocable: false
disable-model-invocation: true
---

What crosses someone's mind when something happens or can't: what they see or
remember, never how the game works. `{placeholders}` are filled by code
(`{until}` is a clock time, with the day only when it isn't today).

The `ledger-*` sections are what the activity log keeps of each change, which a
character reads back under Recent activities: what they did and who with on the
first line, their own words for it on the lines after, which only recent rows
show (`DIALOGUE.activityWordsHours`). The first line is `ledger-finished`,
`ledger-with` and `ledger-started`, as far as each applies; `ledger-went` and
`ledger-now` are the lines after. An extension is logged with no text. The
`task-*` sections are the tool's result, read once: what they finished, what
they started, then location and travel details. The `chat-read` sections head
the chat's lines, and `recall-yours` and `recall-everyone` one entry each.

## lookup-limit

You've racked your brain enough for now. Go with what you have.

## recall-yours

You remember:

## recall-everyone

Everyone knows:

## recall-chats

What you remember from your chats:

## recall-nothing

Nothing comes to mind.

## second-activity

You just chose to do "{description}" {minutes} min ago.

## out-of-time

This moment is almost over. Say what you still want to say, and if you haven't
decided what to do next, decide now.

## context-full

This call did not run: this run has almost no room left. Save where the job
stands in its project file, call `continue_work` with the next step, then end
your turn. A fresh run takes it from there.

## hard-limit

This moment is over. End with `NO_REPLY`.

## aloud-not-here

You don't see {who} around you. You could message them.

## aloud-gone

{who} is already gone. You could message them, or run after them with
`start_task`.

## aloud-gone-toward

{who} is already gone, off toward {place}. You could message them, or run after
them with `start_task`.

## aloud-unheard

{who} didn't hear you over their own conversation. To join in, walk over and
talk only to them.

## turned-away

{who} stopped listening before you finished.

## console-elsewhere

As the system admin you talk only with the operator, in your chat with them, so
this did not run.

## persons-chat

You can't text in that chat. Answer people where they wrote to you.

## chats-none

There's no chat like that. To message a few people at once, start a group with
`create_group`.

## chat-read

{count} new in {chat}:

## chat-read-newest

{count} new in {chat}, the newest {shown}:

## chat-read-nothing-new

Nothing new in {chat} since you last looked. The last texts there:

## chat-read-row

{who}, {time}: {text}

## chat-read-you

You

## chat-read-empty

Nobody has written anything in {chat} yet.

## chat-read-aloud

{chat} was people talking out loud, so there's nothing to read.

## speak-empty

You didn't actually say or do anything.

## speech-said

Said.

## speech-sent

Sent.

## speech-cut

You got through {said} of your {of} lines before you were cut off.

## speech-cut-at

You were cut off at "{heard}"

## speak-sticker

Stickers are for texting. Say it, or show it with an _action_.

## speech-lines

That's more than {maxBubbles} lines at once, so you hold back. Say the part that
matters, and let them answer.

## conversation-leave-only

That's people talking in person, not a group chat. You can only step out of it.

## guest-unreachable

You only know {who} from the chats they write in. Answer them there.

## friend-needed

You and {who} aren't friends on here yet. Send a request first with
`manage_friend` (`add`, `{id}`).

## friend-waiting

{who} hasn't accepted your friend request yet.

## friend-unanswered

{who} is still waiting for you to accept their friend request. Do that first
with `manage_friend` (`add`, `{id}`).

## friend-gone

You're not on {who}'s friends list any more.

## friend-asked

You've sent {who} a friend request.

## friend-accepted

You and {who} are friends now. Their chat is `chat:direct:{id}`.

## friend-already-friends

You and {who} are already friends.

## friend-already-asked

{who} hasn't answered your friend request yet.

## friend-deleted

{who} is off your friends list.

## friend-declined

You turned down {who}'s friend request.

## friend-withdrawn

You took back your friend request to {who}.

## friend-not-friends

{who} isn't on your friends list.

## chat-not-joinable

You can't just join that chat. Someone in it has to add you.

## chat-leave

Leave this group? You can't come back unless someone adds you. If you're sure,
do it again.

## chat-leave-open

Leave this group? If you're sure, do it again.

## chat-join-first

You aren't in that group yet. Anyone can join: do that first with `manage_chat`
(`join`).

## chat-unavailable

You can't find that chat. `list_chats` shows the ones you're in.

## outside-repository

{path} is outside the Kazusa repository, so this did not run.

## secret-file

{path} holds protected data, so this did not run.

## task-started

It's {now}, and you've just started: "{description}" ({type}), until about
{until}.

## task-now

It's {now}.

## task-there

Once you get there: "{description}" ({type}), until about {until}.

## state-changed

Your {name} is now {value}.

## state-unchanged

Your {name} is already {value}.

## state-not-yours

You can't just change your {name}.

## page-unknown

Not written down yet: you have no notes on {name}. Did you mean one of these?

{pages}

If so, use the id in backticks. If it's none of them, set `new` to `true`.

## task-finished

Finished {type}.

## task-stopped

Stopped {type}: "{description}".

## task-finished-summary

Finished {type}: "{summary}".

## task-delayed

You keep at it until about {until}.

## task-delayed-reason

You keep at it until about {until}. {reason}

## ledger-started

Started {type}.

## ledger-finished

Finished {type}.

## ledger-went

- How it went: "{summary}"

## ledger-now

- Then: "{description}"

## ledger-with

With {people}.

## task-none

You're not doing anything right now. Start something with `start_task`.

## task-no-estimate

How many more minutes do you need? Your best guess will do.

## afterwards-unclear

How will you feel after this? Only what changes, like `energy`: `full`.
Feelings: {desires}. Levels, lowest first: {levels}.

## where-which

Which "{where}" do you mean: {places}?
