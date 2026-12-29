---
name: story-judgment
description:
  "Rubric the decision model uses on the stories of a character's life: how
  strong each is, and which it came out of."
user-invocable: false
metadata:
  rubricVersion: "1"
rubric:
  instructions:
    'The state has stories of {me}, each as the notes {me} made on it, in order:
    "I" in them is {me}. This is about story {story} alone, and about the whole
    of it. Answer from what the notes show, not from what people say it was.
    Most of life is at the lowest two levels.'
  questions:
    body:
      description: "What is the most that physically happened to {me}?"
      levels:
        - "only talking or typing"
        - "walking, eating, carrying or making something"
        - "running, hiding, sneaking, grabbing or taking something"
        - "being chased, tackled, hit, shocked or held down, or doing that to
          someone"
        - "being badly hurt, or their life in danger"
    stake:
      description: "What is the most that someone could win or lose here?"
      levels:
        - "nothing"
        - "something small: a snack, a few minutes, a joke"
        - "a day's plans, some money, or looking foolish in front of others"
        - "something hard to replace: a job, a home, a friendship, a secret, a
          precious thing"
        - "a life, or everyone's safety"
    hurt:
      description: "How hurt, embarrassed or ashamed was {me}?"
      levels:
        - "not at all"
        - "a little teased or awkward"
        - "clearly embarrassed, let down or offended"
        - "humiliated in front of others, or hurt by someone they like"
        - "heartbroken, or shamed in a way they can't get over"
    rare:
      description:
        "How often does something like this happen to an ordinary person here?"
      levels:
        - "every day"
        - "every week"
        - "every month"
        - "once a year"
        - "once in a lifetime, or never"
    known:
      description: "How many people saw it or will hear of it?"
      levels:
        - "nobody else"
        - "one or two"
        - "a small group"
        - "a whole club, class or workplace"
        - "a whole school or town, or more"
    tell:
      description: "How good a story is it to tell friends at lunch?"
      levels:
        - "there is nothing to tell"
        - "one sentence"
        - "a short funny or annoying story"
        - "a story everyone would want to hear"
        - "a story people would still ask for years later"
    part:
      description: "How much of it was {me} part of?"
      levels:
        - "none: they only watched, or joked about it"
        - "a little: they said or did something small while others did it"
        - "they were one of several who did it, or who it was done to"
        - "most of it was done by them or to them"
        - "all of it was about them"
  cameFrom:
    question:
      "The state has stories of {me}, each as the notes {me} made on it, and in
      `earlier` others of {me}'s. Which of those did story {story} come out of?
      A story comes out of another if it could not have happened without it: it
      is what came of it right after, or it uses what was won, stolen, learned
      or lost there, or it starts from the trouble or the place that one left
      them in. Sharing people, a place or the day is not enough."
    none: "None of them: it would have happened all the same"
---

# Story Judgment

System-1 Jev rubric for the stories a character's day is made into
(`src/stories/judgment.ts`): all those that got notes in one call. Code adds the
answers up, so a question's name and its five levels stay as they are.
`cameFrom` is asked of each that has earlier ones near it in time, and links
them.
