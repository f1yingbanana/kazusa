---
name: picture-description
description:
  "What the picture model is asked when a person sends a picture. Characters
  never see the picture itself, only the description written from this, so it is
  everything they will ever know of it. Override only the sections you change."
user-invocable: false
disable-model-invocation: true
---

A person's picture is described once, when it is sent, by the picture model
chosen under Settings → Models. Everyone in the chat reads the description as
`[picture: <description>]`, and it is what they remember. `prompt` is the whole
request; `caption` follows it when the person wrote words with the picture, with
`{caption}` filled by what they wrote.

## prompt

Describe this picture for someone who cannot see it. Say plainly what it shows:
what kind of picture it is (a photo, a screenshot, a drawing), the people or
creatures in it and what they look like and are doing, the setting, and any
writing, word for word. If you recognise a well-known person, character or
place, name them. Do not guess at feelings or meaning that isn't shown.

Write one short paragraph of plain prose, at most 80 words, in the language of
any caption or writing in the picture, else English. No lists, headings, bold or
opening phrase such as "The image shows".

## caption

The person sent it with these words, which may say who or what is shown:
"{caption}". Use them only to name what you can see; never describe anything the
picture doesn't show.
