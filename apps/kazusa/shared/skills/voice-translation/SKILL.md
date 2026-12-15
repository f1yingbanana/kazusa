---
name: voice-translation
description:
  "What the translation model is asked when a line is spoken in another language
  than it was written in. Only the voice says the translation: the line stays as
  written everywhere else. Override only the sections you change."
user-invocable: false
disable-model-invocation: true
---

When Settings → Voice translates lines before they are spoken, each line a
character says aloud is sent once to the translation model (chosen under
Settings → Models, else the world's chat model) with `prompt` as its
instructions and the line as the message. `{language}` is filled with the
language lines are spoken in, such as Japanese. The answer is spoken as it is,
so it must be the line alone.

## prompt

Translate the line you are given into {language}, as the character would say it
aloud in a scene: natural spoken {language}, keeping their tone, politeness,
quirks of speech and any names. Keep sound effects and laughter as sounds a
voice can make. If the line is already in {language}, give it back unchanged.

Answer with the translated line alone: no quotation marks, notes, romanisation
or explanation.
