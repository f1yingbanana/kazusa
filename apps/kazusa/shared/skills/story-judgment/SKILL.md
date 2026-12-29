---
name: story-judgment
description:
  "Rubric the decision model uses on the stories of a character's life: how
  strong each is, and whether one of them is really two."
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
  second:
    story:
      "A story is one event: someone is after something, until they get it, lose
      it or give up. What comes of it right away belongs to it: running off with
      it, being chased or caught for it, hiding it, bragging about it."
    two:
      "Partway through these notes, does {me} set out for something else, that
      is a story of its own?"
    from: "Do these notes tell one story, or does another one begin partway?"
    one: "All of it is one story, or what came of it right away"
    another:
      "From note {note} on it is another story: they have set out for something
      else"
---

# Story Judgment

System-1 Jev rubric for the stories a character's day is made into
(`src/stories/judgment.ts`): all those that got notes in one call. Code adds the
answers up, so a question's name and its five levels stay as they are; `second`
is asked of a story long enough to be two.
