import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  actionBubbles,
  heardAs,
  lines,
  readAs,
  sendMessageSchema,
  speakSchema,
  stickerBubbles,
  tidyBubbles,
  spokenWords,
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

describe("speech between two actions", () => {
  const said = (line: string) =>
    tidyBubbles([line], true).map((bubble) => written(bubble));

  it("is said, not read as part of one long action", () => {
    for (const line of [
      "*Sighs* What a day. *Shakes head*",
      "*Leans in close* What a day. *Shakes her head*",
      "*Nods* *Smiles* Fine. *Walks off*",
      "*nods* Fine. *walks over to the window and looks out at the rain* *Go.*",
      "*笑* 你好。 *挥手*",
      "*叹气*好吧*点头*",
      "Stop. *grabs your arm* *Never* do *this*",
    ])
      expect(said(line)).toEqual([{ text: line }]);
  });

  it("leaves an action that holds asterisks whole", () => {
    for (const action of [
      'renames the chat to "*cool*"',
      'writes "*你好*" on the board',
      'looks at the sign reading "Stop. *please* Help."',
      "nom* *nom",
      "leans in closer*, peering at the cake",
    ])
      expect(said(`*${action}*`)).toEqual([{ text: action, type: "action" }]);
  });
});

describe("actionBubbles", () => {
  it("gives an action between sentences a bubble of its own", () => {
    for (const [line, bubbles] of [
      ["*pouts* No fair!", ["*pouts*", "No fair!"]],
      ["*whispers* ...Sensei?", ["*whispers*", "...Sensei?"]],
      ["*sighs*... Where is it?", ["*sighs*", "... Where is it?"]],
      ["Soba? *laughs softly*", ["Soba?", "*laughs softly*"]],
      ["I like it. *smiles*", ["I like it.", "*smiles*"]],
      ["Swoosh!! 💨 *ducks*", ["Swoosh!! 💨", "*ducks*"]],
      ["This is perfect.*nods*", ["This is perfect.", "*nods*"]],
      ["*waves* Hi! *smiles*", ["*waves*", "Hi!", "*smiles*"]],
      ["Fine. *checks it* Go on.", ["Fine.", "*checks it*", "Go on."]],
      ["*seufzt* Na gut.", ["*seufzt*", "Na gut."]],
      ["*suspira* ¡Vale!", ["*suspira*", "¡Vale!"]],
      ["*вздыхает* Ладно.", ["*вздыхает*", "Ладно."]],
    ] as const)
      expect(actionBubbles(line)).toEqual(bubbles);
  });

  it("knows a long one in any script, capitals or none", () => {
    const sighs = "*Sighs and puts the last of the cups away*";
    expect(actionBubbles(`${sighs} What a day.`)).toEqual([
      sighs,
      "What a day.",
    ]);
    const looks = "*直起身，环顾房间，目光落在角落的画板上*";
    expect(actionBubbles(`空的。 ${looks} 好吧。`)).toEqual([
      "空的。",
      looks,
      "好吧。",
    ]);
  });

  it("keeps a pause or a note after an action with it", () => {
    expect(actionBubbles("*yawn*...")).toEqual(["*yawn...*"]);
    expect(actionBubbles("*hums a little tune* ♩")).toEqual([
      "*hums a little tune ♩*",
    ]);
  });

  it("keeps the face on every part, which a voice takes its mood from", () => {
    expect(actionBubbles("[face=sad] *looks down* I'm sorry.")).toEqual([
      "[face=sad] *looks down*",
      "[face=sad] I'm sorry.",
    ]);
  });

  it("takes the quote marks off what is said beside an action", () => {
    expect(actionBubbles('*leans in* "Told you."')).toEqual([
      "*leans in*",
      "Told you.",
    ]);
    expect(actionBubbles('"Done." *mutters*')).toEqual(["Done.", "*mutters*"]);
  });

  it("leaves stressed words as typed", () => {
    for (const line of [
      "*You* did this?",
      "*That*'s the spirit!",
      "*Never*! I won't.",
      "*Now* I get it.",
      "*Every single time* I ask, you dodge.",
      "*Thank you so much* Sensei!",
      "I'm *serious*",
      "It's not boring, it's a *heist.*",
      "I *really* mean it.",
      "Oh, that's *gorgeous.* The lugs read at a glance.",
      "Why not save the most... *intimate*... parts for later?",
      "You ate... *the whole cake*... by yourself?",
      "You look so... *absolutely stunning today*",
      "Fine. *That* would be a scoop.",
      "Boss. *Boss.*",
      "No. *That is an order*",
      "Listen. *I will never ever forgive you for this one…*",
      "How many? *just* 3.",
      "I ❤️ *you*",
      "You're soooo~ *cute*",
      "It's Mr. *freaking* President!",
      "That's Mrs. *actual* President to you.",
      "My name is Mr. 😤 *freaking* Smith.",
      "Nine p.m. *sharp* Sensei.",
      "Listen. *i will never ever forgive you for this one*.",
      "come on! *please*",
      "**No.** Stop.",
      '*renames the chat to "*cool*"*',
      "*Diese* Stadt!",
      "*Das ist doch* Wahnsinn!",
      "*Esto* es lo que quería.",
      "C'est fini ? *pas du tout* !",
      "*le plus important* : rester en vie",
      "*진짜* 맛있어!",
      "*세상에서 제일 맛있는 딸기* 푸딩이야!",
      "*本当に* 会いたい",
      "*世界で一番大切な* 人だから。",
      "*绝对不可以* 这样做！",
      "不行！*绝对不可以这样做*",
    ])
      expect(actionBubbles(line)).toEqual([line]);
  });

  it("leaves what could be either as typed", () => {
    for (const line of [
      "*Sighs* What a day.",
      "*laughs* can't help it",
      "*小声* 不过你说得对。",
      // Split, the stressed end would be read as done.
      "Stop. *grabs your arm* *No.*",
      "*sets the bag down*",
      "*",
      "",
    ])
      expect(actionBubbles(line)).toEqual([line]);
  });
});

