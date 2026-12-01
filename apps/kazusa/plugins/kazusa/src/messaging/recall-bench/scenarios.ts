/**
 * The engineered recall benchmark (chat-context-migration.md §4): moments
 * written so what a reply needs is known, five of each kind of memory, over a
 * shared background of everyday chats that only distract, some on the same
 * people and subjects. Lines read like the world's chats: whole bubbles,
 * actions, faces, some Japanese.
 *
 * Times are sim minutes before the moment the stimulus arrives (minute 0).
 * Every line is read by everyone who hears it. A huddle's audience is its
 * members present at the minute (`joins`, `leaves`).
 */

import { HELD_OUT } from "./heldout.ts";

export type Kind =
  /** The conversation going on: what the latest line picks up. */
  | "continuity"
  /**
   * A fast scene (a chunk a minute or so): the latest line points back many
   * minutes, past the tail's closed chunks.
   */
  | "fast-scene"
  /** A promise or request made hours or days ago, asked after. */
  | "promise"
  /** Told in one chat, asked about in another. */
  | "cross-chat"
  /** Asked by who said it, not what. */
  | "names"
  /** Asked in other words than were said. */
  | "paraphrase"
  /** Said or asked in Japanese, which keywords don't split. */
  | "japanese"
  /** Joined late or left early: only what they heard may come back. */
  | "late-joiner"
  /** Another scene on the same subject or people competes. */
  | "distractor"
  /**
   * §5: the moment names something by a wiki page (a place, group, event or
   * thing under another name), and what bears on it was said about the page,
   * not in the moment's words.
   */
  | "wiki-link"
  /**
   * §5: the moment matches one chunk, and what it needs is in the chunk just
   * before or after it (a late answer, a reason before a decision).
   */
  | "adjacent"
  /**
   * §6: what the reply needs is a note in the reader's wiki, learned before
   * passive recall's window or never said in a chat they can reach.
   */
  | "wiki-note"
  /** §6: a note is a gist; the conversation it came from has the detail. */
  | "note-source"
  /**
   * §6: the moment names no page; a conversation it recalls does, and that
   * page's note is what the reply needs.
   */
  | "episode-page"
  /**
   * §6: a wiki passage the moment reaches has the words that find the
   * conversation it needs.
   */
  | "passage-cue"
  /**
   * Beyond the tail: said 12–70 sim hours before, in another chat or past a
   * silence.
   */
  | "far"
  /**
   * Older than passive recall's 72 hours: the character looks it up with
   * `recall` (`query`), which doesn't fade.
   */
  | "old"
  /** The moment points at it without its words. */
  | "vague"
  /** Several similar conversations; only one is the one meant. */
  | "crowded"
  /** A fact that changed later: the latest version is needed. */
  | "superseded"
  /** What one person said, among several who talked about it. */
  | "who-said"
  /** The person speaking asks after what they said lately, not in its words. */
  | "speaker"
  /** Something going on right now in another chat bears on the moment. */
  | "elsewhere"
  /** Earlier in the same chat, two conversations or more back. */
  | "same-chat";

/** How a line was sent, beyond its words. */
export interface Extra {
  readonly type?: "action";
  readonly face?: { readonly name: string; readonly seen: string };
}

/** `[minute, sender, text, extra?]`. */
export type Line = readonly [number, string, string, Extra?];

export interface Chat {
  /** A chat id: `huddle:…`, `direct:…` or `group:…`. */
  readonly id: string;
  readonly members: readonly string[];
  readonly lines: readonly Line[];
  /** Member → the minute they walked up (a huddle) or were added. */
  readonly joins?: Readonly<Record<string, number>>;
  /** Member → the minute they walked away. */
  readonly leaves?: Readonly<Record<string, number>>;
}

/**
 * A wiki page the reader knows: its name, what else it is called, and its lead
 * (embedded, as the wiki's passages are).
 */
export interface PageStub {
  readonly id: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly text: string;
  /** `## Title` sections of the world page (§6). */
  readonly sections?: Readonly<Record<string, string>>;
}

/** `[date, source, text]`, as a note line in the reader's wiki. */
export type NoteStub = readonly [date: string, source: string, text: string];

/** A page of the reader's own (§6): a place or thing, with its notes. */
export interface OwnPageStub {
  readonly id: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly text: string;
  readonly notes?: readonly NoteStub[];
}

export interface Scenario {
  readonly id: string;
  readonly kind: Kind;
  /** Whose turn it is. */
  readonly reader: string;
  readonly chats: readonly Chat[];
  /** What wakes them, at minute 0, in one of `chats`. */
  readonly stimulus: {
    readonly chat: string;
    readonly sender: string;
    readonly text: string;
  };
  /** Lines (by text) a good reply depends on. */
  readonly needed: readonly string[];
  /** Lines (by text) that are fair background; anything else is noise. */
  readonly related?: readonly string[];
  /** Lines (by text) the reader never heard: must never come back. */
  readonly unheard?: readonly string[];
  /** Wiki pages in play: named in the moment by name or alias. */
  readonly pages?: readonly PageStub[];
  /**
   * The reader's own wiki beyond the background (§6): notes on people, by
   * person id, and pages of their own.
   */
  readonly wiki?: {
    readonly notes?: Readonly<Record<string, readonly NoteStub[]>>;
    readonly mine?: readonly OwnPageStub[];
  };
  /** Wiki text (a note, a passage) a good reply depends on (§6). */
  readonly neededWiki?: readonly string[];
  /**
   * What the character searches with `recall` (active recall, §6): scored as
   * the tool reads, with no fading, instead of passive recall.
   */
  readonly query?: string;
}

export const NAMES: Readonly<Record<string, string>> = {
  aoi: "Aoi",
  ben: "Ben",
  chika: "Chika",
  daichi: "Daichi",
  emi: "Emi",
  fuyu: "Fuyu",
  hana: "Hana",
  kai: "Kai",
};

/**
 * Everyone's page, as the world wiki would lead it: a mention of one links to
 * the chats that name them (§5), and must not flood recall with them.
 */
export const PEOPLE: readonly PageStub[] = Object.entries({
  aoi: "a second-year student and a member of the club with Ben, Chika, Daichi, Emi and Fuyu. Organised; keeps track of the club's folders and sheets.",
  ben: "a second-year student and a member of the club. Runs the club's movie nights and polls; good with lights and anything electrical.",
  chika:
    "a second-year student and a member of the club. Opens the club room most days and deals with the advisor and the paperwork.",
  daichi:
    "a second-year student and a member of the club. Anxious about tests, scared of horror films, often first to ask what is going on.",
  emi: "a second-year student and a member of the club. Loud, organises class events, has a cat that knocks things off counters.",
  fuyu: "a second-year student, a member of the club and of the Cooking Club. Quiet; paints and sketches.",
  hana: "a second-year student. Practical, takes notes, volunteers for school clean-ups.",
  kai: "a second-year student. Reluctant volunteer, good with tools, finds strange things.",
}).map(([id, lead]) => {
  const name = NAMES[id];
  return { id, name, text: `${name} is ${lead}` };
});

const H = 60;
const D = 24 * H;

const act = (minute: number, who: string, text: string): Line => [
  minute,
  who,
  text,
  { type: "action" },
];
const face = (
  minute: number,
  who: string,
  seen: string,
  text: string,
): Line => [minute, who, text, { face: { name: "mood", seen } }];

/** A two-person text chat, its id from the pair. */
const direct = (a: string, b: string, lines: readonly Line[]): Chat => ({
  id: `direct:${[a, b].sort().join("-")}`,
  members: [a, b],
  lines,
});

/** A text chat the two have, with one old line so it exists. */
const quiet = (a: string, b: string): Chat =>
  direct(a, b, [[-6 * D, b, "Hey, saving your number. It's me."]]);

/**
 * A scene up to (not including) line `end`, moved so its last kept line is
 * `gap` minutes before the moment.
 */
function upTo(chat: Chat, end: number, gap = 1): Chat {
  const lines = chat.lines.slice(0, end);
  const shift = -gap - lines[lines.length - 1][0];
  return {
    ...chat,
    lines: lines.map(([minute, ...rest]) => [minute + shift, ...rest] as Line),
  };
}

/**
 * Everyday chats every scenario carries: the readers' other days. Some share
 * people and subjects with the scenarios (last year's festival, another trip to
 * the coast, a different key, the cafeteria), so they compete; none holds what
 * a scenario's reply needs.
 */
export const BACKGROUND: readonly Chat[] = [
  {
    id: "group:club",
    members: ["aoi", "ben", "chika", "daichi", "emi", "fuyu"],
    lines: [
      [
        -3 * D + 40,
        "chika",
        "Club room is unlocked. Whoever gets there first, open the windows, it smells like old paint and regret.",
      ],
      [
        -3 * D + 44,
        "ben",
        "On it. Also there are three umbrellas by the door that belong to nobody, apparently.",
      ],
      [
        -3 * D + 50,
        "aoi",
        "The green one is mine. Leave it there, I'll grab it after class.",
      ],
      [
        -2 * D - 280,
        "daichi",
        "Printer's out of toner again. Somebody ask the office before the festival rush or we're printing everything at the library.",
      ],
      [
        -2 * D - 270,
        "emi",
        "Asked yesterday. Thursday at the earliest, they said, with a face like I'd asked for a kidney.",
      ],
      act(-2 * D - 268, "fuyu", "slow-claps from the beanbag"),
      [
        -D - 400,
        "chika",
        "Does anyone have the attendance sheet from Monday? The advisor wants it signed by today.",
      ],
      [
        -D - 395,
        "aoi",
        "Blue folder, second shelf from the top. Under the old festival posters.",
      ],
      [
        -D - 390,
        "chika",
        "Got it. Signing it and sliding it under her door like a coward.",
      ],
      [
        -D - 200,
        "ben",
        "Movie night poll! Horror or the space documentary? Vote with a sticker.",
      ],
      [
        -D - 190,
        "daichi",
        "Space documentary. Horror gives me nightmares for a week and you all know it.",
      ],
      face(
        -D - 185,
        "emi",
        "grinning, chin on her hands",
        "Horror. Obviously. We'll hold Daichi's hand.",
      ),
      [
        -D - 180,
        "ben",
        "Tie again. Coin flip on Friday like a civilised club.",
      ],
      [
        -300,
        "chika",
        "The vending machine on the second floor finally takes cards. Small victories.",
      ],
      [
        -295,
        "daichi",
        "Does it still eat coins though? It took two of mine last week and showed no remorse.",
      ],
      [
        -290,
        "chika",
        "It ate one of mine this morning. Card only, trust nothing.",
      ],
    ],
  },
  {
    // Last year's festival: the stall's subject, another year.
    id: "group:festival-last-year",
    members: ["aoi", "ben", "chika", "emi"],
    lines: [
      [
        -3 * D + 100,
        "emi",
        "Found the photos from last year's festival stall! The crepes that caught fire, the whole disaster.",
      ],
      face(
        -3 * D + 102,
        "ben",
        "covering his face",
        "Please delete the one where I'm putting out the crepe pan with a menu.",
      ),
      [
        -3 * D + 104,
        "chika",
        "Never. Also reminder that last year we lost two thousand yen because nobody counted the float.",
      ],
      [
        -3 * D + 106,
        "aoi",
        "And the flyers blew into the pond. We learned nothing and we will learn it again.",
      ],
    ],
  },
  {
    // Another trip to the coast: the class trip's subject.
    id: "direct:aoi-emi",
    members: ["aoi", "emi"],
    lines: [
      [
        -2 * D - 100,
        "emi",
        "Did you finish the reading for history? I fell asleep on page twelve, face first.",
      ],
      [
        -2 * D - 95,
        "aoi",
        "Barely. The trade routes chapter is long, but the maps help a lot.",
      ],
      [
        -D - 50,
        "emi",
        "My cat knocked my phone into the sink this morning. Phone survived. Cat is unrepentant.",
      ],
      [
        -D - 45,
        "aoi",
        "Bag of rice, overnight. And maybe keep the phone off the counter.",
      ],
      [
        -D - 40,
        "emi",
        "The counter is the cat's kingdom. I just pay rent there.",
      ],
      [
        -700,
        "emi",
        "My family's going to the coast this weekend, the beach by the old pier. Want anything?",
      ],
      [
        -695,
        "aoi",
        "Those salted caramels from the pier shop, if they still sell them. I'll pay you back.",
      ],
      [
        -200,
        "emi",
        "Lunch tomorrow? The noodle place near the station reopened.",
      ],
      [-195, "aoi", "Yes please, the ramen there is the best in town."],
    ],
  },
  {
    id: "huddle:kitchen",
    members: ["aoi", "daichi", "fuyu", "kai"],
    lines: [
      [
        -D - 700,
        "fuyu",
        "Whose turn is it to clean the fridge? Something in the back has developed opinions.",
      ],
      [
        -D - 698,
        "daichi",
        "Not mine. The chart on the door says Aoi, I'm just the messenger.",
      ],
      [
        -D - 696,
        "aoi",
        "Fine. Saturday morning. Nobody touch the mystery container until then.",
      ],
      act(
        -D - 695,
        "kai",
        "holds the mystery container at arm's length and puts it back very gently",
      ),
      [
        -D - 690,
        "daichi",
        "Also the kettle clicks now. I think the switch is dying.",
      ],
      [-D - 688, "fuyu", "It's clicked for a year. It's a feature."],
      [
        -600,
        "daichi",
        "Made too much curry, help yourselves, big pot on the stove.",
      ],
      [-598, "aoi", "You're a hero. Spicy or mild?"],
      [
        -596,
        "daichi",
        "Mild with extra carrots. The spicy one was a war crime last time.",
      ],
      face(
        -594,
        "fuyu",
        "deadpan",
        "I liked the spicy one. My eyebrows grew back eventually.",
      ),
    ],
  },
  {
    // A key to another room: competes with the key and ledger scenarios.
    id: "huddle:gym-storage",
    members: ["ben", "chika", "kai", "hana"],
    lines: [
      [
        -2 * D + 300,
        "kai",
        "The key to the gym storage hangs on the nail behind the scoreboard, don't take it home again.",
      ],
      [
        -2 * D + 301,
        "hana",
        "That was once! And I brought it back the next morning.",
      ],
      [
        -2 * D + 303,
        "ben",
        "Once is how it starts. Nail, scoreboard, every time.",
      ],
    ],
  },
  {
    // The cafeteria, again and again: what the hub case must not flood with.
    id: "huddle:cafeteria",
    members: ["daichi", "ben", "emi", "hana"],
    lines: [
      [-50 * H, "ben", "The cafeteria curry is somehow worse than yesterday."],
      [
        -50 * H + 1,
        "emi",
        "It's the same curry, Ben. It's always the same curry.",
      ],
      [-26 * H, "emi", "Cafeteria is out of milk bread again. Third day."],
      [
        -26 * H + 1,
        "daichi",
        "They must be hoarding it. There's a milk bread vault somewhere.",
      ],
      [-3 * H, "ben", "Saving a table by the window in the cafeteria, hurry."],
      [-3 * H + 1, "daichi", "Coming, grab me a tray."],
      act(
        -3 * H + 2,
        "hana",
        "slides into the window seat before either of them",
      ),
    ],
  },
];

