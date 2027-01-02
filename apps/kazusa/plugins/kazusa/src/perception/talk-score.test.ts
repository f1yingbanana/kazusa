import type { DecisionAnswer } from "openclaw/plugin-sdk/decisions";
import { describe, expect, it } from "vitest";
import { TALK_RUBRIC, weighTalk, type TalkCounts } from "./talk-score.ts";

const { weights } = TALK_RUBRIC.omit({ questions: true }).parse({});

/** Chances by question; what is left out is a remark to the room. */
const weigh = (
  chances: Record<string, Record<string, number>>,
  counts: Partial<TalkCounts> = {},
  before = 0,
) => {
  const all: Record<string, Record<string, number>> = {
    need: { TALK: 1 },
    to: { ROOM: 1 },
    news: { MORE: 1 },
    own: { VARIED: 1 },
    pull: { SOME: 1 },
    ...chances,
  };
  const answers = Object.fromEntries(
    Object.entries(all).map(
      ([name, probabilities]): [string, DecisionAnswer] => [
        name,
        {
          type: "choice",
          choice: Object.entries(probabilities).sort(
            (a, b) => b[1] - a[1],
          )[0][0],
          probabilities,
        },
      ],
    ),
  );
  return weighTalk(
    answers,
    {
      weights,
      counts: { newcomer: false, inTalk: false, player: false, ...counts },
    },
    before,
  );
};
const same = { own: { SAME: 1 } };

describe("Weighing what was said in person", () => {
  it("answers a question, and leaves one put to someone else", () => {
    const need = { ASK: 1 };
    expect(weigh({ need, to: { THEM: 1 } })?.speaks).toBe(true);
    expect(weigh({ need, to: { OTHER: 1 }, pull: { NONE: 1 } })?.speaks).toBe(
      false,
    );
  });

  it("weighs the chances, not only the likeliest level", () => {
    const pull = { NONE: 1 };
    const likely = (TALK: number) =>
      weigh({ need: { TALK, NOTHING: 1 - TALK }, to: { THEM: 1 }, pull })
        ?.speaks;
    expect(likely(0.9)).toBe(true);
    expect(likely(0.6)).toBe(false);
  });

  it("lets talk in circles go, until someone walks in or something happens", () => {
    const circling = {
      ...same,
      to: { THEM: 1 },
      news: { MORE: 0.6, REPEAT: 0.4 },
    };
    expect(weigh(circling, {}, 2)?.speaks).toBe(false);
    expect(weigh(circling, { newcomer: true }, 2)?.speaks).toBe(true);
    expect(weigh({ ...same, news: { EVENT: 1 } }, {}, 2)?.speaks).toBe(true);
  });

  it("grows stale while nothing new is said, and fresh with a newcomer", () => {
    const news = { REPEAT: 1 };
    const first = weigh({ news })!.stale;
    const second = weigh({ news }, {}, first)!.stale;
    expect(second).toBeGreaterThan(first);
    expect(weigh({ news }, { newcomer: true }, second)!.stale).toBeLessThan(
      first,
    );
  });

  it("speaks up about trouble, even said again", () => {
    const again = { news: { REPEAT: 1 }, pull: { NONE: 1 } };
    expect(weigh({ ...again, need: { STUCK: 1 } })?.speaks).toBe(true);
    expect(weigh({ ...again, need: { TALK: 1 } })?.speaks).toBe(false);
  });

  it("answers more easily in their own conversation than as a bystander", () => {
    const remark = { need: { TALK: 0.4, NOTHING: 0.6 } };
    expect(weigh(remark, { inTalk: true })?.speaks).toBe(true);
    expect(weigh(remark)?.speaks).toBe(false);
  });

  it("never tires of a player talking to them, and still lets a goodbye pass", () => {
    const said = { ...same, to: { THEM: 1 }, news: { REPEAT: 1 } };
    expect(weigh(said, {}, 5)?.speaks).toBe(false);
    expect(weigh(said, { player: true }, 5)?.speaks).toBe(true);
    expect(
      weigh(
        { ...said, need: { NOTHING: 1 }, pull: { NONE: 1 } },
        { player: true },
      )?.speaks,
    ).toBe(false);
  });

  it("takes a bare choice, and refuses a missing or unknown one", () => {
    const bare = (choice: string): DecisionAnswer => ({
      type: "choice",
      choice,
      probabilities: {},
    });
    const answers = {
      need: bare("ASK"),
      to: bare("THEM"),
      news: bare("NEW"),
      own: bare("VARIED"),
      pull: bare("STRONG"),
    };
    const facts = {
      weights,
      counts: { newcomer: false, inTalk: false, player: false },
    };
    expect(weighTalk(answers, facts, 0)).toMatchObject({
      speaks: true,
      scores: { need: "ASK", to: "THEM", news: "NEW" },
    });
    expect(
      weighTalk({ ...answers, to: bare("NOBODY") }, facts, 0),
    ).toBeUndefined();
    const { own: _own, ...rest } = answers;
    expect(weighTalk(rest, facts, 0)).toBeUndefined();
  });
});
