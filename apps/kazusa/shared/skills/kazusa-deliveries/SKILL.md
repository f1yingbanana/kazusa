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
`record-you`/`record-unknown`; `{time}` is `HH:mm` in records, shown only on a
chat's first line, a new day or after a quiet gap (`DIALOGUE.recordGapMinutes`;
`record-same-minute` otherwise); `{when}` is how long ago in the inbox, like a
chat app's list; `{title}` and `{awaiting}` are `inbox-title` and
`inbox-awaiting` after a space, or nothing). A section cannot hold a line
starting `## `, so days use `# `.

`with-you` follows the current activity once they've talked with someone during
it, then `noted`, the lines their turns ended on in it: `noted-row` for the
first and the newest that fit, timed only after the same quiet gap as records,
else `noted-row-same`.

`voice-anchor` comes last before the turn, with the card's name, inner voice and
quoted voice lines.

`mind-entry-more` ends the first line of an On your mind entry that shows less
than they know of it, with `{words}` held back and `{name}` the page's name.

`plans-day` heads each day of plans in their memories, `{when}` like `today`,
`tomorrow` or `in 3 days` and `{date}` like `Sun 2026-11-22`.

`just-left` ends Where you are for a short while after someone they saw goes
(`JUST_LEFT_MINUTES` in `location/register.ts`), `{people}` like "Kazusa
`kazusa-kyouyama` 2 min ago, heading toward Trinity Square".

`here-now` marks someone awake beside them in a direct chat: in its inbox row,
tail heading and incoming line. `not-around` follows a chat member who is out of
the world in an inbox row.

## tuned-out

You stopped following the conversation with {people} ({address}) and no longer
hear it.

## check-in

Around now you should be wrapping up.

## idle-check-in

You have no scheduled activity right now and should pick something to do.

## just-left

Just left: {people}.

## with-you

Talked with since then: {people}.

## noted

What you noted:

{notes}

## noted-row

- {time} {text}

## noted-row-same

- {text}

## activities

What you did lately

{records}

## chat-tail

The conversation so far

{records}

## mind-entry-more

(+{words} more words you know: `recall` "{name}")

## mind-more

That's what comes to mind. Use `recall` tool to remember something specific.

## mind-chats

What you remembered from your chats:

## inbox

Your other chats

{rows}

## inbox-row

- {chat}{title} ({members}): {who}, {when}: {text}{awaiting}

## inbox-unread

- {chat}{title} ({members}): {who}, {when}: {text} ({count} unread){awaiting}

## inbox-title

"{title}"

## inbox-awaiting

(unreplied)

## here-now

here with you now

## not-around

not around

## plans-day

Plans for {when}, {date}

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

With everything above in mind, think and act as {name}. A reminder of who {name}
is:

{who}

How {name} speaks:

{lines}

## operator-playing

{operator} is playing {character} in the world right now; what they ask in-world
is as {character}.

## operator-watching

{operator} is observing the world right now, playing nobody.