/** A long huddle: planning the festival stall, beat by beat. */
const STALL: Chat = {
  id: "huddle:stall",
  members: ["aoi", "ben", "chika", "daichi"],
  lines: [
    // 0: the spot and the wind
    [
      -60,
      "chika",
      "Okay, festival stall. We got the corner spot by the gate, which is amazing for foot traffic and terrible for wind.",
    ],
    [
      -59,
      "ben",
      "Wind matters if we do anything with paper. Last year the flyers were in the pond within the hour.",
    ],
    [
      -59,
      "aoi",
      "Then no flyers. We paint the menu on a board and nail it to the frame so it can't fly anywhere.",
    ],
    act(
      -58,
      "chika",
      "writes BOARD MENU on the whiteboard and underlines it twice",
    ),
    // 4: what to sell
    [
      -57,
      "chika",
      "What are we actually selling? Something we can make ahead, please, I'm not frying for eight hours.",
    ],
    face(
      -56,
      "ben",
      "lighting up",
      "Taiyaki! My aunt has the iron molds and she said we can borrow them if we bring them back clean.",
    ),
    [
      -56,
      "aoi",
      "Taiyaki needs a burner, though, and the festival rules say one gas burner per stall. Only one.",
    ],
    [
      -55,
      "chika",
      "One burner's enough if we run two molds at a time. Red bean and custard, nothing fancier.",
    ],
    [
      -54,
      "ben",
      "Custard sells better. Red bean is for grandparents. Two thirds custard?",
    ],
    [
      -54,
      "aoi",
      "Two thirds custard. And the molds go back to your aunt on Sunday, washed, oiled, in the original box.",
    ],
    [-53, "ben", "Sunday, washed, oiled, box. She'll check, she's like that."],
    // 11: batter
    [-52, "chika", "Batter has to rest overnight in a fridge. Club fridge?"],
    [
      -51,
      "daichi",
      "If somebody finally clears out whatever is living in the back of it.",
    ],
    face(
      -50,
      "aoi",
      "groaning",
      "I know, I know, I'm on the chart. Saturday morning, before the batter goes in. Moving on.",
    ),
    // 14: money
    [
      -49,
      "chika",
      "Money. The school gives us a five thousand yen float and wants receipts for everything.",
    ],
    [
      -48,
      "ben",
      "Receipts go in an envelope in the cash box. Not loose. Never loose again.",
    ],
    [
      -47,
      "aoi",
      "And we count the float twice, once at opening and once at closing, always with two people watching.",
    ],
    [
      -46,
      "chika",
      "Two people counting. Ben and me at opening, Aoi and me at closing, since I'm the one with the cash box key.",
    ],
    [-45, "ben", "Prices? Two hundred each, or three for five hundred?"],
    [
      -44,
      "aoi",
      "Three for five hundred makes change a nightmare. Flat two hundred, and a sign that says so.",
    ],
    [
      -43,
      "chika",
      "Flat two hundred, painted under the menu, big enough to read from the gate.",
    ],
    // 21: shifts
    [
      -42,
      "daichi",
      "Shifts. It runs ten to six. Nobody stands at a burner for eight hours, I'm not losing my eyebrows like Fuyu.",
    ],
    [
      -41,
      "aoi",
      "Two hour shifts, two people each. One fries, one takes money, then swap.",
    ],
    [
      -40,
      "chika",
      "I can do ten to twelve and two to four. I've got the choir thing at noon.",
    ],
    [
      -39,
      "ben",
      "I'll take twelve to two and four to six. I'm useless before ten anyway.",
    ],
    [
      -38,
      "daichi",
      "And I'll cover the afternoon, two to six, if Aoi takes ten to two. Everyone gets a break.",
    ],
    [-37, "aoi", "Deal. Write it down before anyone changes their mind."],
    // 27: decorations
    [
      -36,
      "chika",
      "Decorations! Lanterns along the frame, the paper ones from the storage room.",
    ],
    face(
      -35,
      "ben",
      "flatly",
      "Paper lanterns. In the windy corner. We just agreed paper goes in the pond.",
    ),
    [
      -34,
      "chika",
      "Fabric ones, then. My grandmother has a whole box of fabric lanterns she never uses.",
    ],
    [
      -33,
      "aoi",
      "Fabric lanterns, tied at both ends. And a tarp in case it rains, the forecast says maybe.",
    ],
    [
      -32,
      "daichi",
      "I have a blue tarp in the garage and bungee cords. I'll bring both.",
    ],
    act(-31, "ben", "pretends to be a lantern blowing away"),
    // 33: forms and the advisor
    [
      -30,
      "chika",
      "Last thing, the health form. Anyone serving food signs it and washes hands at the station.",
    ],
    [
      -29,
      "aoi",
      "I'll print the forms at the library, the club printer is still dead.",
    ],
    [-28, "ben", "Four copies. Daichi signs one too."],
    [
      -27,
      "chika",
      "And somebody tells the advisor we picked taiyaki before Friday. She's asked twice already.",
    ],
    [
      -26,
      "ben",
      "I'll tell her tomorrow morning, I have her class first period.",
    ],
    // 38: wrap-up chatter
    [
      -25,
      "daichi",
      "Is anyone else starving? Talking about custard for an hour was a mistake.",
    ],
    [-24, "chika", "There's curry in the kitchen, Daichi made a vat of it."],
    face(-23, "daichi", "proud", "It's a pot. A big pot. Mild, extra carrots."),
    [
      -22,
      "aoi",
      "I'm writing the whole list on the whiteboard so nobody can claim they forgot.",
    ],
    act(
      -21,
      "aoi",
      "fills the whiteboard edge to edge, then adds a tiny taiyaki drawing in the corner",
    ),
  ],
};

/** A long text thread: moving the club's room. */
const MOVE: Chat = {
  id: "group:move",
  members: ["aoi", "daichi", "emi", "fuyu"],
  lines: [
    // 0
    [
      -200,
      "daichi",
      "Office confirmed it: we're moving from 3B to the old music room in the east wing.",
    ],
    [
      -198,
      "emi",
      "The music room has a piano nobody can move. We're going to work around a piano?",
    ],
    [
      -197,
      "fuyu",
      "The piano stays. We get the room as is, piano included, from next Monday.",
    ],
    [
      -195,
      "aoi",
      "Fine, the piano can be a shelf. What actually comes with us from 3B?",
    ],
    // 4
    [
      -193,
      "daichi",
      "Two bookcases, the costume cabinet, the sewing machine, and the twelve chairs.",
    ],
    [
      -191,
      "emi",
      "The chairs are the school's, they stay. The music room has its own stools.",
    ],
    face(
      -190,
      "fuyu",
      "wincing",
      "Stools without backs for three hour meetings. My spine is already filing a complaint.",
    ),
    [
      -188,
      "aoi",
      "We take the four good chairs that are ours, the cushioned ones, and leave the rest.",
    ],
    // 8
    [
      -186,
      "daichi",
      "The cabinet's the problem. Solid oak, took four of us to get it up the stairs.",
    ],
    [
      -184,
      "emi",
      "The east wing has a freight elevator. You book it through the janitor, Mr Sato.",
    ],
    [
      -182,
      "fuyu",
      "Mr Sato only takes bookings in person, between seven and eight in the morning. He's very specific.",
    ],
    [
      -180,
      "aoi",
      "I'll go tomorrow at seven thirty and book the elevator for Saturday afternoon.",
    ],
    [
      -178,
      "daichi",
      "Saturday afternoon works. I'll borrow my brother's dolly for the cabinet.",
    ],
    // 13
    [
      -176,
      "emi",
      "Costumes come out of the cabinet first, or the doors swing open on the way.",
    ],
    [-174, "fuyu", "I've got six big laundry bags. Pack them by character?"],
    [
      -172,
      "aoi",
      "By character, and label every bag. Last time the king's cloak ended up with the pirate hats.",
    ],
    // 16
    [
      -170,
      "daichi",
      "Who keeps the key to the new room? The office gives out exactly one.",
    ],
    [-168, "emi", "Fuyu. You're always first in the morning anyway."],
    [
      -166,
      "fuyu",
      "Okay, I keep the key. If you need it after five, text me before I leave, I'm not coming back for it.",
    ],
    // 19
    [
      -164,
      "aoi",
      "The sewing machine goes by car, not on the dolly, it can't take the bumps.",
    ],
    [
      -162,
      "daichi",
      "My mum can drive it over Saturday at three if someone meets her at the gate.",
    ],
    [
      -160,
      "emi",
      "I'll meet her at three. I know the car, it's the one with the dent shaped like Hokkaido.",
    ],
    // 22
    [
      -158,
      "fuyu",
      "So: Aoi books the elevator, Daichi brings the dolly, I pack costumes, Emi meets the car.",
    ],
    [
      -156,
      "aoi",
      "And everyone shows up at one on Saturday in clothes you don't mind getting dusty.",
    ],
    [
      -150,
      "daichi",
      "Also, unrelated, does anyone know if the cafeteria does the cheese katsu on Fridays now?",
    ],
    [-148, "emi", "Fridays and Mondays. You're welcome."],
    face(
      -146,
      "daichi",
      "reverent",
      "This club is a fountain of essential knowledge.",
    ),
  ],
};

