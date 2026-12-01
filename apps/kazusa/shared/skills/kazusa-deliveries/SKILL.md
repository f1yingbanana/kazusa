---
name: kazusa-deliveries
description:
  "What Kazusa adds to the input that wakes or reaches a character, and how its
  records of the last while are laid out. Each section is one piece. Override
  only the sections you change."
user-invocable: false
disable-model-invocation: true
---

`{placeholders}` are filled by code (`{who}` is an ID or
`record-you`/`record-unknown`; `{time}` is `HH:mm` in records and a full date
and time in the inbox; `{title}` and `{awaiting}` are `inbox-title` and
`inbox-awaiting` after a space, or nothing; `voice-anchor` comes last before the
turn, with the card's name, inner voice and quoted voice lines). A section
cannot hold a line starting `## `, so days use `# `.

## before-replying

(Respond as yourself, with your own feelings and way of speaking. You can simply
react, enjoy the company, or stay quiet and carry on. Use `send_message` for
anything you say. Ordinary response text stays private. Finish with `NO_REPLY`.)

## tuned-out

You stopped following the conversation with {people} ({address}) and no longer
hear it.

## check-in

Activity check-in: your {type} activity was planned to end at {time}. {note}

## idle-check-in

You have no scheduled activity right now and should pick something to do.

## activities

What you did lately

{records}

## chat-tail

The conversation so far

{records}

## mind-chats

What comes back to you from your chats:

## inbox

Your other chats

{rows}

## inbox-row

- {chat}{title} ({members}): {who} at {time}: {text}{awaiting}

## inbox-unread

- {chat}{title} ({members}): {who} at {time}: {count} unread{awaiting}

## inbox-title

"{title}"

## inbox-awaiting

(awaiting your reply)

## records-day

# {date}

## records-chat

### {chat}

## record

[{who} {time}] {text}

## record-same-minute

[{who}] {text}

## record-seen

[{time}] {text}

## record-you

you

## record-unknown

unknown

## voice-anchor

Now, with everything above in mind, think and act as {name}. A reminder of who
{name} is:

{who}

How {name} sounds:

{lines}

## operator-playing

{operator} is playing {character} in the world right now; what they ask in-world
is as {character}.

## operator-watching

{operator} is observing the world right now, playing nobody.
