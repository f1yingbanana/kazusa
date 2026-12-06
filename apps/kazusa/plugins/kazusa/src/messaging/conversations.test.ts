import { describe, expect, it } from "vitest";

import {
  repairSpeechArguments,
  stillWrapped,
  heardAs,
  readAs,
  speakSchema,
  stickerBubbles,
  tidyBubbles,
  written,
} from "./conversations.ts";

describe("stickerBubbles", () => {
  it("gives a sticker at a line's start or end a bubble of its own", () => {
    expect(stickerBubbles("Thanks!! [sticker=happy]")).toEqual([
      "Thanks!!",
      "[sticker=happy]",
    ]);
    expect(stickerBubbles("[sticker=smug] Fufu.")).toEqual([
      "[sticker=smug]",
      "Fufu.",
    ]);
    expect(stickerBubbles("[sticker=a] both [sticker=b]")).toEqual([
      "[sticker=a]",
      "both",
      "[sticker=b]",
    ]);
  });

  it("leaves a sticker inside the words, or on its own, as typed", () => {
    expect(stickerBubbles("I [sticker=happy] mean it")).toEqual([
      "I [sticker=happy] mean it",
    ]);
    expect(stickerBubbles("[sticker=happy]")).toEqual(["[sticker=happy]"]);
  });
});

describe("tidyBubbles", () => {
  it("makes loose tags whole, unwraps quoted bubbles, and moves a lone face onto the next", () => {
    expect(
      tidyBubbles(["`[face=calm", "*bursts in*", "F-Fuuka-senpai!!"], true),
    ).toEqual(["[face=calm] *bursts in*", "F-Fuuka-senpai!!"]);
    expect(
      tidyBubbles(['"Good morning, Sensei."', 'He said "hi" to me'], false),
    ).toEqual(["Good morning, Sensei.", 'He said "hi" to me']);
    expect(
      tidyBubbles(["Thanks!! [sticker=happy]", "`[sticker=annoyed"], false),
    ).toEqual(["Thanks!!", "[sticker=happy]", "[sticker=annoyed]"]);
  });

  it("keeps whole tags with spaces whole, and puts a face on words in brackets", () => {
    expect(
      tidyBubbles(["[face=wide eyed] Hello", "`[sticker=maid happy]`"], true),
    ).toEqual(["[face=wide eyed] Hello", "[sticker=maid happy]"]);
    expect(
      tidyBubbles(["[face=calm]", "[Knock knock] Anyone there?"], true),
    ).toEqual(["[face=calm] [Knock knock] Anyone there?"]);
  });

  it("leaves a face out of a text", () => {
    expect(tidyBubbles(["[face=calm]", "On my way."], false)).toEqual([
      "On my way.",
    ]);
  });
});

describe("speakSchema", () => {
  it("takes an empty `to` as none", () => {
    expect(speakSchema(9).parse({ messages: ["hi"], to: [] }).to).toEqual([]);
  });
});

describe("written", () => {
  it("takes a bubble wholly inside asterisks as an action, in person", () => {
    expect(written("*sets the bag down*")).toEqual({
      text: "sets the bag down",
      type: "action",
    });
    expect(written("  *waves*\n")).toEqual({ text: "waves", type: "action" });
    // The item is the action, whatever is inside it.
    expect(written('*renames the chat to "*cool*"*')).toEqual({
      text: 'renames the chat to "*cool*"',
      type: "action",
    });
    // By text nothing is done: it is sent as typed.
    expect(written("*sighs*", [], false)).toEqual({ text: "*sighs*" });
  });

  it("takes a face tag opening a bubble as its face, and never says it", () => {
    const moods = ["annoyed", "wide-eyed"];
    expect(written("[face=annoyed] I said no.", moods)).toEqual({
      text: "I said no.",
      face: "annoyed",
    });
    expect(written("[face=wide_eyed] *steps back*", moods)).toEqual({
      text: "steps back",
      type: "action",
      face: "wide-eyed",
    });
    // Someone else's mood: nothing to show, and still not said.
    expect(written("[face=smug] Fine.", moods)).toEqual({ text: "Fine." });
  });

  it("takes a bubble that is only a sticker tag as a sticker", () => {
    expect(written("[sticker=maid-happy]")).toEqual({ sticker: "maid-happy" });
    expect(written("[sticker=maid_happy]")).toEqual({ sticker: "maid-happy" });
  });

  it("keeps anything else as speech, as typed", () => {
    for (const text of [
      "I *really* mean it.",
      "*waves* Hey!",
      "Rule three? *tucks the pouch tighter*",
      "**No.**",
      "*",
      "(annoyed) I said no.",
      "I said [face=annoyed] no.",
      "lol [sticker=laughing]",
      "[face=annoyed]",
      "[type=action] waves",
    ])
      expect(written(text, ["annoyed"])).toEqual({ text });
  });

  it("reads back what characters are shown", () => {
    const action = { text: "sets the bag down", type: "action" } as const;
    expect(written(readAs(action))).toEqual(action);
    expect(readAs({ text: "Hi." })).toBe("Hi.");
    const heard = heardAs({
      ...action,
      face: { name: "calm", seen: "[face=calm]" },
    });
    expect(heard).toBe("[face=calm] *sets the bag down*");
    expect(written(heard, ["calm"])).toEqual({ ...action, face: "calm" });
    const sticker = readAs({
      text: "Alice, laughing",
      type: "sticker",
      sticker: { name: "laughing", v: "abc" },
    });
    expect(sticker).toBe("[sticker=laughing]");
    expect(written(sticker)).toEqual({ sticker: "laughing" });
  });
});