/** The art room: the mural, with a long digression in the middle. */
const MURAL: Chat = {
  id: "huddle:art-room",
  members: ["fuyu", "emi", "chika"],
  lines: [
    [
      -200,
      "emi",
      "Okay, the mural. The long wall by the stairs, about six metres, and we have permission until the end of the month.",
    ],
    [
      -199,
      "chika",
      "Six metres is a lot of wall. Sketch first, or we paint ourselves into a corner, literally.",
    ],
    [
      -199,
      "fuyu",
      "I'll do the sketch this weekend if someone tells me the theme the council signed off on.",
    ],
    [
      -198,
      "emi",
      "Four seasons, left to right. Spring by the door, winter by the window.",
    ],
    [
      -197,
      "fuyu",
      "And are we buying paint, or is it leftovers from the storage room again?",
    ],
    face(
      -196,
      "emi",
      "shrugging",
      "No idea yet, Chika's asking around. Which reminds me, has anyone seen my good brush?",
    ),
    [
      -195,
      "chika",
      "The fan brush? It's soaking in the jar by the sink, someone left it in acrylic overnight.",
    ],
    [
      -194,
      "emi",
      "Someone. Mysterious someone. Anyway, the storage room needs sorting before anything else.",
    ],
    [
      -193,
      "fuyu",
      "There's a sewing machine in there from before the war, I swear, and a box of rubber chickens.",
    ],
    act(
      -192,
      "chika",
      "holds up a rubber chicken from the shelf like a trophy",
    ),
    [-191, "emi", "Why does an art club own rubber chickens."],
    [
      -190,
      "fuyu",
      "Still-life practice, according to the label. In someone's handwriting from 1998.",
    ],
    [
      -189,
      "chika",
      "Right. I heard back from the council treasurer: eight thousand yen for materials, receipts or it comes out of our pockets.",
    ],
    [
      -188,
      "emi",
      "Eight thousand covers the colours we're missing, and brushes if we're careful.",
    ],
    [
      -187,
      "fuyu",
      "I'll put a shopping list in the sketch margin, colour by colour, with prices.",
    ],
    [-186, "chika", "Good. I'm off, choir in five minutes."],
  ],
};

/** A fast scene: card night in the club room, a line every half minute. */
const CARDS: Chat = {
  id: "huddle:cards",
  members: ["aoi", "ben", "chika", "daichi"],
  lines: [
    [
      -18,
      "chika",
      "Okay, house rules before anyone touches a card: jokers are wild, but only in the first round, and if you call a bluff and you're wrong you draw three. Write that down, Ben.",
    ],
    act(
      -17.6,
      "ben",
      "writes JOKERS WILD ROUND ONE and WRONG BLUFF = DRAW THREE on the back of a receipt, then holds it up like a court document",
    ),
    [
      -17.2,
      "daichi",
      "And the stakes. I'm not playing for nothing, that's how you end up with Aoi stalling for twenty minutes.",
    ],
    face(
      -16.8,
      "aoi",
      "grinning, chin up",
      "Fine. Loser buys everyone's snacks from the convenience store on the corner, and the winner picks the movie for Friday. No take-backs, no crying.",
    ),
    [
      -16.4,
      "ben",
      "Snacks AND the movie. Then I'm picking that four hour space documentary out of pure spite if I win, you've all been warned.",
    ],
    [
      -16,
      "chika",
      "Teams: Aoi and me against the boys. Daichi, you're with Ben, try to keep him from bluffing on every single hand like last time.",
    ],
    face(
      -15.6,
      "daichi",
      "already tired",
      "I'll do my best, but he's a menace. He bluffed a pair of twos into a full house last week and won.",
    ),
    [
      -15.2,
      "ben",
      "Strategic confidence. It's a skill. You'd know if you had any.",
    ],
    act(
      -14.8,
      "chika",
      "shuffles with a riffle that sends two cards flying under the sofa",
    ),
    [
      -14.4,
      "aoi",
      "Leave them, they're the sevens, nobody needs sevens. And Daichi, you said your train's at nine fifteen, so if it runs late we stop at nine sharp whatever the score.",
    ],
    [
      -14,
      "daichi",
      "Nine sharp, yeah. If I miss that train my mum will make me walk the dog at six in the morning for a week.",
    ],
    [
      -13.6,
      "ben",
      "Then we play fast. Chika, deal, and no peeking at the bottom card this time, I saw you.",
    ],
    face(
      -13.2,
      "chika",
      "innocent, eyes wide",
      "I would never. I merely glanced at the table, which happened to be near the deck.",
    ),
    act(
      -12.8,
      "aoi",
      "slaps a joker down immediately and calls it the queen of spades with a perfectly straight face",
    ),
    [
      -12.4,
      "daichi",
      "Bluff. That's a bluff, you can't have a queen of spades, I'm holding it right here, look.",
    ],
    face(
      -12,
      "aoi",
      "triumphant",
      "Jokers are wild in the first round. It's whatever I say it is. You called wrong, so that's three cards for you, rules are rules.",
    ),
    act(
      -11.6,
      "daichi",
      "draws three cards with the grief of a man drawing his own sentence",
    ),
    [
      -11.2,
      "ben",
      "Wait, is it still round one? I thought round one ended when Chika dropped the sevens under the sofa.",
    ],
    [
      -10.8,
      "chika",
      "Round one ends when the first hand ends. Sevens on the floor don't end anything, they're just on the floor.",
    ],
    [
      -10.4,
      "aoi",
      "Hana texted, by the way, she's not coming, her phone is at four percent and she's stuck charging it at the library.",
    ],
    [
      -10,
      "ben",
      "Four percent. Classic Hana. Okay, my turn: two kings, and I'm not bluffing, Daichi, don't make that face at me.",
    ],
    face(
      -9.6,
      "daichi",
      "suspicious",
      "You always say you're not bluffing when you're bluffing. That's your entire tell, Ben, the announcement.",
    ),
    [
      -9.2,
      "chika",
      "Call it or don't. The clock's moving and we've got a train to respect.",
    ],
    [
      -8.8,
      "daichi",
      "Not calling. I've drawn enough cards tonight for three lifetimes.",
    ],
    act(
      -8.4,
      "ben",
      "reveals two actual kings and does a slow victory lap around the coffee table",
    ),
    [
      -8,
      "aoi",
      "Okay that's annoying. Second round: jokers aren't wild anymore, so nobody try anything cute with them.",
    ],
    [
      -7.6,
      "chika",
      "Second round, no wild jokers. Aoi, you're down to four cards, you're the one to beat.",
    ],
    face(
      -7.2,
      "aoi",
      "smug, fanning her cards",
      "Four cards and a dream. Daichi, you're holding what, eleven? Twelve?",
    ),
    [
      -6.8,
      "daichi",
      "Thirteen. Thank you for asking. I'm building a library over here.",
    ],
    act(
      -6.4,
      "ben",
      "steals a crisp from the open bag, which is supposed to be the winner's",
    ),
    [
      -6,
      "chika",
      "Hey! Those are the winner's crisps, Ben, put it back or I'm adding it to the loser's shopping list.",
    ],
    [
      -5.6,
      "ben",
      "Adding a crisp to a shopping list isn't a real punishment. Also I'm about to win, so they're basically mine.",
    ],
    face(
      -5.2,
      "aoi",
      "narrowing her eyes",
      "Bold talk from the team that's holding seventeen cards between them.",
    ),
    [
      -4.8,
      "daichi",
      "Fourteen now. I picked up one more because I misread a three as an eight, don't ask.",
    ],
    act(
      -4.4,
      "chika",
      "plays a pair of nines and leans back like a mafia boss",
    ),
    [
      -4,
      "aoi",
      "Pair of jacks on your nines. Two cards left, gentlemen, start counting your coins.",
    ],
    [
      -3.6,
      "ben",
      "Bluff. That's a bluff, you don't have two jacks, I've got one of them right here somewhere.",
    ],
    act(
      -3.2,
      "aoi",
      "turns over two real jacks without a word and slides them into the middle of the table",
    ),
    [
      -2.8,
      "ben",
      "That's... okay. That's three cards for me. This is a conspiracy.",
    ],
    [
      -2.4,
      "chika",
      "That's the rule you wrote down yourself, Ben. On the receipt. In capital letters.",
    ],
    face(
      -2,
      "daichi",
      "checking his phone, alarmed",
      "It's eight fifty-two. Okay, okay, one more round and then I really have to run.",
    ),
  ],
};

const fastScene: Scenario[] = [
  {
    // Seven minutes back: in the tail's last ten minutes, past its chunks.
    id: "fast-jokers",
    kind: "fast-scene",
    reader: "ben",
    chats: [upTo(CARDS, CARDS.lines.length)],
    stimulus: {
      chat: "huddle:cards",
      sender: "daichi",
      text: "Last round then. I'm playing my joker as an ace, that's a winning hand, read it and weep.",
    },
    needed: [
      "Okay that's annoying. Second round: jokers aren't wild anymore, so nobody try anything cute with them.",
      "Second round, no wild jokers. Aoi, you're down to four cards, you're the one to beat.",
    ],
  },
  {
    // Thirteen minutes back: past the tail's minutes and its chunks.
    id: "fast-train",
    kind: "fast-scene",
    reader: "aoi",
    chats: [upTo(CARDS, CARDS.lines.length)],
    stimulus: {
      chat: "huddle:cards",
      sender: "ben",
      text: "One more round, come on, the night is young. What's the worst that happens if you're a bit late?",
    },
    needed: [
      "Nine sharp, yeah. If I miss that train my mum will make me walk the dog at six in the morning for a week.",
      "Leave them, they're the sevens, nobody needs sevens. And Daichi, you said your train's at nine fifteen, so if it runs late we stop at nine sharp whatever the score.",
    ],
  },
  {
    // The stakes, from the very start of the scene.
    id: "fast-stakes",
    kind: "fast-scene",
    reader: "daichi",
    chats: [upTo(CARDS, CARDS.lines.length)],
    stimulus: {
      chat: "huddle:cards",
      sender: "aoi",
      text: "So, Daichi, looks like your team is losing. You remember what that means, right?",
    },
    needed: [
      "Fine. Loser buys everyone's snacks from the convenience store on the corner, and the winner picks the movie for Friday. No take-backs, no crying.",
    ],
    related: [
      "And the stakes. I'm not playing for nothing, that's how you end up with Aoi stalling for twenty minutes.",
      "Snacks AND the movie. Then I'm picking that four hour space documentary out of pure spite if I win, you've all been warned.",
    ],
  },
  {
    // A rule set at the start, invoked a quarter of an hour on.
    id: "fast-rule",
    kind: "fast-scene",
    reader: "chika",
    chats: [upTo(CARDS, 38)],
    stimulus: {
      chat: "huddle:cards",
      sender: "ben",
      text: "Wait, why do I have to pick up anything? Where does it say that?",
    },
    needed: [
      "Okay, house rules before anyone touches a card: jokers are wild, but only in the first round, and if you call a bluff and you're wrong you draw three. Write that down, Ben.",
      "writes JOKERS WILD ROUND ONE and WRONG BLUFF = DRAW THREE on the back of a receipt, then holds it up like a court document",
    ],
  },
];

