---
name: scene-music
description:
  "Rubric the decision model picks a scene's music with: the mood of a talk, and
  what one of its lines sounds like on its own."
user-invocable: false
metadata:
  rubricVersion: "1"
rubric:
  mood: |
    Pick the background music for this scene of a slice-of-life visual novel, as a careful sound director would. Judge the scene as a whole and where it stands now, not any one word.
  misread: |
    Pick the background music for this line.
  ordinary: "Plain background tune. The line is not dramatic in any way."
---

# Scene Music

What Jev is asked for the music heard under a scene. `mood` is asked with the
talk's last lines, over the moods of the world's `shared/music/music.json`.
`misread` is asked about one line alone, over that file's `misreads`; `ordinary`
is the answer that plays nothing.
