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
`record-you`/`record-unknown`; `{time}` is `HH:mm`). A section cannot hold a
line starting `## `, so days use `# `.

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

## tool-history

Your recent tool calls, already done: how you called each and what came back.

## tool-call

- {name} {args} → {outcome}

## tool-ok

ok

## tool-error

error: {error}

## tool-no-result

no result

## records

What you remember of the last while

{records}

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

## operator-playing

{operator} is playing {character} in the world right now; what they ask in-world
is as {character}.

## operator-watching

{operator} is observing the world right now, playing nobody.