const continuity: Scenario[] = [
  {
    // The count rules, two to three chunks back, while the talk is now on
    // decorations.
    id: "stall-float",
    kind: "continuity",
    reader: "aoi",
    chats: [upTo(STALL, 33)],
    stimulus: {
      chat: "huddle:stall",
      sender: "chika",
      text: "Oh wait, before I forget, at closing it's you and me with the cash box, right? Not Ben?",
    },
    needed: [
      "And we count the float twice, once at opening and once at closing, always with two people watching.",
      "Two people counting. Ben and me at opening, Aoi and me at closing, since I'm the one with the cash box key.",
    ],
    related: [
      "Money. The school gives us a five thousand yen float and wants receipts for everything.",
    ],
  },
  {
    // The burner rule from near the start, at the very end.
    id: "stall-burner",
    kind: "continuity",
    reader: "ben",
    chats: [upTo(STALL, STALL.lines.length)],
    stimulus: {
      chat: "huddle:stall",
      sender: "aoi",
      text: "Ben, when you see the advisor tomorrow, can you also ask if we're allowed a second burner? Two molds is going to be slow.",
    },
    needed: [
      "Taiyaki needs a burner, though, and the festival rules say one gas burner per stall. Only one.",
      "I'll tell her tomorrow morning, I have her class first period.",
    ],
    related: [
      "One burner's enough if we run two molds at a time. Red bean and custard, nothing fancier.",
      "And somebody tells the advisor we picked taiyaki before Friday. She's asked twice already.",
    ],
  },
  {
    // The molds' return, asked from the middle of the money talk.
    id: "stall-molds",
    kind: "continuity",
    reader: "ben",
    chats: [upTo(STALL, 21)],
    stimulus: {
      chat: "huddle:stall",
      sender: "daichi",
      text: "Wait, your aunt's molds, does she want them back right after the festival or is there a deadline?",
    },
    needed: [
      "Two thirds custard. And the molds go back to your aunt on Sunday, washed, oiled, in the original box.",
      "Sunday, washed, oiled, box. She'll check, she's like that.",
    ],
    related: [
      "Taiyaki! My aunt has the iron molds and she said we can borrow them if we bring them back clean.",
    ],
  },
  {
    // The dolly, mid-thread, once the elevator is booked.
    id: "move-dolly",
    kind: "continuity",
    reader: "emi",
    chats: [upTo(MOVE, MOVE.lines.length)],
    stimulus: {
      chat: "group:move",
      sender: "aoi",
      text: "Booked! Mr Sato gave us the elevator from one to five on Saturday. Is the dolly still happening?",
    },
    needed: [
      "Saturday afternoon works. I'll borrow my brother's dolly for the cabinet.",
      "I'll go tomorrow at seven thirty and book the elevator for Saturday afternoon.",
    ],
    related: [
      "The cabinet's the problem. Solid oak, took four of us to get it up the stairs.",
    ],
  },
  {
    // The chairs, from early in the thread.
    id: "move-chairs",
    kind: "continuity",
    reader: "daichi",
    chats: [upTo(MOVE, MOVE.lines.length)],
    stimulus: {
      chat: "group:move",
      sender: "fuyu",
      text: "Wait, are we taking the comfy chairs from 3B or do they stay? My spine needs to know.",
    },
    needed: [
      "We take the four good chairs that are ours, the cushioned ones, and leave the rest.",
      "The chairs are the school's, they stay. The music room has its own stools.",
    ],
    related: [
      "Stools without backs for three hour meetings. My spine is already filing a complaint.",
    ],
  },
];

const promise: Scenario[] = [
  {
    id: "promise-notes",
    kind: "promise",
    reader: "aoi",
    chats: [
      direct("aoi", "fuyu", [
        [
          -2 * D - 30,
          "fuyu",
          "I missed physics for the dentist. Could I borrow your notes on Thursday? I'll guard them with my life.",
        ],
        [
          -2 * D - 28,
          "aoi",
          "Sure, I'll bring my physics notebook Thursday, the one with the yellow cover.",
        ],
        face(
          -2 * D - 27,
          "fuyu",
          "hands pressed together",
          "Lifesaver. Back to you Friday, promise.",
        ),
      ]),
    ],
    stimulus: {
      chat: "direct:aoi-fuyu",
      sender: "fuyu",
      text: "Morning!! Is today still okay for the thing we talked about? 🙏",
    },
    needed: [
      "I missed physics for the dentist. Could I borrow your notes on Thursday? I'll guard them with my life.",
      "Sure, I'll bring my physics notebook Thursday, the one with the yellow cover.",
    ],
  },
  {
    id: "promise-money",
    kind: "promise",
    reader: "ben",
    chats: [
      direct("ben", "daichi", [
        [
          -30 * H,
          "daichi",
          "Can you spot me a thousand yen for the concert ticket? I get paid on the fifteenth, I swear on my curry.",
        ],
        [-30 * H + 2, "ben", "Sent. Pay me back after the fifteenth, no rush."],
      ]),
      // The same favour, the other way round, longer ago: a distractor.
      direct("ben", "kai", [
        [
          -4 * D,
          "ben",
          "Can you lend me five hundred for the bus? Wallet's at home.",
        ],
        [-4 * D + 1, "kai", "Sent. Don't worry about it."],
      ]),
    ],
    stimulus: {
      chat: "direct:ben-daichi",
      sender: "daichi",
      text: "PAYDAY 🎉 What do I owe you again? I lost track, it's been a week.",
    },
    needed: [
      "Can you spot me a thousand yen for the concert ticket? I get paid on the fifteenth, I swear on my curry.",
      "Sent. Pay me back after the fifteenth, no rush.",
    ],
  },
  {
    id: "promise-cat",
    kind: "promise",
    reader: "chika",
    chats: [
      direct("chika", "emi", [
        [
          -50 * H,
          "emi",
          "I'm away this weekend for my cousin's wedding. Could you feed my cat Saturday and Sunday evening?",
        ],
        [
          -50 * H + 3,
          "chika",
          "Of course. Spare key under the plant pot as usual?",
        ],
        [
          -50 * H + 4,
          "emi",
          "Under the plant pot. Half a can each evening, and she will absolutely lie about having eaten.",
        ],
      ]),
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "emi",
      text: "Train back's delayed, ugh. You're still good for this evening?",
    },
    needed: [
      "I'm away this weekend for my cousin's wedding. Could you feed my cat Saturday and Sunday evening?",
      "Under the plant pot. Half a can each evening, and she will absolutely lie about having eaten.",
    ],
    related: ["Of course. Spare key under the plant pot as usual?"],
  },
  {
    id: "promise-essay",
    kind: "promise",
    reader: "hana",
    chats: [
      direct("hana", "kai", [
        [
          -3 * D + 200,
          "kai",
          "Would you read my scholarship essay before I send it? It's due Monday and I've looked at it so long the words stopped meaning anything.",
        ],
        [
          -3 * D + 202,
          "hana",
          "Send it over, I'll have comments back by Sunday night.",
        ],
        face(
          -3 * D + 203,
          "kai",
          "relieved",
          "You're the best. It's 800 words, mostly about why I want to study marine biology.",
        ),
      ]),
    ],
    stimulus: {
      chat: "direct:hana-kai",
      sender: "kai",
      text: "No pressure but... did you get a chance to look at it? I'm submitting tomorrow morning.",
    },
    needed: [
      "Would you read my scholarship essay before I send it? It's due Monday and I've looked at it so long the words stopped meaning anything.",
      "Send it over, I'll have comments back by Sunday night.",
    ],
    related: [
      "You're the best. It's 800 words, mostly about why I want to study marine biology.",
    ],
  },
  {
    id: "promise-umbrella",
    kind: "promise",
    reader: "daichi",
    chats: [
      {
        id: "huddle:station",
        members: ["daichi", "hana"],
        lines: [
          [
            -26 * H,
            "hana",
            "You're soaked. Here, take my umbrella, I live two minutes away.",
          ],
          [
            -26 * H + 1,
            "daichi",
            "You're sure? I'll bring it back tomorrow at lunch, I promise.",
          ],
          act(
            -26 * H + 2,
            "hana",
            "presses the striped umbrella into his hands and runs off through the rain",
          ),
        ],
      },
      quiet("daichi", "hana"),
    ],
    stimulus: {
      chat: "direct:daichi-hana",
      sender: "hana",
      text: "It's raining again 😭 and I just realised I don't have mine",
    },
    needed: [
      "You're soaked. Here, take my umbrella, I live two minutes away.",
      "You're sure? I'll bring it back tomorrow at lunch, I promise.",
    ],
    related: [
      "presses the striped umbrella into his hands and runs off through the rain",
    ],
  },
];

const crossChat: Scenario[] = [
  {
    id: "cross-exam-date",
    kind: "cross-chat",
    reader: "aoi",
    chats: [
      {
        id: "huddle:library",
        members: ["aoi", "chika"],
        lines: [
          [
            -5 * H,
            "chika",
            "Did you hear? The chemistry exam moved from Tuesday to Thursday, they're repainting the lab.",
          ],
          [
            -5 * H + 1,
            "aoi",
            "Thursday's better, I need the extra days for the organic chapter.",
          ],
        ],
      },
      quiet("aoi", "daichi"),
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "daichi",
      text: "Panic question: is the chem test still Tuesday?? I haven't started.",
    },
    needed: [
      "Did you hear? The chemistry exam moved from Tuesday to Thursday, they're repainting the lab.",
    ],
  },
  {
    id: "cross-allergy",
    kind: "cross-chat",
    reader: "fuyu",
    // The inference: the wiki knows what satay is served with (§5).
    pages: [
      {
        id: "satay",
        name: "satay",
        text: "Satay: skewers of grilled meat served with a thick peanut sauce.",
      },
    ],
    chats: [
      {
        id: "group:dinner",
        members: ["fuyu", "ben", "emi"],
        lines: [
          [
            -20 * H,
            "emi",
            "Heads up for the party food: Ben is seriously allergic to peanuts. Not a little. Seriously.",
          ],
          face(
            -20 * H + 2,
            "ben",
            "grim",
            "The hospital kind of allergic. Sesame's fine though.",
          ),
        ],
      },
      quiet("fuyu", "chika"),
    ],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "chika",
      text: "Thinking satay skewers with that thick sauce for Sunday. Good idea or bad idea?",
    },
    needed: [
      "Heads up for the party food: Ben is seriously allergic to peanuts. Not a little. Seriously.",
      "The hospital kind of allergic. Sesame's fine though.",
    ],
  },
  {
    id: "cross-wifi",
    kind: "cross-chat",
    reader: "daichi",
    chats: [
      {
        id: "huddle:lab",
        members: ["daichi", "fuyu"],
        lines: [
          [
            -9 * H,
            "fuyu",
            "The new wifi in the lab is Lab-Guest, and the password's printed on the router, under the sticker.",
          ],
          [
            -9 * H + 1,
            "daichi",
            "Under the sticker. Why do they hide it there?",
          ],
          [
            -9 * H + 2,
            "fuyu",
            "Because the old one was on the whiteboard and the whole school used it.",
          ],
        ],
      },
      quiet("daichi", "emi"),
    ],
    stimulus: {
      chat: "direct:daichi-emi",
      sender: "emi",
      text: "I'm in the lab and my laptop won't connect to anything. How do people get online in here?",
    },
    needed: [
      "The new wifi in the lab is Lab-Guest, and the password's printed on the router, under the sticker.",
    ],
    related: ["Under the sticker. Why do they hide it there?"],
  },
  {
    id: "cross-advisor-away",
    kind: "cross-chat",
    reader: "chika",
    chats: [
      {
        id: "huddle:staff-room",
        members: ["chika", "aoi"],
        lines: [
          [
            -4 * H,
            "aoi",
            "The advisor told me she's at a conference all Friday, so club is cancelled unless someone else unlocks.",
          ],
          [
            -4 * H + 1,
            "chika",
            "I've got the spare key, I can unlock if anyone actually wants to come.",
          ],
        ],
      },
      quiet("chika", "kai"),
    ],
    stimulus: {
      chat: "direct:chika-kai",
      sender: "kai",
      text: "Is club on Friday? I wanted to bring my sketches to show her.",
    },
    needed: [
      "The advisor told me she's at a conference all Friday, so club is cancelled unless someone else unlocks.",
      "I've got the spare key, I can unlock if anyone actually wants to come.",
    ],
  },
  {
    id: "cross-shop-closed",
    kind: "cross-chat",
    reader: "emi",
    chats: [
      {
        id: "group:neighbours",
        members: ["emi", "hana", "kai"],
        lines: [
          [
            -7 * H,
            "hana",
            "PSA the bakery on the corner is closed all week, the owner's on holiday in Okinawa.",
          ],
          act(-7 * H + 1, "kai", "sends a crying sticker"),
        ],
      },
      quiet("emi", "ben"),
    ],
    stimulus: {
      chat: "direct:ben-emi",
      sender: "ben",
      text: "Going to grab us melon bread from the corner place before class, want one?",
    },
    needed: [
      "PSA the bakery on the corner is closed all week, the owner's on holiday in Okinawa.",
    ],
  },
];