describe("repairSpeechArguments", () => {
  it("puts a face tag sent as a nested array back on the line it starts", () => {
    // Kei Tendou's call in the v6 run, as Gemma 4 on Venice emitted it.
    expect(
      repairSpeechArguments({
        messages: [
          ["face=annoyed"],
          '"*turns to Aris and crosses arms*"',
          "A 'Grace Period'?<|\"|>",
        ],
        to: [],
      }),
    ).toEqual({
      messages: [
        '[face=annoyed] "*turns to Aris and crosses arms*"',
        "A 'Grace Period'?",
      ],
      to: [],
    });
  });

  it("puts lines Gemma quoted with backticks back together", () => {
    // Maki Konuri's delivered text in the v6 run: split at its commas.
    expect(
      repairSpeechArguments({
        messages: [
          "`@chihiro-kagami Ugh",
          "here she goes again!! 📉❌` `IT'S NOT A REPORT",
          "IT'S A JOURNEY!! 🌈✨` `Fine!!",
        ],
        sessionKey: "chat:group:lhr47ck3x",
      }),
    ).toEqual({
      messages: [
        "@chihiro-kagami Ugh, here she goes again!! 📉❌",
        "IT'S NOT A REPORT, IT'S A JOURNEY!! 🌈✨",
        "Fine!!",
      ],
      sessionKey: "chat:group:lhr47ck3x",
    });
    // One string of quoted lines, the chat address swallowed after them.
    expect(
      repairSpeechArguments({
        messages: [
          '`AFFIRMATIVE!! 🌈`\n`Recharge, Aris!! 🔋`\n`The quest!! 🏆`],sessionKey:"',
        ],
      }),
    ).toEqual({
      messages: ["AFFIRMATIVE!! 🌈", "Recharge, Aris!! 🔋", "The quest!! 🏆"],
    });
    expect(
      repairSpeechArguments({
        messages: ["*clicks the keyboard in the locker*`"],
      }),
    ).toEqual({ messages: ["*clicks the keyboard in the locker*"] });
    const inside = { messages: ["Did you see `this`?", "ok"] };
    expect(repairSpeechArguments(inside)).toEqual(inside);
  });

  it("unwraps JSON lists written into one line, backtick-comma seams and chat addresses", () => {
    // Sensei's call to Asuna in the v6 run (day 5).
    expect(
      repairSpeechArguments({
        messages: ['`["ASUNA-CHAN!! 🍬🚀 THE IMPACT COORDINATES ARE FINAL!! 💖💥🌀"'],
        sessionKey: "`chat:direct:asuna-ichinose`",
      }),
    ).toEqual({
      messages: ["ASUNA-CHAN!! 🍬🚀 THE IMPACT COORDINATES ARE FINAL!! 💖💥🌀"],
      sessionKey: "chat:direct:asuna-ichinose",
    });
    // Kei's delivered text: two JSON lists in one line.
    expect(
      repairSpeechArguments({
        messages: ['["I have arrived. Report."] ["Furthermore, \\"Aris\\" is late."]'],
      }),
    ).toEqual({
      messages: ["I have arrived. Report.", 'Furthermore, "Aris" is late.'],
    });
    // Rana's: lines quoted with backticks, joined by commas.
    expect(
      repairSpeechArguments({
        messages: ["`@kei-tendou Look!! [sticker=playful]`, `@Laturnup CUTE?!`"],
      }),
    ).toEqual({
      messages: ["@kei-tendou Look!! [sticker=playful]", "@Laturnup CUTE?!"],
    });
    // Aris's: a quoted face tag that lost its bracket.
    expect(repairSpeechArguments({ messages: ["`[face=excited"] })).toEqual({
      messages: ["[face=excited]"],
    });
    const plain = { messages: ['She said "hi" [twice].'] };
    expect(repairSpeechArguments(plain)).toBe(plain);
  });

  it("names lines still wrapped after repair", () => {
    expect(stillWrapped(['["Hi."'])).toBe(true);
    expect(stillWrapped(["`Hi."])).toBe(true);
    expect(stillWrapped(['Hi."] ["Bye.'])).toBe(true);
    expect(stillWrapped(["Hi.", "[face=happy] Did you see `this`?"])).toBe(false);
  });

  it("keeps a tag with nothing after it as its own line, and leaves good calls alone", () => {
    expect(repairSpeechArguments({ messages: ["Hi.", ["face=smug"]] })).toEqual(
      {
        messages: ["Hi.", "[face=smug]"],
      },
    );
    const good = { messages: ["[face=happy] Hi."], to: ["bob"] };
    expect(repairSpeechArguments(good)).toBe(good);
    expect(repairSpeechArguments("nonsense")).toBe("nonsense");
    const sticker = { messages: [{ sticker: "smug" }, ["face=sad"], "Oh."] };
    expect(repairSpeechArguments(sticker)).toEqual({
      messages: [{ sticker: "smug" }, "[face=sad] Oh."],
    });
  });
});