describe("tidyBubbles", () => {
  it("splits an action off only what is said aloud, the face on both", () => {
    const line = "[face=smug] *leans in* Told you.";
    expect(tidyBubbles([line], true)).toEqual([
      "[face=smug] *leans in*",
      "[face=smug] Told you.",
    ]);
    expect(tidyBubbles(["[face=smug]", "*leans in* Told you."], true)).toEqual([
      "[face=smug] *leans in*",
      "[face=smug] Told you.",
    ]);
    expect(tidyBubbles(["*sniffle* It's fine."], false)).toEqual([
      "*sniffle* It's fine.",
    ]);
  });

  it("splits no action off a speech it would make too long to send", () => {
    const long = (lines: number) => Array<string>(lines).fill("*nods* Yes.");
    expect(tidyBubbles(long(16), true)).toHaveLength(32);
    expect(tidyBubbles(long(17), true)).toEqual(long(17));
  });

  it("unwraps quoted bubbles and moves a lone face onto the next", () => {
    expect(
      tidyBubbles(["[face=calm]", "*bursts in*", "F-Fuuka-senpai!!"], true),
    ).toEqual(["[face=calm] *bursts in*", "F-Fuuka-senpai!!"]);
    expect(
      tidyBubbles(['"Good morning, Sensei."', 'He said "hi" to me'], false),
    ).toEqual(["Good morning, Sensei.", 'He said "hi" to me']);
    expect(tidyBubbles(["Thanks!! [sticker=happy]"], false)).toEqual([
      "Thanks!!",
      "[sticker=happy]",
    ]);
  });

  it("moves a lone voice onto the next line of a text, and starts one at a voice written inside it", () => {
    expect(
      tidyBubbles(["[voice=giggling]", "You had to be there."], false),
    ).toEqual(["[voice=giggling] You had to be there."]);
    expect(tidyBubbles(["wait [voice=singing] La la la~"], false)).toEqual([
      "wait",
      "[voice=singing] La la la~",
    ]);
    // Said face to face there is nothing to send.
    expect(tidyBubbles(["[voice=giggling]", "Hi."], true)).toEqual(["Hi."]);
    // With a face too: a text keeps the voice, a line said aloud the face.
    const both = ["[voice=sleepy] [face=calm] Night.", "[face=shy] [voice] Hi"];
    expect(tidyBubbles(both, false)).toEqual([
      "[voice=sleepy] Night.",
      "[voice] Hi",
    ]);
    expect(tidyBubbles(both, true)).toEqual([
      "[face=calm] Night.",
      "[face=shy] Hi",
    ]);
  });

  it("starts a line at a face written inside one", () => {
    expect(
      tidyBubbles(["Haha... [face=thinking] *peels one eye open*"], true),
    ).toEqual(["Haha...", "[face=thinking] *peels one eye open*"]);
    expect(tidyBubbles(["Morning!! [face=shy]", "Hi."], true)).toEqual([
      "Morning!!",
      "[face=shy] Hi.",
    ]);
    expect(tidyBubbles(["Fine. [face=annoyed] Whatever."], false)).toEqual([
      "Fine.",
      "[face=annoyed] Whatever.",
    ]);
  });

  it("puts a face on words in brackets", () => {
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

describe("lines", () => {
  it("is a bubble per line with words in it", () => {
    expect(lines("wait really??\n\n running late\r\n  \n")).toEqual([
      "wait really??",
      " running late",
    ]);
    expect(lines("")).toEqual([]);
  });
});

describe("speakSchema", () => {
  it("takes an empty `to` as none", () => {
    expect(speakSchema.parse({ text: "hi", to: [] }).to).toEqual([]);
  });

  it("takes IDs as the prompt shows them, in backticks or quotes", () => {
    expect(
      speakSchema.parse({ text: "hi", to: ["`aru-rikuhachima`", '"bob"'] }).to,
    ).toEqual(["aru-rikuhachima", "bob"]);
    expect(speakSchema.safeParse({ text: "hi", to: ["Aru"] }).success).toBe(
      false,
    );
  });

  it("refuses nothing written", () => {
    expect(speakSchema.safeParse({ text: "\n  \n" }).success).toBe(false);
  });
});

describe("sendMessageSchema", () => {
  it("takes a chat address as the prompt shows it", () => {
    expect(
      sendMessageSchema.parse({
        sessionKey: "`chat:direct:asuna-ichinose`",
        text: "hi",
      }).sessionKey,
    ).toBe("chat:direct:asuna-ichinose");
  });

  it("offers one string and an address, both required", () => {
    const schema = z.toJSONSchema(sendMessageSchema) as {
      properties: Record<string, { type?: string }>;
      required: string[];
    };
    expect(schema.properties.text?.type).toBe("string");
    expect(schema.properties.sessionKey?.type).toBe("string");
    expect(schema.required).toEqual(["sessionKey", "text"]);
  });
});

describe("spokenWords", () => {
  it("leaves stage directions out of what a voice message says", () => {
    expect(spokenWords("*fast footsteps on the floor* I'm at the door!!")).toBe(
      "I'm at the door!!",
    );
    expect(spokenWords("I'm literally... *gasp*... sprinting")).toBe(
      "I'm literally... sprinting",
    );
    expect(spokenWords("wait *pants* i'm here")).toBe("wait i'm here");
    expect(spokenWords("Okay. *Waves* See you")).toBe("Okay. See you");
    expect(spokenWords("*sighs*")).toBe("");
    expect(spokenWords("so *hums* yeah *giggling* no")).toBe("so yeah no");
    expect(spokenWords("wait *breathy voice* hi")).toBe("wait hi");
    expect(spokenWords("*ため息* 会いたい")).toBe("会いたい");
  });

  it("leaves emoji out, and nothing else", () => {
    expect(spokenWords("Go go Hanae-chan!! 🌸🚀")).toBe("Go go Hanae-chan!!");
    expect(spokenWords("💖 so 👩🏽‍💻 busy ❤️, bye 🇯🇵 👍🏿!")).toBe("so busy, bye!");
    expect(spokenWords("room 1️⃣ 🕵️‍♀️")).toBe("room 1");
    const kept = "がんばって、先輩♪ 漢字も☆ カ\u3099 ♡ ★";
    expect(spokenWords(kept)).toBe(kept);
    expect(spokenWords("🌸🚀 ✨")).toBe("");
    expect(spokenWords("*waves* 👋")).toBe("");
    // A row too long to try in every way.
    expect(spokenWords(`${"👍🏻".repeat(900)}hello 👍🏻!`)).toBe("hello!");
  });

  it("keeps a stressed word without its asterisks", () => {
    expect(spokenWords("I *really* mean it")).toBe("I really mean it");
    expect(spokenWords("**so** tired")).toBe("so tired");
    expect(spokenWords("I am *human* too, and *humble*")).toBe(
      "I am human too, and humble",
    );
    expect(spokenWords("*本当に* 会いたい")).toBe("本当に 会いたい");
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

  it("takes a texted line that opens with how it sounds as a voice message, and reads it back the same", () => {
    const voice = {
      text: "Good night, Sensei.",
      type: "voice",
      voice: { sound: "sleepy" },
    } as const;
    expect(written("[voice=sleepy] Good night, Sensei.", [], false)).toEqual(
      voice,
    );
    expect(readAs(voice)).toBe("[voice=sleepy] Good night, Sensei.");
    expect(heardAs(voice)).toBe(readAs(voice));
    const plain = { text: "Hey.", type: "voice", voice: {} } as const;
    expect(written(readAs(plain), [], false)).toEqual(plain);
    // No longer than a voice takes as its mood.
    expect(written(`[voice=${"so ".repeat(30)}] Hi`, [], false)).toMatchObject({
      voice: { sound: expect.stringMatching(/^.{1,40}$/) },
    });
  });
});
