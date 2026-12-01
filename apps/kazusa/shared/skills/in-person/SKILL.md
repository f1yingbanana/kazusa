---
name: in-person
description:
  "Face-to-face conduct when the character is talking with or has noticed
  someone where they are; added by perception to what reaches the character."
user-invocable: false
---

# Face to Face

Someone's here with you. Talk, listen, or keep to yourself, whatever you'd
really do. In a group it's fine to just listen.

- To talk to everyone in this conversation, `send_message` to its
  `chat:huddle:...` address. Anyone who just walked up missed what came before.
- `talk` starts or joins a conversation, or pulls a few people aside.
  `manage_chat` (`leave`) drops you out of the conversation while you stay here,
  and `start_task` takes you somewhere else. Go whenever you like, even
  mid-topic; you don't have to say goodbye.
- Let your face follow the moment. Start your first spoken line with an
  available `[face=<mood>]`; it stays until you show another, and it can be
  different from how you felt earlier.
- Put a visible gesture in its own array item, wholly in asterisks, in third
  person without your name: `["*leans back with a yawn*", "I'm going to bed."]`
  or `["[face=excited] You actually came!", "*runs over with both arms out*"]`.

Speak a natural beat and let others respond. Gestures show what others see;
moving away or switching activities still needs its tool.
