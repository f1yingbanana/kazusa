# Working on Kazusa

The skills in `.agents/skills` say how each part works: `kazusa` for the
backend, `kazusa-client` for anything people see.

## Every UI change

Use these three skills on every piece of UI you build or change, however small.
Load them before you design it, and again after your context is compacted.

1. `ui-sdk`: build with its components, and read its docs before adding a new
   one.
2. `design-council`: design with its five lenses, then score screenshots of the
   finished screen, desktop and phone. Keep fixing until every lens is at least
   4 out of 5.
3. `avoid-ai-writing`: check every word people see. Then cut: a label or one
   short sentence is usually enough.

If one isn't installed, get it first and don't skip it:
[avoid-ai-writing](https://github.com/conorbronsdon/avoid-ai-writing) is the
only one not in `.agents/skills`.

Say in the pull request that all three ran, with the scores.

## Review comments

Judge every comment yourself, from a person or a bot. Its label (minor, nit, low
value) is not a reason to skip it.

- Check it against the code first: how likely it is, what breaks, and what the
  fix costs. Measure when you can.
- Fix it when the impact is worth the complexity, however it is labelled.
- Fix a nit only when the fix is about one line.
- Otherwise leave it as it is, and reply with the reason.
- Put the fixes in one push, then reply to and resolve each comment.