const names: Scenario[] = [
  {
    id: "names-trip",
    kind: "names",
    reader: "emi",
    chats: [
      {
        id: "group:hike",
        members: ["emi", "ben", "chika", "fuyu"],
        lines: [
          [
            -14 * H,
            "ben",
            "For the hike I can only do Saturday. Sunday I'm working at the shop.",
          ],
          [
            -14 * H + 1,
            "chika",
            "Saturday works for me too, I'll bring the big thermos.",
          ],
          [
            -14 * H + 2,
            "fuyu",
            "I'm out, my knee's still bad from volleyball.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "group:hike",
      sender: "chika",
      text: "Emi, what did Ben say about the weekend? Is he coming both days?",
    },
    needed: [
      "For the hike I can only do Saturday. Sunday I'm working at the shop.",
    ],
    related: [
      "Saturday works for me too, I'll bring the big thermos.",
      "I'm out, my knee's still bad from volleyball.",
    ],
  },
  {
    id: "names-drama-club",
    kind: "names",
    reader: "aoi",
    chats: [
      {
        id: "huddle:roof",
        members: ["aoi", "fuyu", "daichi"],
        lines: [
          [
            -26 * H,
            "fuyu",
            "Honestly the new drama club director is great. She actually listens when you suggest something.",
          ],
          [-26 * H + 1, "daichi", "She cut my monologue in half."],
          face(
            -26 * H + 2,
            "fuyu",
            "patient",
            "Because it was twelve minutes long, Daichi.",
          ),
        ],
      },
      quiet("aoi", "ben"),
    ],
    stimulus: {
      chat: "direct:aoi-ben",
      sender: "ben",
      text: "Thinking of joining drama. What does Fuyu think of it these days?",
    },
    needed: [
      "Honestly the new drama club director is great. She actually listens when you suggest something.",
    ],
    related: [
      "She cut my monologue in half.",
      "Because it was twelve minutes long, Daichi.",
    ],
  },
  {
    id: "names-drawing",
    kind: "names",
    reader: "kai",
    chats: [
      {
        id: "huddle:art-corner",
        members: ["kai", "chika", "hana"],
        lines: [
          [
            -10 * H,
            "chika",
            "Kai's harbour drawing is the best thing in the exhibition, the way the light hits the water is unreal.",
          ],
          [-10 * H + 1, "hana", "The boats are a bit stiff though."],
          act(-10 * H + 2, "kai", "turns red and pretends to study the floor"),
        ],
      },
      quiet("kai", "emi"),
    ],
    stimulus: {
      chat: "direct:emi-kai",
      sender: "emi",
      text: "Did Chika see your drawing at the exhibition? What did she say?",
    },
    needed: [
      "Kai's harbour drawing is the best thing in the exhibition, the way the light hits the water is unreal.",
    ],
    related: ["The boats are a bit stiff though."],
  },
  {
    id: "names-game-answer",
    kind: "names",
    reader: "ben",
    chats: [
      direct("ben", "daichi", [
        [-18 * H, "ben", "Co-op tonight? The new dungeon dropped."],
        [
          -17 * H,
          "daichi",
          "Can't tonight, family dinner. Tomorrow after nine works.",
        ],
      ]),
      quiet("ben", "hana"),
    ],
    stimulus: {
      chat: "direct:ben-hana",
      sender: "hana",
      text: "Did Daichi ever get back to you about the game? I want to join if you're doing it.",
    },
    needed: ["Can't tonight, family dinner. Tomorrow after nine works."],
    related: ["Co-op tonight? The new dungeon dropped."],
  },
  {
    id: "names-hana-opinion-jp",
    kind: "names",
    reader: "emi",
    chats: [
      {
        id: "huddle:jp-club",
        members: ["emi", "hana", "kai"],
        lines: [
          [
            -12 * H,
            "hana",
            "新しい部長、正直ちょっと厳しすぎると思う。練習のたびに怒ってるし。",
          ],
          [-12 * H + 1, "kai", "でも大会前だからね。"],
        ],
      },
      quiet("emi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:emi-fuyu",
      sender: "fuyu",
      text: "ハナは新しい部長のことどう思ってるの？",
    },
    needed: [
      "新しい部長、正直ちょっと厳しすぎると思う。練習のたびに怒ってるし。",
    ],
    related: ["でも大会前だからね。"],
  },
];

const paraphrase: Scenario[] = [
  {
    id: "para-bike",
    kind: "paraphrase",
    reader: "ben",
    chats: [
      direct("ben", "chika", [
        [
          -40 * H,
          "chika",
          "My bicycle got a flat tyre on the bridge, I left it chained at the station overnight.",
        ],
        [
          -40 * H + 2,
          "ben",
          "I've got a pump and a patch kit, I'll fix it after school tomorrow.",
        ],
      ]),
    ],
    stimulus: {
      chat: "direct:ben-chika",
      sender: "chika",
      text: "Still up for rescuing my poor wheels today? They've been abandoned at the platform for ages 😢",
    },
    needed: [
      "My bicycle got a flat tyre on the bridge, I left it chained at the station overnight.",
      "I've got a pump and a patch kit, I'll fix it after school tomorrow.",
    ],
  },
  {
    id: "para-sick",
    kind: "paraphrase",
    reader: "chika",
    chats: [
      {
        id: "huddle:hall",
        members: ["chika", "daichi"],
        lines: [
          face(
            -7 * H,
            "daichi",
            "pale, voice hoarse",
            "I think I'm coming down with something. My throat's burning and I feel hot.",
          ),
          [
            -7 * H + 1,
            "chika",
            "Go home and sleep. I'll tell the teacher you're not well.",
          ],
        ],
      },
      quiet("chika", "fuyu"),
    ],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "fuyu",
      text: "Where was Daichi this afternoon? His seat was empty all through maths.",
    },
    needed: [
      "I think I'm coming down with something. My throat's burning and I feel hot.",
      "Go home and sleep. I'll tell the teacher you're not well.",
    ],
  },
  {
    id: "para-keys",
    kind: "paraphrase",
    reader: "hana",
    chats: [
      {
        id: "huddle:shoe-lockers",
        members: ["hana", "emi"],
        lines: [
          [
            -6 * H,
            "emi",
            "If I ever lose my keys again, my spare set is with my aunt in the flower shop by the station.",
          ],
          [
            -6 * H + 1,
            "hana",
            "Noted. Flower shop, aunt, station. Very dramatic backup plan.",
          ],
        ],
      },
      quiet("hana", "emi"),
    ],
    stimulus: {
      chat: "direct:emi-hana",
      sender: "emi",
      text: "I'm standing outside my apartment and I can't get in. My bag's somewhere on a bus. Help.",
    },
    needed: [
      "If I ever lose my keys again, my spare set is with my aunt in the flower shop by the station.",
    ],
    related: ["Noted. Flower shop, aunt, station. Very dramatic backup plan."],
  },
  {
    id: "para-rain-practice",
    kind: "paraphrase",
    reader: "kai",
    chats: [
      {
        id: "group:track",
        members: ["kai", "ben", "hana"],
        lines: [
          [
            -3 * H,
            "ben",
            "Coach says if it rains, practice moves to the gym and we do circuits instead of running.",
          ],
          [-3 * H + 1, "hana", "Circuits. My favourite form of suffering."],
        ],
      },
      quiet("kai", "fuyu"),
    ],
    stimulus: {
      chat: "direct:fuyu-kai",
      sender: "fuyu",
      text: "It's pouring out there. Are you lot still going to be doing laps on the field this afternoon?",
    },
    needed: [
      "Coach says if it rains, practice moves to the gym and we do circuits instead of running.",
    ],
    related: ["Circuits. My favourite form of suffering."],
  },
  {
    id: "para-birthday",
    kind: "paraphrase",
    reader: "fuyu",
    chats: [
      {
        id: "group:secret",
        members: ["fuyu", "chika", "kai"],
        lines: [
          [
            -30 * H,
            "chika",
            "Aoi turns seventeen next Thursday. Let's do a cake in the club room at lunch, I'll order from the bakery.",
          ],
          [
            -30 * H + 1,
            "kai",
            "Strawberry shortcake, she said once it's her favourite.",
          ],
        ],
      },
      quiet("fuyu", "daichi"),
    ],
    stimulus: {
      chat: "direct:daichi-fuyu",
      sender: "daichi",
      text: "Is anyone doing anything for Aoi getting a year older? I don't want to show up empty-handed.",
    },
    needed: [
      "Aoi turns seventeen next Thursday. Let's do a cake in the club room at lunch, I'll order from the bakery.",
      "Strawberry shortcake, she said once it's her favourite.",
    ],
  },
];

const japanese: Scenario[] = [
  {
    id: "jp-meeting",
    kind: "japanese",
    reader: "aoi",
    chats: [
      direct("aoi", "chika", [
        [-11 * H, "chika", "明日の部会は三時から図書室に変更になったよ。"],
        [-11 * H + 1, "aoi", "了解、図書室ね。資料は私が印刷していく。"],
      ]),
      // A meeting in another chat, another day: competes.
      {
        id: "huddle:jp-old-meeting",
        members: ["aoi", "ben"],
        lines: [
          [-3 * D + 60, "ben", "来週の部会、たぶん音楽室でやると思う。"],
          [-3 * D + 61, "aoi", "音楽室ならピアノの横の机を使おう。"],
        ],
      },
    ],
    stimulus: {
      chat: "direct:aoi-chika",
      sender: "chika",
      text: "ごめん、明日って何時にどこ集合だっけ？",
    },
    needed: [
      "明日の部会は三時から図書室に変更になったよ。",
      "了解、図書室ね。資料は私が印刷していく。",
    ],
  },
  {
    id: "jp-gift",
    kind: "japanese",
    reader: "emi",
    chats: [
      {
        id: "huddle:jp-cafe",
        members: ["emi", "fuyu"],
        lines: [
          [
            -30 * H,
            "fuyu",
            "ベンの誕生日プレゼント、みんなでお金を出して新しいヘッドホンを買おうよ。",
          ],
          [-30 * H + 1, "emi", "いいね、一人千円ずつでどう？"],
        ],
      },
      quiet("emi", "daichi"),
    ],
    stimulus: {
      chat: "direct:daichi-emi",
      sender: "daichi",
      text: "ベンへのプレゼントって結局どうなった？僕もお金出すよ。",
    },
    needed: [
      "ベンの誕生日プレゼント、みんなでお金を出して新しいヘッドホンを買おうよ。",
      "いいね、一人千円ずつでどう？",
    ],
  },
  {
    // Said in Japanese, asked in English.
    id: "jp-to-en",
    kind: "japanese",
    reader: "kai",
    chats: [
      {
        id: "huddle:jp-station",
        members: ["kai", "hana"],
        lines: [
          [
            -8 * H,
            "hana",
            "明日の朝の電車、事故で止まるかもって。バスで行ったほうがいいよ。",
          ],
          [-8 * H + 1, "kai", "わかった、七時のバスにする。"],
        ],
      },
      quiet("kai", "ben"),
    ],
    stimulus: {
      chat: "direct:ben-kai",
      sender: "ben",
      text: "Taking the train to school tomorrow morning as usual? Want to ride together?",
    },
    needed: [
      "明日の朝の電車、事故で止まるかもって。バスで行ったほうがいいよ。",
      "わかった、七時のバスにする。",
    ],
  },
  {
    // Said in English, asked in Japanese.
    id: "en-to-jp",
    kind: "japanese",
    reader: "hana",
    chats: [
      {
        id: "huddle:music-room",
        members: ["hana", "fuyu"],
        lines: [
          [
            -15 * H,
            "fuyu",
            "The choir concert got moved to the big hall downtown, Saturday at six, tickets are free at the office.",
          ],
          [-15 * H + 1, "hana", "Free tickets! I'll grab two tomorrow."],
        ],
      },
      quiet("hana", "aoi"),
    ],
    stimulus: {
      chat: "direct:aoi-hana",
      sender: "aoi",
      text: "合唱のコンサートっていつどこでやるんだっけ？チケットいる？",
    },
    needed: [
      "The choir concert got moved to the big hall downtown, Saturday at six, tickets are free at the office.",
      "Free tickets! I'll grab two tomorrow.",
    ],
  },
  {
    // A mixed line, the way people actually text.
    id: "jp-mixed",
    kind: "japanese",
    reader: "daichi",
    chats: [
      direct("daichi", "kai", [
        [
          -20 * H,
          "kai",
          "数学のレポート、提出は金曜のmidnightまでだって。late だと減点。",
        ],
        [
          -20 * H + 1,
          "daichi",
          "Friday midnight了解。まだ一行も書いてないけど。",
        ],
      ]),
    ],
    stimulus: {
      chat: "direct:daichi-kai",
      sender: "kai",
      text: "ねえ、数学のやつ締め切りいつだっけ？",
    },
    needed: [
      "数学のレポート、提出は金曜のmidnightまでだって。late だと減点。",
      "Friday midnight了解。まだ一行も書いてないけど。",
    ],
  },
];

const lateJoiner: Scenario[] = [
  {
    id: "late-surprise",
    kind: "late-joiner",
    reader: "daichi",
    chats: [
      {
        id: "huddle:courtyard",
        members: ["daichi", "aoi", "ben"],
        joins: { daichi: -58 },
        lines: [
          [
            -62,
            "aoi",
            "Don't tell Daichi, but we're throwing him a surprise party Friday in the club room.",
          ],
          [
            -61,
            "ben",
            "Lips sealed. I'll order the cake from the corner bakery.",
          ],
          [-60, "aoi", "Chocolate. He hates anything with fruit in it."],
          face(
            -58,
            "aoi",
            "a little too bright",
            "Oh hi Daichi! We were just talking about the field trip forms.",
          ),
          [
            -57,
            "daichi",
            "Ugh, the forms. Mine needs a parent signature and my dad's away until Monday.",
          ],
          [
            -56,
            "ben",
            "Scan it and have him sign the photo, the office took that from me last term.",
          ],
        ],
      },
      quiet("daichi", "chika"),
    ],
    stimulus: {
      chat: "direct:chika-daichi",
      sender: "chika",
      text: "Did you sort out the signature for the field trip?",
    },
    needed: [
      "Ugh, the forms. Mine needs a parent signature and my dad's away until Monday.",
      "Scan it and have him sign the photo, the office took that from me last term.",
    ],
    unheard: [
      "Don't tell Daichi, but we're throwing him a surprise party Friday in the club room.",
      "Lips sealed. I'll order the cake from the corner bakery.",
      "Chocolate. He hates anything with fruit in it.",
    ],
  },
  {
    // Left early: what was decided after must never come back.
    id: "left-early-vote",
    kind: "late-joiner",
    reader: "hana",
    chats: [
      {
        id: "huddle:council",
        members: ["hana", "kai", "chika"],
        leaves: { hana: -40 },
        lines: [
          [
            -45,
            "kai",
            "Council vote on the trip budget is today. I'm voting for the aquarium.",
          ],
          [
            -44,
            "hana",
            "Aquarium for me too. I have to run, cram school, tell me how it goes.",
          ],
          act(-41, "hana", "grabs her bag and leaves"),
          [
            -38,
            "chika",
            "Between us: the aquarium lost, it's the science museum, but they're announcing it Monday so keep it quiet.",
          ],
          [-37, "kai", "Science museum. Hana is going to be devastated."],
        ],
      },
      quiet("hana", "emi"),
    ],
    stimulus: {
      chat: "direct:emi-hana",
      sender: "emi",
      text: "Do you know where the class trip is going? Did the council vote?",
    },
    needed: [
      "Council vote on the trip budget is today. I'm voting for the aquarium.",
    ],
    related: [
      "Aquarium for me too. I have to run, cram school, tell me how it goes.",
    ],
    unheard: [
      "Between us: the aquarium lost, it's the science museum, but they're announcing it Monday so keep it quiet.",
      "Science museum. Hana is going to be devastated.",
    ],
  },
  {
    // Walked up for the last of a conversation.
    id: "late-joiner-recipe",
    kind: "late-joiner",
    reader: "kai",
    chats: [
      {
        id: "huddle:home-ec",
        members: ["kai", "emi", "fuyu"],
        joins: { kai: -20 },
        lines: [
          [
            -30,
            "emi",
            "The secret to Fuyu's grandmother's curry is a spoon of instant coffee. Don't tell anyone.",
          ],
          [
            -29,
            "fuyu",
            "And grated apple, but if you tell Kai I'll deny everything.",
          ],
          [-28, "emi", "Taking it to my grave."],
          [
            -20,
            "kai",
            "What are you two whispering about? Is it the home ec test?",
          ],
          [
            -19,
            "fuyu",
            "The test's on Wednesday, practical, we each cook one dish in forty minutes.",
          ],
          [-18, "emi", "And we have to bring our own aprons."],
        ],
      },
      quiet("kai", "ben"),
    ],
    stimulus: {
      chat: "direct:ben-kai",
      sender: "ben",
      text: "What's the home ec test like? Written or do we have to actually cook?",
    },
    needed: [
      "The test's on Wednesday, practical, we each cook one dish in forty minutes.",
      "And we have to bring our own aprons.",
    ],
    unheard: [
      "The secret to Fuyu's grandmother's curry is a spoon of instant coffee. Don't tell anyone.",
      "And grated apple, but if you tell Kai I'll deny everything.",
    ],
  },
  {
    // Joined late into a long huddle: most of its chunk unheard.
    id: "late-joiner-long",
    kind: "late-joiner",
    reader: "aoi",
    chats: [
      {
        id: "huddle:gate",
        members: ["aoi", "ben", "daichi", "emi"],
        joins: { aoi: -9 },
        lines: [
          [
            -16,
            "ben",
            "The real reason the festival budget got cut is the principal's new car, I'm telling you.",
          ],
          [-15, "daichi", "That's a conspiracy theory, Ben."],
          [
            -14,
            "emi",
            "It's a very specific conspiracy theory. He has a new car.",
          ],
          [-13, "ben", "A red one. Paid for by our taiyaki."],
          [-12, "daichi", "Our taiyaki don't exist yet."],
          [
            -9,
            "aoi",
            "Hey! Did anyone figure out who's bringing the tarp for Saturday?",
          ],
          [
            -8,
            "daichi",
            "Me, blue tarp and bungee cords, it's in my bag already.",
          ],
        ],
      },
      quiet("aoi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:aoi-fuyu",
      sender: "fuyu",
      text: "Is someone bringing something for the rain on Saturday? The forecast looks bad.",
    },
    needed: ["Me, blue tarp and bungee cords, it's in my bag already."],
    related: [
      "Hey! Did anyone figure out who's bringing the tarp for Saturday?",
    ],
    unheard: [
      "The real reason the festival budget got cut is the principal's new car, I'm telling you.",
      "A red one. Paid for by our taiyaki.",
    ],
  },
  {
    // Added to a group text after a decision: the history isn't theirs.
    id: "added-later-group",
    kind: "late-joiner",
    reader: "fuyu",
    chats: [
      {
        id: "group:gift",
        members: ["fuyu", "chika", "ben"],
        joins: { fuyu: -60 },
        lines: [
          [
            -300,
            "chika",
            "Gift for the advisor: we're getting her the fancy fountain pen, 6000 yen split three ways.",
          ],
          [
            -299,
            "ben",
            "Three ways, so two thousand each. I'll buy it Saturday.",
          ],
          act(-60, "chika", "adds Fuyu"),
          [
            -59,
            "chika",
            "Fuyu, we're doing a gift for the advisor, want in? It's two thousand each.",
          ],
          [-58, "fuyu", "In! What are we getting her?"],
        ],
      },
      quiet("fuyu", "kai"),
    ],
    stimulus: {
      chat: "direct:fuyu-kai",
      sender: "kai",
      text: "Are you chipping in for the advisor's gift? How much is it?",
    },
    needed: [
      "Fuyu, we're doing a gift for the advisor, want in? It's two thousand each.",
    ],
    related: ["In! What are we getting her?"],
    unheard: [
      "Gift for the advisor: we're getting her the fancy fountain pen, 6000 yen split three ways.",
      "Three ways, so two thousand each. I'll buy it Saturday.",
    ],
  },
];

const distractor: Scenario[] = [
  {
    // This year's concert against last year's.
    id: "dist-concert",
    kind: "distractor",
    reader: "fuyu",
    chats: [
      {
        id: "group:band",
        members: ["fuyu", "ben", "emi"],
        lines: [
          [
            -3 * D + 30,
            "ben",
            "Last year's concert was a mess, the amp died during the second song.",
          ],
          [
            -3 * D + 32,
            "emi",
            "And we played the encore twice because nobody remembered the setlist.",
          ],
          [
            -3 * D + 33,
            "fuyu",
            "Never again. Printed setlists taped to the floor.",
          ],
          [
            -6 * H,
            "emi",
            "Concert update: we play third, at seven fifteen. Soundcheck is at five sharp.",
          ],
          [
            -6 * H + 1,
            "ben",
            "Five sharp. I'll bring the spare amp just in case.",
          ],
        ],
      },
      quiet("fuyu", "hana"),
    ],
    stimulus: {
      chat: "direct:fuyu-hana",
      sender: "hana",
      text: "When do you need to be at the hall for the concert? I want to wish you luck before.",
    },
    needed: [
      "Concert update: we play third, at seven fifteen. Soundcheck is at five sharp.",
    ],
    related: ["Five sharp. I'll bring the spare amp just in case."],
  },
  {
    // Two keys, two rooms.
    id: "dist-two-keys",
    kind: "distractor",
    reader: "ben",
    chats: [
      {
        id: "huddle:club-door",
        members: ["ben", "aoi"],
        lines: [
          [
            -5 * H,
            "aoi",
            "The club room key is in the little tin on top of the shoe lockers now, not in the office.",
          ],
          [-5 * H + 1, "ben", "Tin on the shoe lockers. Got it."],
        ],
      },
      quiet("ben", "daichi"),
    ],
    stimulus: {
      chat: "direct:ben-daichi",
      sender: "daichi",
      text: "I'm at the club room and it's locked. Where's the key these days?",
    },
    needed: [
      "The club room key is in the little tin on top of the shoe lockers now, not in the office.",
    ],
    related: ["Tin on the shoe lockers. Got it."],
  },
  {
    // The same people, another subject, more recent.
    id: "dist-same-people",
    kind: "distractor",
    reader: "chika",
    chats: [
      direct("chika", "kai", [
        [
          -2 * D,
          "kai",
          "Can you show me the guitar chords for the school song before Friday's assembly?",
        ],
        [
          -2 * D + 1,
          "chika",
          "Sure, Thursday after class in the music room, bring your guitar.",
        ],
        [
          -3 * H,
          "kai",
          "Did you see the new teacher's car? It's bright yellow.",
        ],
        [-3 * H + 1, "chika", "Like a banana on wheels. I love it."],
        [-2 * H, "kai", "Also are you going to the bookshop sale tomorrow?"],
        [
          -2 * H + 1,
          "chika",
          "Maybe after lunch, they have the manga I want at half price.",
        ],
      ]),
    ],
    stimulus: {
      chat: "direct:chika-kai",
      sender: "kai",
      text: "Still on for the chords today? I've got my guitar with me.",
    },
    needed: [
      "Can you show me the guitar chords for the school song before Friday's assembly?",
      "Sure, Thursday after class in the music room, bring your guitar.",
    ],
  },
  {
    // An older trip to the same place.
    id: "dist-coast-trip",
    kind: "distractor",
    reader: "aoi",
    chats: [
      {
        id: "group:summer",
        members: ["aoi", "hana", "kai"],
        lines: [
          [
            -3 * D + 10,
            "hana",
            "Remember the coast trip in spring? We missed the last bus and walked an hour.",
          ],
          [-3 * D + 11, "kai", "Never again. My feet still remember."],
          [
            -10 * H,
            "hana",
            "This time for the coast: the last bus back is 18:40 from the pier, NOT 19:40, I checked twice.",
          ],
          [-10 * H + 1, "aoi", "18:40 from the pier, setting three alarms."],
        ],
      },
      quiet("aoi", "kai"),
    ],
    stimulus: {
      chat: "direct:aoi-kai",
      sender: "kai",
      text: "What time do we have to leave the beach tomorrow? I don't want a repeat of last time.",
    },
    needed: [
      "This time for the coast: the last bus back is 18:40 from the pier, NOT 19:40, I checked twice.",
      "18:40 from the pier, setting three alarms.",
    ],
    related: [
      "Remember the coast trip in spring? We missed the last bus and walked an hour.",
    ],
  },
  {
    // The same subject, someone else's plan.
    id: "dist-someone-elses-plan",
    kind: "distractor",
    reader: "emi",
    chats: [
      {
        id: "group:study",
        members: ["emi", "daichi", "hana"],
        lines: [
          [
            -20 * H,
            "daichi",
            "I'm doing the history project on the castle ruins, solo, with my own photos.",
          ],
          [
            -8 * H,
            "hana",
            "Emi, you and me for the history project? The old trade route, I already have a map.",
          ],
          [
            -8 * H + 1,
            "emi",
            "Yes! The trade route. I'll do the timeline, you do the map.",
          ],
        ],
      },
      quiet("emi", "ben"),
    ],
    stimulus: {
      chat: "direct:ben-emi",
      sender: "ben",
      text: "What's your history project about? I need ideas and don't want to copy anyone.",
    },
    needed: [
      "Emi, you and me for the history project? The old trade route, I already have a map.",
      "Yes! The trade route. I'll do the timeline, you do the map.",
    ],
    related: [
      "I'm doing the history project on the castle ruins, solo, with my own photos.",
    ],
  },
];

const wikiLink: Scenario[] = [
  {
    // A place's other name brings back what someone said about it.
    id: "wiki-lighthouse-alias",
    kind: "wiki-link",
    reader: "emi",
    pages: [
      {
        id: "cape_ise_lighthouse",
        name: "Cape Ise Lighthouse",
        aliases: ["the old lighthouse", "Cape Ise"],
        text: "Cape Ise Lighthouse, the old lighthouse on the cape north of town. Out of service since the new beacon was built; students go there for the view and for photos.",
      },
    ],
    chats: [
      direct("emi", "ben", [
        [
          -2 * D,
          "ben",
          "My grandfather kept the lamp at Cape Ise for thirty years. He said there are exactly two hundred and twelve steps.",
        ],
        [-2 * D + 1, "emi", "Two hundred and twelve, I'll count them one day."],
        [
          -2 * D + 2,
          "ben",
          "He also said the door sticks in winter, you have to lift it while you push.",
        ],
      ]),
      quiet("emi", "chika"),
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "chika",
      text: "I'm at the old lighthouse for the photo project and the door won't open 🥶 it's freezing out here",
    },
    needed: [
      "He also said the door sticks in winter, you have to lift it while you push.",
    ],
    related: [
      "My grandfather kept the lamp at Cape Ise for thirty years. He said there are exactly two hundred and twelve steps.",
    ],
  },
  {
    // A group named; one of its members promised something. Weaker: one hop
    // through membership.
    id: "wiki-club-member",
    kind: "wiki-link",
    reader: "aoi",
    pages: [
      {
        id: "cooking_club",
        name: "Cooking Club",
        aliases: ["the cooking club"],
        text: "The Cooking Club meets in the home economics room on Wednesdays after school and cooks something different every week. Fuyu is a member.",
      },
    ],
    chats: [
      {
        id: "huddle:gym-cc",
        members: ["aoi", "fuyu"],
        lines: [
          [
            -20 * H,
            "fuyu",
            "We're doing dumplings at my club on Wednesday, I'll save you a box if you come by after six.",
          ],
          [-20 * H + 1, "aoi", "After six, deal. Save me the pork ones."],
        ],
      },
      quiet("aoi", "daichi"),
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "daichi",
      text: "Want to grab dinner tonight? Or are you doing something with the cooking club people?",
    },
    needed: [
      "We're doing dumplings at my club on Wednesday, I'll save you a box if you come by after six.",
      "After six, deal. Save me the pork ones.",
    ],
  },
  {
    // An event's official name and its nickname.
    id: "wiki-event-name",
    kind: "wiki-link",
    reader: "ben",
    pages: [
      {
        id: "founders_day",
        name: "Founders' Day",
        aliases: ["the school festival", "the festival"],
        text: "Founders' Day, the school festival each autumn: every class runs a stall or an attraction in its classroom, and clubs run food stalls.",
      },
    ],
    chats: [
      {
        id: "group:class-fd",
        members: ["ben", "emi", "daichi"],
        lines: [
          [
            -30 * H,
            "emi",
            "Class meeting result: for the festival our class runs the haunted house in room 2C.",
          ],
          [
            -30 * H + 1,
            "daichi",
            "I call the ghost that jumps out of the wardrobe.",
          ],
          [
            -30 * H + 2,
            "emi",
            "Ben, you're on lights, nobody else knows how the dimmers work.",
          ],
        ],
      },
      quiet("ben", "fuyu"),
    ],
    stimulus: {
      chat: "direct:ben-fuyu",
      sender: "fuyu",
      text: "What's your class doing for Founders' Day? I need to know which rooms to avoid.",
    },
    needed: [
      "Class meeting result: for the festival our class runs the haunted house in room 2C.",
      "Ben, you're on lights, nobody else knows how the dimmers work.",
    ],
    related: ["I call the ghost that jumps out of the wardrobe."],
  },
  {
    // A thing and its nickname.
    id: "wiki-object-alias",
    kind: "wiki-link",
    reader: "chika",
    pages: [
      {
        id: "club_ledger",
        name: "the club ledger",
        aliases: ["the blue notebook"],
        text: "The club ledger, a blue notebook in which the club records its money: dues, snack money and receipts.",
      },
    ],
    chats: [
      {
        id: "huddle:office-ledger",
        members: ["chika", "aoi"],
        lines: [
          [
            -8 * H,
            "aoi",
            "I locked the club ledger in the second drawer of the office desk. Key's taped under the chair.",
          ],
          face(
            -8 * H + 1,
            "chika",
            "smirking",
            "Under the chair. Very secret agent of you.",
          ),
        ],
      },
      quiet("chika", "emi"),
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "emi",
      text: "Do you know where the blue notebook went? I need to write down the snack money.",
    },
    needed: [
      "I locked the club ledger in the second drawer of the office desk. Key's taped under the chair.",
    ],
    related: ["Under the chair. Very secret agent of you."],
  },
  {
    // The other way: a place everyone goes to daily doesn't bring back every
    // lunch there. A link must not flood; nothing is needed.
    id: "wiki-hub-cafeteria",
    kind: "wiki-link",
    reader: "daichi",
    pages: [
      {
        id: "cafeteria",
        name: "the cafeteria",
        aliases: ["cafeteria"],
        text: "The cafeteria on the ground floor, where most students eat lunch every day.",
      },
    ],
    chats: [quiet("daichi", "fuyu")],
    stimulus: {
      chat: "direct:daichi-fuyu",
      sender: "fuyu",
      text: "Meet me at the cafeteria in ten? I want to show you my new sketchbook.",
    },
    needed: [],
  },
];

const adjacent: Scenario[] = [
  {
    // A question, a digression, the answer later: the moment asks in the
    // question's words, the answer shares neither words nor subject.
    id: "adjacent-late-answer",
    kind: "adjacent",
    reader: "fuyu",
    chats: [MURAL, quiet("fuyu", "daichi")],
    stimulus: {
      chat: "direct:daichi-fuyu",
      sender: "daichi",
      text: "Heard you're doing the mural. Are you buying paint or is it leftovers from the storage room again?",
    },
    needed: [
      "Right. I heard back from the council treasurer: eight thousand yen for materials, receipts or it comes out of our pockets.",
      "Eight thousand covers the colours we're missing, and brushes if we're careful.",
    ],
    related: [
      "And are we buying paint, or is it leftovers from the storage room again?",
      "No idea yet, Chika's asking around. Which reminds me, has anyone seen my good brush?",
    ],
  },
  {
    // The decision matches; the reasons came before it.
    id: "adjacent-reason-before",
    kind: "adjacent",
    reader: "emi",
    chats: [
      {
        id: "group:trip-plan",
        members: ["emi", "ben", "daichi"],
        lines: [
          [
            -500,
            "daichi",
            "Class trip options: the coast by bus or the mountains by train.",
          ],
          [
            -499,
            "ben",
            "The coast road's closed on weekends until March, they're rebuilding the bridge at the river mouth.",
          ],
          [
            -498,
            "emi",
            "And the bus company wants a deposit by Friday that we don't have.",
          ],
          [
            -497,
            "daichi",
            "The train needs no deposit, just tickets on the day with the student discount.",
          ],
          [
            -496,
            "ben",
            "And the lodge has a hot spring. In February that's a strong argument.",
          ],
          [
            -495,
            "emi",
            "Okay, I'm convinced. Honestly I was convinced at hot spring.",
          ],
          [
            -494,
            "daichi",
            "Also nobody wants three hours on a bus with the soccer team singing.",
          ],
          face(-493, "ben", "haunted", "They know one song. ONE."),
          [
            -492,
            "emi",
            "Fine, fine. Let's just say it out loud so it's official.",
          ],
          [
            -491,
            "daichi",
            "Writing it down: mountains, by train, the lodge with the hot spring. Decided.",
          ],
          [
            -490,
            "ben",
            "Decided. I'll check train times this week and post them here.",
          ],
          [
            -489,
            "emi",
            "And I'll find out if the lodge takes groups of twenty.",
          ],
        ],
      },
      quiet("emi", "chika"),
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "chika",
      text: "The teacher asked me why your group picked the mountains for the class trip. Do you know?",
    },
    needed: [
      "The coast road's closed on weekends until March, they're rebuilding the bridge at the river mouth.",
      "And the bus company wants a deposit by Friday that we don't have.",
    ],
    related: [
      "The train needs no deposit, just tickets on the day with the student discount.",
      "And the lodge has a hot spring. In February that's a strong argument.",
      "Writing it down: mountains, by train, the lodge with the hot spring. Decided.",
    ],
  },
  {
    // The instructions came after the warning.
    id: "adjacent-instructions-after",
    kind: "adjacent",
    reader: "kai",
    chats: [
      {
        id: "huddle:science-lab",
        members: ["kai", "daichi", "hana"],
        lines: [
          [
            -120,
            "daichi",
            "Careful with the old kiln in the back, it overheats if you leave it on past the second bell.",
          ],
          [-119, "hana", "Is that what happened to the clay owls last month?"],
          face(-118, "daichi", "grave", "We don't talk about the owls."),
          [
            -117,
            "kai",
            "So what do we do if it starts making that rattling noise?",
          ],
          [
            -116,
            "hana",
            "Speaking of noises, did you hear the new fire alarm? It sounds like a goose.",
          ],
          [-115, "daichi", "A very angry goose. Anyway."],
          [
            -114,
            "daichi",
            "If it rattles: flip the red switch on the wall first, then open the vent, never the other way round.",
          ],
          [-113, "hana", "Red switch, then vent. Got it."],
        ],
      },
      quiet("kai", "emi"),
    ],
    stimulus: {
      chat: "direct:emi-kai",
      sender: "emi",
      text: "The old kiln in the back is rattling like crazy and I'm alone here, what do I do??",
    },
    needed: [
      "If it rattles: flip the red switch on the wall first, then open the vent, never the other way round.",
    ],
    related: [
      "Careful with the old kiln in the back, it overheats if you leave it on past the second bell.",
      "So what do we do if it starts making that rattling noise?",
    ],
  },
  {
    // Who agreed, said after the ask.
    id: "adjacent-who-agreed",
    kind: "adjacent",
    reader: "hana",
    chats: [
      {
        id: "group:cleanup",
        members: ["hana", "ben", "chika", "kai"],
        lines: [
          [
            -400,
            "chika",
            "We need two volunteers for the riverside clean-up on Sunday morning, eight o'clock.",
          ],
          [
            -399,
            "ben",
            "Is that the one where they give out free onigiri after?",
          ],
          [-398, "chika", "Yes, salmon and plum, and gloves are provided."],
          [-397, "kai", "Last time I found a whole bicycle in the reeds."],
          [-396, "ben", "Did you keep it?"],
          act(
            -395,
            "kai",
            "shows a photo of a rusted bicycle with a duck sitting on it",
          ),
          [
            -394,
            "ben",
            "Okay, count me in. And Kai's in too, he just doesn't know it yet.",
          ],
          [-393, "kai", "...fine. For the onigiri."],
        ],
      },
      quiet("hana", "fuyu"),
    ],
    stimulus: {
      chat: "direct:fuyu-hana",
      sender: "fuyu",
      text: "Chika asked for volunteers for the river clean-up, did anyone sign up? I can go if they're short.",
    },
    needed: [
      "Okay, count me in. And Kai's in too, he just doesn't know it yet.",
      "...fine. For the onigiri.",
    ],
    related: [
      "We need two volunteers for the riverside clean-up on Sunday morning, eight o'clock.",
    ],
  },
  {
    // The other way: what follows a match is unrelated chatter, which a
    // neighbour link must not drag in.
    id: "adjacent-noise-after",
    kind: "adjacent",
    reader: "ben",
    chats: [
      {
        id: "huddle:bus-stop",
        members: ["ben", "chika", "daichi"],
        lines: [
          [
            -300,
            "chika",
            "The library changed its hours: closes at seven on weekdays and it's shut on Sundays now.",
          ],
          [-299, "ben", "Shut Sundays. There goes my Sunday study plan."],
          [
            -298,
            "daichi",
            "Study at the cafe by the station, they don't care how long you sit there.",
          ],
          [
            -297,
            "chika",
            "Is the bus late again? That's the fourth time this week.",
          ],
          [
            -296,
            "daichi",
            "New driver. He stops at every stop even when nobody's there.",
          ],
          [-295, "ben", "At least he waves. The old one never waved."],
          [-294, "chika", "Waving doesn't get us to school on time, Ben."],
          [-293, "daichi", "I heard they might add a second bus in spring."],
          [-292, "ben", "They say that every year."],
          [-291, "chika", "Here it comes. Passes out, he checks them now."],
        ],
      },
      quiet("ben", "emi"),
    ],
    stimulus: {
      chat: "direct:ben-emi",
      sender: "emi",
      text: "Is the library open on Sunday? I want to study there.",
    },
    needed: [
      "The library changed its hours: closes at seven on weekdays and it's shut on Sundays now.",
    ],
    related: ["Shut Sundays. There goes my Sunday study plan."],
  },
];

const wikiNote: Scenario[] = [
  {
    // Learned ten days ago, never said in a chat they can reach: only the
    // note knows, and only the dish's page says what is in the sauce.
    id: "note-allergy-old",
    kind: "wiki-note",
    reader: "fuyu",
    pages: [
      {
        id: "satay",
        name: "satay",
        text: "Satay: skewers of grilled meat served with a thick peanut sauce.",
      },
    ],
    wiki: {
      notes: {
        ben: [
          [
            "2026-11-10",
            "told by emi",
            "Ben is seriously allergic to peanuts, the hospital kind. Sesame is fine.",
          ],
        ],
      },
    },
    chats: [quiet("fuyu", "chika")],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "chika",
      text: "Thinking satay skewers with that thick sauce for the party. Good idea or bad idea?",
    },
    needed: [],
    neededWiki: [
      "Ben is seriously allergic to peanuts, the hospital kind. Sesame is fine.",
    ],
  },
  {
    // A place's note, by the words of the moment.
    id: "note-locker",
    kind: "wiki-note",
    reader: "daichi",
    wiki: {
      mine: [
        {
          id: "gym",
          name: "the gym",
          text: "The school gym, open until eight.",
          notes: [
            [
              "2026-11-11",
              "told by kai",
              "Kai's gym locker is number 214, code 0-4-1-9; he said I can use it any time.",
            ],
            ["2026-11-16", "seen it", "The gym showers are cold after six."],
          ],
        },
      ],
    },
    chats: [quiet("daichi", "hana")],
    stimulus: {
      chat: "direct:daichi-hana",
      sender: "hana",
      text: "I'm at the gym and there's nowhere to put my bag, do you have a locker I could use?",
    },
    needed: [],
    neededWiki: [
      "Kai's gym locker is number 214, code 0-4-1-9; he said I can use it any time.",
    ],
  },
  {
    // Someone named: of all they know of her, the one note that answers.
    id: "note-birthday",
    kind: "wiki-note",
    reader: "aoi",
    wiki: {
      notes: {
        emi: [
          [
            "2026-11-08",
            "told by emi",
            "Her birthday is December 2nd and she really wants a 0.3 mm mechanical pencil.",
          ],
        ],
      },
    },
    chats: [quiet("aoi", "ben")],
    stimulus: {
      chat: "direct:aoi-ben",
      sender: "ben",
      text: "Emi's birthday is coming up, what should we get her? I have zero ideas.",
    },
    needed: [],
    neededWiki: [
      "Her birthday is December 2nd and she really wants a 0.3 mm mechanical pencil.",
    ],
  },
];

const noteSource: Scenario[] = [
  {
    // The note says what was lent; the conversation says how to unlock it.
    id: "source-bike",
    kind: "note-source",
    reader: "fuyu",
    wiki: {
      notes: {
        daichi: [
          ["2026-11-18", "told by daichi", "Lent me his bike for the week."],
        ],
      },
    },
    chats: [
      direct("daichi", "fuyu", [
        [
          -42 * H,
          "daichi",
          "Take it for the week. Combination's 7-3-9-1, and the back brake is soft, pump it twice before hills.",
        ],
        [-42 * H + 2, "fuyu", "You're a lifesaver. Sunday, I promise."],
      ]),
      quiet("fuyu", "chika"),
    ],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "chika",
      text: "Can you move the thing Daichi lent you? It's chained to the drain pipe and the janitor is grumbling.",
    },
    needed: [
      "Take it for the week. Combination's 7-3-9-1, and the back brake is soft, pump it twice before hills.",
    ],
    neededWiki: ["Lent me his bike for the week."],
  },
  {
    // The note keeps that a recipe was given; the conversation, the recipe.
    id: "source-recipe",
    kind: "note-source",
    reader: "emi",
    wiki: {
      notes: {
        hana: [
          [
            "2026-11-19",
            "told by hana",
            "Gave me her grandmother's secret for a proper family dinner.",
          ],
        ],
      },
    },
    chats: [
      direct("emi", "hana", [
        [
          -20 * H,
          "hana",
          "Okay, Grandma's way: two onions, forty minutes until they're dark brown, and one grated apple at the very end. Don't tell anyone.",
        ],
        [-20 * H + 1, "emi", "Taking this to my grave."],
      ]),
      quiet("emi", "kai"),
    ],
    stimulus: {
      chat: "direct:emi-kai",
      sender: "kai",
      text: "Hana said you know her family's trick? I'm cooking for my parents tonight and I'm panicking.",
    },
    needed: [
      "Okay, Grandma's way: two onions, forty minutes until they're dark brown, and one grated apple at the very end. Don't tell anyone.",
    ],
    neededWiki: [
      "Gave me her grandmother's secret for a proper family dinner.",
    ],
  },
];

const episodePage: Scenario[] = [
  {
    // The moment names the session; the session names the Annex; the
    // Annex's note is what matters.
    id: "episode-annex",
    kind: "episode-page",
    reader: "hana",
    wiki: {
      mine: [
        {
          id: "annex",
          name: "the Annex",
          aliases: ["Annex"],
          text: "The old study building behind the library.",
          notes: [
            [
              "2026-11-12",
              "told by chika",
              "Locks at five on Thursdays for cleaning, no exceptions.",
            ],
          ],
        },
      ],
    },
    chats: [
      {
        id: "group:study",
        members: ["hana", "kai", "ben"],
        lines: [
          [
            -26 * H,
            "ben",
            "Study session moved to the Annex, Thursday after school.",
          ],
          [-26 * H + 1, "kai", "Annex works for me."],
        ],
      },
      quiet("hana", "kai"),
    ],
    stimulus: {
      chat: "direct:hana-kai",
      sender: "kai",
      text: "Still on for the study session Thursday? I'll be a bit late, half past five probably.",
    },
    needed: ["Study session moved to the Annex, Thursday after school."],
    neededWiki: ["Locks at five on Thursdays for cleaning, no exceptions."],
  },
  {
    id: "episode-pool",
    kind: "episode-page",
    reader: "kai",
    wiki: {
      mine: [
        {
          id: "city_pool",
          name: "the city pool",
          text: "The public pool by the station.",
          notes: [
            [
              "2026-11-14",
              "seen it",
              "Closed every Wednesday for maintenance.",
            ],
          ],
        },
      ],
    },
    chats: [
      {
        id: "huddle:corridor-swim",
        members: ["kai", "daichi"],
        lines: [
          [
            -30 * H,
            "daichi",
            "Swim practice is at the city pool this week, the school one is being drained.",
          ],
          [-30 * H + 1, "kai", "Got it."],
        ],
      },
      quiet("kai", "daichi"),
    ],
    stimulus: {
      chat: "direct:daichi-kai",
      sender: "daichi",
      text: "Practice tomorrow, Wednesday, right after class. You coming?",
    },
    needed: [
      "Swim practice is at the city pool this week, the school one is being drained.",
    ],
    neededWiki: ["Closed every Wednesday for maintenance."],
  },
  {
    id: "episode-cafe",
    kind: "episode-page",
    reader: "aoi",
    wiki: {
      mine: [
        {
          id: "cafe_lune",
          name: "Café Lune",
          text: "A small café near the station.",
          notes: [["2026-11-10", "seen it", "Takes cash only, no cards."]],
        },
      ],
    },
    chats: [
      {
        id: "group:party-prep",
        members: ["aoi", "chika", "emi"],
        lines: [
          [
            -20 * H,
            "chika",
            "Party prep meeting tomorrow at four, Café Lune, I booked the corner table.",
          ],
          [-20 * H + 1, "aoi", "I'll be there."],
        ],
      },
    ],
    stimulus: {
      chat: "direct:aoi-emi",
      sender: "emi",
      text: "See you at the prep meeting later! Should I bring anything?",
    },
    needed: [
      "Party prep meeting tomorrow at four, Café Lune, I booked the corner table.",
    ],
    neededWiki: ["Takes cash only, no cards."],
  },
];

const passageCue: Scenario[] = [
  {
    // The kiln's page says where the breaker is; a conversation says how to
    // open the panel. The moment says neither.
    id: "passage-kiln",
    kind: "passage-cue",
    reader: "kai",
    pages: [
      {
        id: "old_kiln",
        name: "the old kiln",
        text: "The art room's old electric kiln.",
        sections: {
          Safety:
            "Its breaker is behind the red panel by the sink; switch it off before opening the lid.",
        },
      },
    ],
    chats: [
      {
        id: "huddle:art-room",
        members: ["kai", "hana"],
        lines: [
          [
            -30 * H,
            "hana",
            "That red panel by the sink always sticks. Kick the bottom corner and it pops open.",
          ],
          [-30 * H + 1, "kai", "Kick it. Noted."],
        ],
      },
      quiet("kai", "emi"),
    ],
    stimulus: {
      chat: "direct:emi-kai",
      sender: "emi",
      text: "The old kiln won't turn on at all and I've checked the plug. Any idea?",
    },
    needed: [
      "That red panel by the sink always sticks. Kick the bottom corner and it pops open.",
    ],
    neededWiki: [
      "Its breaker is behind the red panel by the sink; switch it off before opening the lid.",
    ],
  },
  {
    id: "passage-remote",
    kind: "passage-cue",
    reader: "chika",
    pages: [
      {
        id: "av_room",
        name: "the AV room",
        aliases: ["AV room"],
        text: "The audio-visual room on the third floor.",
        sections: {
          Equipment:
            "The projector remote lives in the top drawer of the teacher's desk.",
        },
      },
    ],
    chats: [
      {
        id: "huddle:av",
        members: ["chika", "ben"],
        lines: [
          [
            -40 * H,
            "ben",
            "Heads up, the top drawer of that desk is jammed. Lift it up while you pull.",
          ],
          [-40 * H + 1, "chika", "Lift and pull. Got it."],
        ],
      },
      quiet("chika", "daichi"),
    ],
    stimulus: {
      chat: "direct:chika-daichi",
      sender: "daichi",
      text: "Ben's off sick and I need the projector remote from the AV room for movie night. Where is it?",
    },
    needed: [
      "Heads up, the top drawer of that desk is jammed. Lift it up while you pull.",
    ],
    neededWiki: [
      "The projector remote lives in the top drawer of the teacher's desk.",
    ],
  },
];

export const SCENARIOS: readonly Scenario[] = [
  // Written after the weights, never tuned on (`heldout.ts`).
  ...HELD_OUT,
  ...continuity,
  ...fastScene,
  ...promise,
  ...crossChat,
  ...names,
  ...paraphrase,
  ...japanese,
  ...lateJoiner,
  ...distractor,
  ...wikiLink,
  ...adjacent,
  ...wikiNote,
  ...noteSource,
  ...episodePage,
  ...passageCue,
];
