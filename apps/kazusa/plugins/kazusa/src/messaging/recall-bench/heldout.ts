import type { Chat, Extra, Line, Scenario } from "./scenarios.ts";

/**
 * The held-out recall set (chat-context-migration.md §7): written after
 * `RECALL_WEIGHTS` were fitted on the real pool, never tuned on, to check the
 * weights are general. Ten scenarios of each way a past line links to the
 * moment, each over a busy week of everyday chats (`BUSY`), so a reader has
 * dozens of conversations to tell apart, as in the real worlds.
 *
 * Kinds and the link each tests:
 *
 * - `far`: said 12–70 sim hours ago in another chat; the moment shares a
 *   distinctive word or name with it.
 * - `vague`: the latest line has none of its words; the lines just before it (the
 *   tail) name what it is about.
 * - `speaker`: the person speaking asks after something they said to the reader
 *   lately, in words that don't name it.
 * - `elsewhere`: something going on right now in another chat bears on the
 *   moment.
 * - `same-chat`: earlier in the same chat, two conversations or more back.
 * - `crowded`: several conversations on the same subject; a detail of the moment
 *   picks the one meant.
 * - `superseded`: a plan changed later; the latest version is needed (the first
 *   is fair background).
 * - `who-said`: what one person said, among several who talked about it.
 * - `old`: older than passive recall's 72 hours, looked for with `recall`.
 */

const H = 60;
const D = 24 * H;

const say = (minute: number, who: string, text: string, extra?: Extra): Line =>
  extra ? [minute, who, text, extra] : [minute, who, text];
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
const direct = (a: string, b: string, lines: readonly Line[]): Chat => ({
  id: `direct:${[a, b].sort().join("-")}`,
  members: [a, b],
  lines,
});
const group = (
  id: string,
  members: readonly string[],
  lines: readonly Line[],
): Chat => ({
  id: `group:${id}`,
  members,
  lines,
});
const huddle = (
  id: string,
  members: readonly string[],
  lines: readonly Line[],
): Chat => ({
  id: `huddle:${id}`,
  members,
  lines,
});

/** A text chat of two in the busy week, its id apart from the scenarios'. */
const busyDirect = (a: string, b: string, lines: readonly Line[]): Chat => ({
  id: `direct:busy-${a}-${b}`,
  members: [a, b],
  lines,
});

const EVERYONE = [
  "aoi",
  "ben",
  "chika",
  "daichi",
  "emi",
  "fuyu",
  "hana",
  "kai",
];

/**
 * A busy week of everyday chats every held-out scenario carries: homework,
 * lunch, games, errands. Many share words with the scenarios (tomorrow, four,
 * the club room, keys, the bus, notes); none holds what a reply needs.
 */
export const BUSY: readonly Chat[] = [
  group("busy-2b", EVERYONE, [
    say(
      -3 * D + 8 * H,
      "emi",
      "GOOD MORNING CLASS 2-B!! Reminder the class photo is Thursday, wear the proper blazer, not the hoodie, Kai.",
    ),
    say(-3 * D + 8 * H + 2, "kai", "it's one hoodie"),
    say(
      -3 * D + 8 * H + 3,
      "hana",
      "Noted for Thursday. Blazer, name tag, hair tie.",
    ),
    say(
      -3 * D + 13 * H,
      "daichi",
      "wait wait is the history quiz tomorrow or next week?? the board says two different things",
    ),
    say(
      -3 * D + 13 * H + 4,
      "aoi",
      "Next Tuesday. The one tomorrow is vocabulary, chapters four and five.",
    ),
    say(-3 * D + 13 * H + 5, "daichi", "ok breathing again"),
    say(
      -2 * D + 7 * H + 50,
      "chika",
      "Whoever borrowed the class stapler, it lives in the second drawer. Please return it to the second drawer.",
    ),
    say(
      -2 * D + 7 * H + 55,
      "ben",
      "it was me. it's in my bag. sorry. it will return home tonight",
    ),
    say(
      -2 * D + 16 * H,
      "emi",
      "Vote for the class stall theme closes at five!! Haunted cafe is winning, Daichi this is your warning.",
    ),
    face(
      -2 * D + 16 * H + 3,
      "daichi",
      "pale",
      "I am voting for the plant stall with my whole heart.",
    ),
    say(-2 * D + 16 * H + 4, "fuyu", "...the plant stall would be nice."),
    say(
      -1 * D + 7 * H + 40,
      "hana",
      "Bus 12 is running late, there's roadworks on the bridge. Leave five minutes early.",
    ),
    say(-1 * D + 7 * H + 42, "kai", "or be late together"),
    say(
      -1 * D + 15 * H,
      "chika",
      "Cleaning rota this week: Monday Aoi and Ben, Tuesday Daichi and Emi, Wednesday Fuyu and Hana, Thursday Kai and me.",
    ),
    say(-1 * D + 15 * H + 3, "ben", "trading my Monday for literally anything"),
    say(-1 * D + 15 * H + 4, "chika", "No trades."),
    say(
      -5 * H,
      "emi",
      "Who has spare batteries?? The class speaker died mid-song and the silence is UNBEARABLE.",
    ),
    say(
      -5 * H + 3,
      "ben",
      "AA in the AV cupboard, second shelf. don't take the rechargeables",
    ),
  ]),
  huddle(
    "busy-lunch",
    ["daichi", "emi", "hana", "kai"],
    [
      act(-2 * D + 30, "emi", "slams her tray down next to Hana's"),
      say(
        -2 * D + 31,
        "emi",
        "The cafeteria put raisins in the curry. RAISINS. Who approved this.",
      ),
      say(-2 * D + 32, "kai", "more for me"),
      face(
        -2 * D + 33,
        "hana",
        "amused",
        "They're on the menu board, Emi. Wednesday: curry with raisins.",
      ),
      say(
        -2 * D + 35,
        "daichi",
        "Can I have your milk if you're not drinking it",
      ),
      say(
        -1 * D + 20,
        "hana",
        "Did anyone finish the maths sheet? Question six has a typo, the answer can't be negative.",
      ),
      say(
        -1 * D + 22,
        "daichi",
        "I got minus four and assumed I was the problem",
      ),
      say(-1 * D + 23, "kai", "skipped it"),
      act(-1 * D + 25, "emi", "steals one of Kai's fries with no remorse"),
      say(-30, "kai", "anyone want the rest of this melon bread"),
      say(-29, "daichi", "Me. Always me."),
    ],
  ),
  group(
    "busy-games",
    ["ben", "daichi", "kai"],
    [
      say(
        -3 * D + 20 * H,
        "ben",
        "raid tonight at nine? I'll bring the snacks, you bring the healer",
      ),
      say(-3 * D + 20 * H + 2, "kai", "I'm the healer"),
      say(
        -3 * D + 20 * H + 3,
        "daichi",
        "I'm in if it's not the haunted castle map again",
      ),
      say(
        -2 * D + 22 * H,
        "ben",
        "GG. patch note: Daichi screamed at a chandelier",
      ),
      say(-2 * D + 22 * H + 1, "daichi", "it MOVED"),
      say(
        -1 * D + 21 * H,
        "kai",
        "new season drops friday. key art looks like a fish",
      ),
      say(-1 * D + 21 * H + 3, "ben", "it IS a fish. a legendary fish"),
    ],
  ),
  busyDirect("ben", "kai", [
    say(
      -3 * D + 17 * H,
      "ben",
      "can I borrow your soldering iron this weekend? the club speaker has a loose wire",
    ),
    say(-3 * D + 17 * H + 5, "kai", "sure. don't touch the tip"),
    say(-2 * D + 18 * H, "kai", "you left your charger in the workshop"),
    say(-2 * D + 18 * H + 10, "ben", "it's yours now. it has chosen you"),
    say(-20 * H, "ben", "bus or bike tomorrow?"),
    say(-20 * H + 7, "kai", "bike. bus is a crime scene"),
  ]),
  busyDirect("chika", "hana", [
    say(
      -3 * D + 19 * H,
      "chika",
      "Do you still have the volunteer sign-up sheet? The office wants it back.",
    ),
    say(
      -3 * D + 19 * H + 4,
      "hana",
      "In my folder. I'll drop it at the office before homeroom.",
    ),
    say(
      -2 * D + 12 * H,
      "hana",
      "The gardening club asked if we can lend them two chairs for Saturday.",
    ),
    say(
      -2 * D + 12 * H + 6,
      "chika",
      "From the club room? Fine, but they bring them back by Monday.",
    ),
    say(
      -26 * H,
      "chika",
      "Thank you for covering the notice board. It looks like a real club now.",
    ),
    say(-26 * H + 2, "hana", "I just used a ruler."),
  ]),
  busyDirect("daichi", "fuyu", [
    say(
      -3 * D + 21 * H,
      "daichi",
      "fuyu are you awake. I can't sleep, the test tomorrow is haunting me",
    ),
    say(
      -3 * D + 21 * H + 8,
      "fuyu",
      "...drink warm milk. and the test is only vocabulary.",
    ),
    say(
      -2 * D + 9 * H,
      "fuyu",
      "I drew the cat from the station. do you want to see",
    ),
    say(-2 * D + 9 * H + 3, "daichi", "YES. it looks so grumpy. perfect"),
    say(
      -28 * H,
      "daichi",
      "thank you for the umbrella yesterday, I'll give it back at club",
    ),
    say(-28 * H + 5, "fuyu", "...keep it until it stops raining."),
  ]),
  huddle(
    "busy-library",
    ["aoi", "chika", "hana", "fuyu"],
    [
      say(
        -2 * D + 4 * H,
        "aoi",
        "The library has the old yearbooks now. Second shelf by the window, if anyone wants a laugh.",
      ),
      face(
        -2 * D + 4 * H + 2,
        "chika",
        "suspicious",
        "Is my first-year photo in there.",
      ),
      say(-2 * D + 4 * H + 3, "aoi", "It is. The fringe era."),
      act(
        -2 * D + 4 * H + 4,
        "fuyu",
        "quietly opens the yearbook to page thirty",
      ),
      say(
        -26 * H + 30,
        "hana",
        "Quiet hours start at four on Thursdays now. The librarian put up a sign.",
      ),
      say(
        -26 * H + 31,
        "aoi",
        "Good. Last week someone ate chips next to me for an hour.",
      ),
    ],
  ),
  huddle(
    "busy-clubroom",
    ["aoi", "ben", "chika", "fuyu"],
    [
      act(
        -3 * D + 6 * H,
        "chika",
        "unlocks the club room and props the door with a dictionary",
      ),
      say(
        -3 * D + 6 * H + 1,
        "chika",
        "The heater is broken again. Coats stay on.",
      ),
      say(
        -3 * D + 6 * H + 2,
        "ben",
        "I can look at it after school if someone holds the torch",
      ),
      say(
        -3 * D + 6 * H + 4,
        "aoi",
        "I'll hold the torch. I'm not touching the wires.",
      ),
      say(
        -2 * D + 6 * H,
        "fuyu",
        "...someone left a paintbrush in the sink. it's not mine this time.",
      ),
      say(-2 * D + 6 * H + 2, "ben", "ok that one was me"),
      say(
        -1 * D + 6 * H,
        "chika",
        "The advisor signed the form for the new shelves. They come next month.",
      ),
      say(
        -1 * D + 6 * H + 1,
        "aoi",
        "Then the folders can finally leave the floor.",
      ),
    ],
  ),
  busyDirect("aoi", "daichi", [
    say(
      -3 * D + 15 * H,
      "daichi",
      "aoi do you have the timetable for next week, I lost mine",
    ),
    say(
      -3 * D + 15 * H + 3,
      "aoi",
      "Sent you a photo. Monday starts with PE, bring the kit.",
    ),
    say(
      -30 * H,
      "daichi",
      "the vending machine ate my coin again. second time this week",
    ),
    say(-30 * H + 2, "aoi", "Report it to the office. They keep a list."),
  ]),
  busyDirect("emi", "fuyu", [
    say(
      -2 * D + 20 * H,
      "emi",
      "FUYU my cat knocked the plant off the shelf again, is there a plant that survives cats",
    ),
    say(-2 * D + 20 * H + 6, "fuyu", "...a cactus. but then the cat learns."),
    say(
      -22 * H,
      "emi",
      "Are you doing the cooking club bake sale? Save me a brownie!!",
    ),
    say(-22 * H + 9, "fuyu", "...one brownie. with your name on it."),
  ]),
];

/** A two-person text chat that exists, with one old line. */
const quiet = (a: string, b: string): Chat =>
  direct(a, b, [say(-6 * D, b, `Hi ${a}, it's ${b}. Saving your number.`)]);

const far: Scenario[] = [
  {
    id: "far-brass-key",
    kind: "far",
    reader: "hana",
    chats: [
      direct("hana", "kai", [
        say(
          -46 * H,
          "kai",
          "found a brass key taped under locker 214. not mine. giving it to the janitor tomorrow",
        ),
        say(-46 * H + 4, "hana", "Good call. Tell him which locker."),
      ]),
      quiet("chika", "hana"),
    ],
    stimulus: {
      chat: "direct:chika-hana",
      sender: "chika",
      text: "The trophy cabinet key is missing. A small brass one. Any idea where it went?",
    },
    needed: [
      "found a brass key taped under locker 214. not mine. giving it to the janitor tomorrow",
    ],
  },
  {
    id: "far-curry-secret",
    kind: "far",
    reader: "emi",
    chats: [
      direct("emi", "fuyu", [
        say(
          -30 * H,
          "fuyu",
          "...the secret in my curry is a spoon of instant coffee. don't tell the cooking club.",
        ),
        face(
          -30 * H + 2,
          "emi",
          "scandalised",
          "COFFEE?? Fuyu you genius criminal.",
        ),
      ]),
      quiet("ben", "emi"),
    ],
    stimulus: {
      chat: "direct:ben-emi",
      sender: "ben",
      text: "fuyu's curry at the fair was unreal. you know what's in it? I want to copy it",
    },
    needed: [
      "...the secret in my curry is a spoon of instant coffee. don't tell the cooking club.",
    ],
  },
  {
    id: "far-aquarium",
    kind: "far",
    reader: "daichi",
    chats: [
      group(
        "trip-planning",
        ["daichi", "aoi", "emi"],
        [
          say(
            -52 * H,
            "aoi",
            "The aquarium does half-price student tickets on Sundays if you show the card at the side gate.",
          ),
          say(
            -52 * H + 3,
            "emi",
            "SIDE GATE. got it. Daichi bring your student card!!",
          ),
          say(-52 * H + 5, "daichi", "it's in my wallet. probably"),
        ],
      ),
      quiet("daichi", "kai"),
    ],
    stimulus: {
      chat: "direct:daichi-kai",
      sender: "kai",
      text: "aquarium sunday. how much are tickets",
    },
    needed: [
      "The aquarium does half-price student tickets on Sundays if you show the card at the side gate.",
    ],
  },
  {
    id: "far-printer-code",
    kind: "far",
    reader: "chika",
    chats: [
      direct("aoi", "chika", [
        say(
          -20 * H,
          "aoi",
          "The staff-room printer wants a code now. The advisor said to use 4471 for club printing.",
        ),
        say(-20 * H + 1, "chika", "4471. Writing it on my hand."),
      ]),
      huddle(
        "copy-corner",
        ["chika", "ben"],
        [
          act(-2, "ben", "jabs at the printer's keypad"),
          say(-1, "ben", "It's asking for a code. Since when?"),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:copy-corner",
      sender: "ben",
      text: "Chika, the printer code, do you know it?",
    },
    needed: [
      "The staff-room printer wants a code now. The advisor said to use 4471 for club printing.",
    ],
  },
  {
    id: "far-dentist",
    kind: "far",
    reader: "aoi",
    chats: [
      direct("aoi", "fuyu", [
        say(
          -40 * H,
          "fuyu",
          "...I have the orthodontist friday at three. I'll miss the last period and club.",
        ),
        say(
          -40 * H + 2,
          "aoi",
          "Okay, I'll tell Chika. Good luck with the braces.",
        ),
      ]),
      group(
        "club-tasks",
        ["aoi", "chika", "ben"],
        [
          say(
            -3,
            "chika",
            "Friday's club: we're moving the shelves. Everyone in?",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "group:club-tasks",
      sender: "chika",
      text: "Aoi, is Fuyu coming Friday? The orthodontist thing?",
    },
    needed: [
      "...I have the orthodontist friday at three. I'll miss the last period and club.",
    ],
  },
  {
    id: "far-mural-paint",
    kind: "far",
    reader: "ben",
    chats: [
      group(
        "mural",
        ["ben", "fuyu", "hana"],
        [
          say(
            -60 * H,
            "hana",
            "For the mural we need three litres of white primer and two of sky blue. The hardware store by the station has both.",
          ),
          say(
            -60 * H + 3,
            "fuyu",
            "...and one small tin of gold. for the sun.",
          ),
          say(-60 * H + 4, "ben", "I'll do the run Saturday."),
        ],
      ),
      quiet("ben", "kai"),
    ],
    stimulus: {
      chat: "direct:ben-kai",
      sender: "kai",
      text: "at the hardware store for the mural stuff. what colours again",
    },
    needed: [
      "For the mural we need three litres of white primer and two of sky blue. The hardware store by the station has both.",
      "...and one small tin of gold. for the sun.",
    ],
  },
  {
    id: "far-hamster",
    kind: "far",
    reader: "kai",
    chats: [
      direct("daichi", "kai", [
        say(
          -34 * H,
          "daichi",
          "my little sister's hamster is called Professor Crumb and he escaped into the sofa. we found him in a sock",
        ),
        say(-34 * H + 5, "kai", "respect to the professor"),
      ]),
      huddle("bike-shed", ["kai", "emi"], [say(-1, "emi", "Kai! Morning!")]),
    ],
    stimulus: {
      chat: "huddle:bike-shed",
      sender: "emi",
      text: "Daichi keeps saying Professor Crumb is missing again?? Who is Professor Crumb",
    },
    needed: [
      "my little sister's hamster is called Professor Crumb and he escaped into the sofa. we found him in a sock",
    ],
  },
  {
    id: "far-glasses",
    kind: "far",
    reader: "hana",
    chats: [
      huddle(
        "science-lab",
        ["hana", "daichi", "aoi"],
        [
          say(
            -27 * H,
            "daichi",
            "Has anyone seen my glasses? Black frames, a scratch on the left lens.",
          ),
          say(
            -27 * H + 2,
            "hana",
            "There's a pair on the windowsill by the sink. Black frames.",
          ),
          say(-27 * H + 3, "daichi", "Not mine, mine have the scratch. Ugh."),
        ],
      ),
      quiet("aoi", "hana"),
    ],
    stimulus: {
      chat: "direct:aoi-hana",
      sender: "aoi",
      text: "Lost property has black glasses with a scratched left lens. Weren't those Daichi's?",
    },
    needed: [
      "Has anyone seen my glasses? Black frames, a scratch on the left lens.",
    ],
  },
  {
    id: "far-wifi",
    kind: "far",
    reader: "fuyu",
    chats: [
      group(
        "cooking-club",
        ["fuyu", "emi", "hana"],
        [
          say(
            -50 * H,
            "hana",
            "The home economics room wifi is HomeEc_5G and the password is on the fridge, under the magnet shaped like a pear.",
          ),
          say(-50 * H + 2, "fuyu", "...the pear magnet. thank you."),
        ],
      ),
      quiet("daichi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:daichi-fuyu",
      sender: "daichi",
      text: "I'm in the home ec room and the wifi wants a password, help",
    },
    needed: [
      "The home economics room wifi is HomeEc_5G and the password is on the fridge, under the magnet shaped like a pear.",
    ],
  },
  {
    id: "far-tournament",
    kind: "far",
    reader: "ben",
    chats: [
      direct("ben", "chika", [
        say(
          -44 * H,
          "chika",
          "The shogi tournament registration closes Thursday noon. Bring your student number, they won't take it without.",
        ),
        say(-44 * H + 2, "ben", "student number, thursday noon. ok"),
      ]),
      quiet("ben", "daichi"),
    ],
    stimulus: {
      chat: "direct:ben-daichi",
      sender: "daichi",
      text: "are you signing up for the shogi tournament? what do they need",
    },
    needed: [
      "The shogi tournament registration closes Thursday noon. Bring your student number, they won't take it without.",
    ],
  },
];

const vague: Scenario[] = [
  {
    id: "vague-ferry",
    kind: "vague",
    reader: "aoi",
    chats: [
      group(
        "ferry-plans",
        ["aoi", "emi", "hana"],
        [
          say(
            -20 * H,
            "emi",
            "Ferry to Tanabe leaves 8:40 Sunday from pier three. Bring cash, the ticket machine is broken.",
          ),
        ],
      ),
      huddle(
        "station-bench",
        ["aoi", "ben"],
        [
          say(-3, "ben", "Wait, are we still taking the Tanabe ferry Sunday?"),
          say(-2, "aoi", "I think so. Emi had all the details."),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:station-bench",
      sender: "ben",
      text: "Okay but what time did she say?",
    },
    needed: [
      "Ferry to Tanabe leaves 8:40 Sunday from pier three. Bring cash, the ticket machine is broken.",
    ],
  },
  {
    id: "vague-book",
    kind: "vague",
    reader: "fuyu",
    chats: [
      direct("fuyu", "hana", [
        say(
          -36 * H,
          "hana",
          "Finished Small Fires last night. It's about a girl who keeps a lighthouse alone and learns to ask for help. I cried on the bus.",
        ),
        say(-36 * H + 3, "fuyu", "...I'll read it next."),
      ]),
      huddle(
        "art-room",
        ["fuyu", "daichi"],
        [
          say(-4, "daichi", "Hana won't stop talking about Small Fires."),
          say(-3, "fuyu", "...she lent it to me."),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:art-room",
      sender: "daichi",
      text: "What's it even about? Short version.",
    },
    needed: [
      "Finished Small Fires last night. It's about a girl who keeps a lighthouse alone and learns to ask for help. I cried on the bus.",
    ],
  },
  {
    id: "vague-sale",
    kind: "vague",
    reader: "chika",
    chats: [
      group(
        "bake-sale",
        ["chika", "emi", "fuyu"],
        [
          say(
            -28 * H,
            "emi",
            "Bake sale money total: 14,300 yen!! After the flour and boxes we keep 9,800.",
          ),
          say(-28 * H + 2, "chika", "I'll put it in the club account Monday."),
        ],
      ),
      huddle(
        "office-hall",
        ["chika", "ben"],
        [
          say(-2, "ben", "The advisor asked me about the bake sale."),
          say(-1, "chika", "What about it?"),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:office-hall",
      sender: "ben",
      text: "How much we made. I had no idea, I just nodded.",
    },
    needed: [
      "Bake sale money total: 14,300 yen!! After the flour and boxes we keep 9,800.",
    ],
  },
  {
    id: "vague-allergy",
    kind: "vague",
    reader: "emi",
    chats: [
      direct("emi", "hana", [
        say(
          -45 * H,
          "hana",
          "For the class party: Kai can't have peanuts at all, not even traces. He carries a pen injector in his bag.",
        ),
      ]),
      group(
        "party-food",
        ["emi", "ben", "daichi"],
        [
          say(-5, "ben", "I'm buying the snacks for Kai's welcome-back thing."),
          say(-4, "daichi", "get the peanut ones, those are the best"),
        ],
      ),
    ],
    stimulus: {
      chat: "group:party-food",
      sender: "ben",
      text: "Emi you'd know, is that ok for him?",
    },
    needed: [
      "For the class party: Kai can't have peanuts at all, not even traces. He carries a pen injector in his bag.",
    ],
  },
  {
    id: "vague-locker",
    kind: "vague",
    reader: "kai",
    chats: [
      direct("ben", "kai", [
        say(
          -33 * H,
          "ben",
          "my locker combo is 3-9-1-7 if you need to grab the soldering stuff while I'm at the dentist",
        ),
        say(-33 * H + 2, "kai", "ok"),
      ]),
      huddle(
        "workshop",
        ["kai", "chika"],
        [
          say(
            -2,
            "chika",
            "Ben's out today and his locker has the club's extension cord.",
          ),
          say(-1, "kai", "yeah he told me"),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:workshop",
      sender: "chika",
      text: "So can you open it?",
    },
    needed: [
      "my locker combo is 3-9-1-7 if you need to grab the soldering stuff while I'm at the dentist",
    ],
  },
  {
    id: "vague-recipe",
    kind: "vague",
    reader: "fuyu",
    chats: [
      group(
        "cooking",
        ["fuyu", "emi", "hana"],
        [
          say(
            -55 * H,
            "hana",
            "Grandma's dumpling dough: two cups flour, one of hot water, pinch of salt, rest it thirty minutes under a damp towel.",
          ),
          say(-55 * H + 2, "fuyu", "...thirty minutes. noted."),
        ],
      ),
      huddle(
        "home-ec",
        ["fuyu", "emi"],
        [
          say(-3, "emi", "Let's do Hana's grandma's dumplings for the club!"),
          say(-2, "fuyu", "...I remember most of it."),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:home-ec",
      sender: "emi",
      text: "How much water was it? And how long do we leave it?",
    },
    needed: [
      "Grandma's dumpling dough: two cups flour, one of hot water, pinch of salt, rest it thirty minutes under a damp towel.",
    ],
  },
  {
    id: "vague-grudge",
    kind: "vague",
    reader: "aoi",
    chats: [
      direct("aoi", "chika", [
        say(
          -24 * H,
          "chika",
          "Honestly I'm still annoyed Ben gave our club room slot away to the band without asking. Two weeks of practice gone.",
        ),
        say(-24 * H + 3, "aoi", "I'll talk to him. Calmly."),
      ]),
      huddle(
        "corridor",
        ["aoi", "ben"],
        [
          say(-3, "ben", "Chika walked past me like I'm a ghost."),
          say(-2, "aoi", "Yeah. About that."),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:corridor",
      sender: "ben",
      text: "What did I do??",
    },
    needed: [
      "Honestly I'm still annoyed Ben gave our club room slot away to the band without asking. Two weeks of practice gone.",
    ],
  },
  {
    id: "vague-bus-route",
    kind: "vague",
    reader: "daichi",
    chats: [
      direct("daichi", "hana", [
        say(
          -18 * H,
          "hana",
          "For the museum, take bus 31 from the north exit, get off at Ishibashi, then walk past the shrine. Twenty minutes.",
        ),
      ]),
      group(
        "museum-trip",
        ["daichi", "kai", "emi"],
        [
          say(
            -4,
            "emi",
            "Museum on Saturday!! Daichi you said Hana explained how to get there",
          ),
          say(-3, "daichi", "she did"),
        ],
      ),
    ],
    stimulus: {
      chat: "group:museum-trip",
      sender: "kai",
      text: "so which one do we take",
    },
    needed: [
      "For the museum, take bus 31 from the north exit, get off at Ishibashi, then walk past the shrine. Twenty minutes.",
    ],
  },
  {
    id: "vague-score",
    kind: "vague",
    reader: "ben",
    chats: [
      direct("ben", "kai", [
        say(
          -14 * H,
          "kai",
          "final score 3-2. I saved a penalty in the last minute. coach almost cried",
        ),
      ]),
      huddle(
        "vending",
        ["ben", "daichi"],
        [
          say(-3, "daichi", "Kai played the cup match yesterday right?"),
          say(-2, "ben", "yeah he texted me after"),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:vending",
      sender: "daichi",
      text: "And?? How did it go",
    },
    needed: [
      "final score 3-2. I saved a penalty in the last minute. coach almost cried",
    ],
  },
  {
    id: "vague-costume",
    kind: "vague",
    reader: "emi",
    chats: [
      direct("emi", "fuyu", [
        say(
          -38 * H,
          "fuyu",
          "...for the play I'm sewing the fox costume. I need orange felt and a zip, thirty centimetres.",
        ),
      ]),
      huddle(
        "craft-shop",
        ["emi", "aoi"],
        [
          say(
            -3,
            "aoi",
            "We're at the craft shop anyway, want to get Fuyu's stuff for the play?",
          ),
          say(-2, "emi", "YES she told me what she needs"),
        ],
      ),
    ],
    stimulus: { chat: "huddle:craft-shop", sender: "aoi", text: "Okay, list?" },
    needed: [
      "...for the play I'm sewing the fox costume. I need orange felt and a zip, thirty centimetres.",
    ],
  },
];

const speaker: Scenario[] = [
  {
    id: "speaker-elective",
    kind: "speaker",
    reader: "aoi",
    chats: [
      group(
        "study",
        ["aoi", "daichi", "hana"],
        [
          say(
            -5 * H,
            "daichi",
            "Should I drop the art elective for extra maths? My mom keeps asking and I keep panicking. Tell me what you think later.",
          ),
          say(-5 * H + 2, "hana", "Depends what you want to do after school."),
        ],
      ),
      direct("aoi", "daichi", [
        say(-4 * D, "daichi", "aoi are you at the library"),
      ]),
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "daichi",
      text: "so?? what do you think",
    },
    needed: [
      "Should I drop the art elective for extra maths? My mom keeps asking and I keep panicking. Tell me what you think later.",
    ],
  },
  {
    id: "speaker-borrow",
    kind: "speaker",
    reader: "ben",
    chats: [
      direct("ben", "emi", [
        say(
          -9 * H,
          "emi",
          "Can I borrow your camera for the class trip? I'll treat it like a newborn baby, promise!!",
        ),
        say(-9 * H + 4, "ben", "let me check if the battery still holds"),
      ]),
      huddle(
        "gate",
        ["ben", "emi"],
        [act(-1, "emi", "waves both arms from the school gate")],
      ),
    ],
    stimulus: {
      chat: "huddle:gate",
      sender: "emi",
      text: "Sooo? Yes or no? 👀",
    },
    needed: [
      "Can I borrow your camera for the class trip? I'll treat it like a newborn baby, promise!!",
    ],
  },
  {
    id: "speaker-apology",
    kind: "speaker",
    reader: "chika",
    chats: [
      direct("chika", "kai", [
        say(
          -11 * H,
          "kai",
          "sorry I snapped at you about the rota. bad day. not your fault",
        ),
        say(-11 * H + 30, "kai", "you don't have to answer"),
      ]),
      huddle(
        "stairs",
        ["chika", "kai"],
        [
          act(
            -1,
            "kai",
            "hovers at the bottom of the stairs, hands in pockets",
          ),
        ],
      ),
    ],
    stimulus: { chat: "huddle:stairs", sender: "kai", text: "...are we good?" },
    needed: ["sorry I snapped at you about the rota. bad day. not your fault"],
  },
  {
    id: "speaker-tryout",
    kind: "speaker",
    reader: "hana",
    chats: [
      group(
        "class-news",
        ["hana", "fuyu", "emi"],
        [
          say(
            -15 * H,
            "fuyu",
            "...I'm trying out for the drawing contest tomorrow after lunch. I'm scared they'll hate the fox.",
          ),
          say(-15 * H + 2, "emi", "THEY WILL LOVE THE FOX"),
        ],
      ),
      direct("fuyu", "hana", [
        say(-5 * D, "fuyu", "...thank you for the eraser."),
      ]),
    ],
    stimulus: {
      chat: "direct:fuyu-hana",
      sender: "fuyu",
      text: "...it's over. I did it.",
    },
    needed: [
      "...I'm trying out for the drawing contest tomorrow after lunch. I'm scared they'll hate the fox.",
    ],
  },
  {
    id: "speaker-gift",
    kind: "speaker",
    reader: "emi",
    chats: [
      direct("ben", "emi", [
        say(
          -20 * H,
          "ben",
          "what do you get a girl who has everything. asking for a friend. the friend is me. the girl is chika. her birthday's monday",
        ),
        say(-20 * H + 3, "emi", "Ooh. Give me a day!!"),
      ]),
      huddle("roof", ["ben", "emi"], [say(-1, "ben", "hey")]),
    ],
    stimulus: {
      chat: "huddle:roof",
      sender: "ben",
      text: "you said give you a day. it's been a day",
    },
    needed: [
      "what do you get a girl who has everything. asking for a friend. the friend is me. the girl is chika. her birthday's monday",
    ],
  },
  {
    id: "speaker-ride",
    kind: "speaker",
    reader: "kai",
    chats: [
      group(
        "weekend",
        ["kai", "aoi", "hana"],
        [
          say(
            -7 * H,
            "aoi",
            "My father can drive two people to the lake on Sunday if they're at my house by seven. Kai, you in?",
          ),
          say(-7 * H + 3, "hana", "I'm in!"),
        ],
      ),
      quiet("aoi", "kai"),
    ],
    stimulus: {
      chat: "direct:aoi-kai",
      sender: "aoi",
      text: "Need an answer tonight, he's planning the petrol.",
    },
    needed: [
      "My father can drive two people to the lake on Sunday if they're at my house by seven. Kai, you in?",
    ],
  },
  {
    id: "speaker-secret",
    kind: "speaker",
    reader: "fuyu",
    chats: [
      direct("daichi", "fuyu", [
        say(
          -16 * H,
          "daichi",
          "ok I have to tell someone. I think I want to quit the club. don't tell anyone yet please",
        ),
        say(-16 * H + 8, "fuyu", "...I won't."),
        say(-6 * H, "daichi", "the cat drawing is my lock screen now btw"),
        say(
          -3 * H,
          "daichi",
          "did you eat? the cafeteria has the good bread today",
        ),
      ]),
      huddle(
        "shoe-lockers",
        ["daichi", "fuyu"],
        [say(-1, "daichi", "fuyu, wait up")],
      ),
    ],
    stimulus: {
      chat: "huddle:shoe-lockers",
      sender: "daichi",
      text: "about what I told you. I changed my mind. kind of.",
    },
    needed: [
      "ok I have to tell someone. I think I want to quit the club. don't tell anyone yet please",
    ],
  },
  {
    id: "speaker-homework",
    kind: "speaker",
    reader: "daichi",
    chats: [
      direct("daichi", "kai", [
        say(
          -13 * H,
          "kai",
          "can you send me your english essay. not to copy. to see how long it should be",
        ),
        say(-13 * H + 5, "daichi", "suspicious but ok, tonight"),
      ]),
      huddle(
        "bus-stop",
        ["daichi", "kai"],
        [act(-1, "kai", "holds out his phone, screen empty")],
      ),
    ],
    stimulus: { chat: "huddle:bus-stop", sender: "kai", text: "you forgot" },
    needed: [
      "can you send me your english essay. not to copy. to see how long it should be",
    ],
  },
  {
    id: "speaker-favour",
    kind: "speaker",
    reader: "chika",
    chats: [
      group(
        "committee",
        ["chika", "hana", "aoi", "emi"],
        [
          say(
            -30 * H,
            "hana",
            "Chika, could you ask the advisor if the gardening club can use the club room on Wednesday mornings? I'd ask but she scares me.",
          ),
          say(-30 * H + 2, "chika", "I'll ask her."),
          say(-29 * H, "emi", "Also who's bringing cups for the meeting"),
          say(-29 * H + 2, "aoi", "Me."),
        ],
      ),
      quiet("chika", "hana"),
    ],
    stimulus: {
      chat: "direct:chika-hana",
      sender: "hana",
      text: "Did she say anything? 🌱",
    },
    needed: [
      "Chika, could you ask the advisor if the gardening club can use the club room on Wednesday mornings? I'd ask but she scares me.",
    ],
  },
  {
    id: "speaker-movie",
    kind: "speaker",
    reader: "aoi",
    chats: [
      group(
        "movie-night",
        ["aoi", "ben", "daichi", "emi"],
        [
          say(
            -26 * H,
            "ben",
            "movie night poll: the robot one, the ghost one, or the cooking documentary. aoi you're the tiebreaker as always",
          ),
          say(-26 * H + 2, "daichi", "not the ghost one I beg"),
          say(-26 * H + 3, "emi", "COOKING DOCUMENTARY"),
        ],
      ),
      direct("aoi", "ben", [
        say(-5 * D, "ben", "aoi do you have the club key"),
      ]),
    ],
    stimulus: {
      chat: "direct:aoi-ben",
      sender: "ben",
      text: "tiebreaker. tonight. no pressure",
    },
    needed: [
      "movie night poll: the robot one, the ghost one, or the cooking documentary. aoi you're the tiebreaker as always",
    ],
  },
];

const elsewhere: Scenario[] = [
  {
    id: "elsewhere-meeting",
    kind: "elsewhere",
    reader: "aoi",
    chats: [
      group(
        "club-ops",
        ["aoi", "chika", "ben"],
        [
          say(
            -20,
            "chika",
            "Advisor wants all of us in the club room after the last bell today, budget talk. No excuses.",
          ),
          say(-18, "ben", "ugh. fine"),
        ],
      ),
      quiet("aoi", "daichi"),
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "daichi",
      text: "can you help me move boxes right after class? it'll take ten minutes",
    },
    needed: [
      "Advisor wants all of us in the club room after the last bell today, budget talk. No excuses.",
    ],
  },
  {
    id: "elsewhere-sick",
    kind: "elsewhere",
    reader: "hana",
    chats: [
      direct("emi", "hana", [
        say(
          -25,
          "emi",
          "I'm home with a fever 🤒 can you tell the teacher I won't hand the lab report in until Monday",
        ),
        say(-23, "hana", "Of course. Rest."),
      ]),
      huddle(
        "science",
        ["hana", "daichi"],
        [say(-2, "daichi", "Hana, where's Emi? Her bag's not here")],
      ),
    ],
    stimulus: {
      chat: "huddle:science",
      sender: "daichi",
      text: "The teacher's asking for everyone's reports",
    },
    needed: [
      "I'm home with a fever 🤒 can you tell the teacher I won't hand the lab report in until Monday",
    ],
  },
  {
    id: "elsewhere-cake",
    kind: "elsewhere",
    reader: "ben",
    chats: [
      group(
        "surprise",
        ["ben", "aoi", "emi", "hana"],
        [
          say(
            -35,
            "emi",
            "Surprise for Chika at 4:30 in the club room!! Ben you keep her busy until then, don't let her go in early",
          ),
          say(-33, "ben", "on it"),
        ],
      ),
      quiet("ben", "chika"),
    ],
    stimulus: {
      chat: "direct:ben-chika",
      sender: "chika",
      text: "I'm heading to the club room now to sort the shelves, coming?",
    },
    needed: [
      "Surprise for Chika at 4:30 in the club room!! Ben you keep her busy until then, don't let her go in early",
    ],
  },
  {
    id: "elsewhere-lost-dog",
    kind: "elsewhere",
    reader: "kai",
    chats: [
      group(
        "neighbourhood",
        ["kai", "daichi", "fuyu"],
        [
          say(
            -15,
            "daichi",
            "my neighbour's dog got out!! small, white, red collar, answers to Mochi. if you see her text me",
          ),
          say(-14, "fuyu", "...I'll look on my way home."),
        ],
      ),
      quiet("chika", "kai"),
    ],
    stimulus: {
      chat: "direct:chika-kai",
      sender: "chika",
      text: "There's a little white dog sniffing around the bike shed. Is it someone's?",
    },
    needed: [
      "my neighbour's dog got out!! small, white, red collar, answers to Mochi. if you see her text me",
    ],
  },
  {
    id: "elsewhere-rain",
    kind: "elsewhere",
    reader: "fuyu",
    chats: [
      direct("fuyu", "hana", [
        say(
          -30,
          "hana",
          "The outdoor sketching class is cancelled for the storm, we're in room 3 instead.",
        ),
        say(-29, "fuyu", "...room 3. okay."),
      ]),
      huddle(
        "courtyard",
        ["fuyu", "emi"],
        [say(-2, "emi", "Fuyu! You coming to the river for sketching?")],
      ),
    ],
    stimulus: {
      chat: "huddle:courtyard",
      sender: "emi",
      text: "Come on, we'll be late, it starts at two",
    },
    needed: [
      "The outdoor sketching class is cancelled for the storm, we're in room 3 instead.",
    ],
  },
  {
    id: "elsewhere-keys",
    kind: "elsewhere",
    reader: "chika",
    chats: [
      direct("aoi", "chika", [
        say(
          -10,
          "aoi",
          "I have the club room keys today, I'm in the library until five if anyone needs them.",
        ),
      ]),
      huddle(
        "club-door",
        ["chika", "ben"],
        [
          act(-2, "ben", "rattles the club room door handle"),
          say(-1, "ben", "Locked."),
        ],
      ),
    ],
    stimulus: {
      chat: "huddle:club-door",
      sender: "ben",
      text: "Who even has them today?",
    },
    needed: [
      "I have the club room keys today, I'm in the library until five if anyone needs them.",
    ],
  },
  {
    id: "elsewhere-ride",
    kind: "elsewhere",
    reader: "emi",
    chats: [
      direct("emi", "kai", [
        say(
          -40,
          "kai",
          "my brother can drive us to the festival but only if we leave at six sharp. tell people",
        ),
      ]),
      quiet("daichi", "emi"),
    ],
    stimulus: {
      chat: "direct:daichi-emi",
      sender: "daichi",
      text: "how are we getting to the festival tonight? I can take the train at seven",
    },
    needed: [
      "my brother can drive us to the festival but only if we leave at six sharp. tell people",
    ],
  },
  {
    id: "elsewhere-fight",
    kind: "elsewhere",
    reader: "daichi",
    chats: [
      group(
        "trio",
        ["daichi", "ben", "kai"],
        [
          say(
            -25,
            "kai",
            "not coming to games tonight. ben and I aren't talking",
          ),
          say(-23, "ben", "fine by me"),
        ],
      ),
      quiet("daichi", "hana"),
    ],
    stimulus: {
      chat: "direct:daichi-hana",
      sender: "hana",
      text: "Are Ben and Kai okay? They sat at opposite ends of the classroom.",
    },
    needed: ["not coming to games tonight. ben and I aren't talking"],
  },
  {
    id: "elsewhere-order",
    kind: "elsewhere",
    reader: "hana",
    chats: [
      group(
        "lunch-order",
        ["hana", "aoi", "emi", "fuyu"],
        [
          say(
            -12,
            "aoi",
            "Lunch order from the bakery: two egg sandwiches, one melon bread, one curry bun. Hana's picking it up at 12:20.",
          ),
          say(-11, "emi", "add a cream puff for me!!"),
        ],
      ),
      huddle(
        "bakery",
        ["hana", "chika"],
        [say(-1, "chika", "Hana? Didn't expect you at the bakery")],
      ),
    ],
    stimulus: {
      chat: "huddle:bakery",
      sender: "chika",
      text: "What are you getting? I'll wait for you",
    },
    needed: [
      "Lunch order from the bakery: two egg sandwiches, one melon bread, one curry bun. Hana's picking it up at 12:20.",
      "add a cream puff for me!!",
    ],
  },
  {
    id: "elsewhere-exam-room",
    kind: "elsewhere",
    reader: "ben",
    chats: [
      direct("ben", "hana", [
        say(
          -45,
          "hana",
          "Heads up: the make-up exam moved to the gym, the hall is flooded. Starts at 1:10.",
        ),
        say(-44, "ben", "the gym?? ok thanks"),
      ]),
      huddle(
        "hallway",
        ["ben", "daichi"],
        [say(-2, "daichi", "Ben, you're doing the make-up exam too right?")],
      ),
    ],
    stimulus: {
      chat: "huddle:hallway",
      sender: "daichi",
      text: "I'm going to the hall now, coming?",
    },
    needed: [
      "Heads up: the make-up exam moved to the gym, the hall is flooded. Starts at 1:10.",
    ],
  },
];

/** A chat's earlier talk, then two more conversations, then the moment. */
const sameChat = (
  id: string,
  members: readonly string[],
  first: readonly Line[],
  later: readonly Line[],
): Chat => group(id, members, [...first, ...later]);

const sameChatKind: Scenario[] = [
  {
    id: "same-budget",
    kind: "same-chat",
    reader: "aoi",
    chats: [
      sameChat(
        "trip",
        ["aoi", "ben", "emi", "chika"],
        [
          say(
            -26 * H,
            "emi",
            "Budget per person for the trip is 6,000 yen. I checked the hostel, the train and one dinner out.",
          ),
          say(-26 * H + 2, "chika", "Fine by me."),
        ],
        [
          say(-20 * H, "ben", "anyone know if the hostel has wifi"),
          say(-20 * H + 3, "aoi", "It does, slow though."),
          say(
            -6 * H,
            "emi",
            "PACKING LIST: towel, slippers, a jacket, snacks!!",
          ),
          say(-6 * H + 4, "chika", "And your student card."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:trip",
      sender: "ben",
      text: "wait how much money do we each need to bring",
    },
    needed: [
      "Budget per person for the trip is 6,000 yen. I checked the hostel, the train and one dinner out.",
    ],
  },
  {
    id: "same-seats",
    kind: "same-chat",
    reader: "chika",
    chats: [
      sameChat(
        "play",
        ["chika", "fuyu", "hana", "daichi"],
        [
          say(
            -40 * H,
            "hana",
            "The theatre gave us seats F11 to F14. I'll keep the tickets until the day.",
          ),
          say(-40 * H + 2, "daichi", "F row, nice, not too close"),
        ],
        [
          say(-30 * H, "fuyu", "...the play is two hours long. with a break."),
          say(-30 * H + 3, "chika", "Bring water then."),
          say(-8 * H, "daichi", "is it scary. please say it isn't scary"),
          say(-8 * H + 5, "hana", "It's a comedy, Daichi."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:play",
      sender: "fuyu",
      text: "...which seats are we in again? I want to look at the map.",
    },
    needed: [
      "The theatre gave us seats F11 to F14. I'll keep the tickets until the day.",
    ],
  },
  {
    id: "same-allergy-cat",
    kind: "same-chat",
    reader: "emi",
    chats: [
      sameChat(
        "sleepover",
        ["emi", "aoi", "hana"],
        [
          say(
            -50 * H,
            "aoi",
            "Just so you know, I'm allergic to cats. Not deadly, but I'll sneeze all night.",
          ),
          say(-50 * H + 2, "emi", "Oh no. Noted!!"),
        ],
        [
          say(-40 * H, "hana", "I'll bring the card games."),
          say(-40 * H + 2, "emi", "and I'll make popcorn"),
          say(-10 * H, "emi", "Sleepover is SATURDAY at mine!! 6pm!!"),
          say(-10 * H + 3, "hana", "See you then."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:sleepover",
      sender: "hana",
      text: "Should we sleep in the living room? Your cat likes it there.",
    },
    needed: [
      "Just so you know, I'm allergic to cats. Not deadly, but I'll sneeze all night.",
    ],
  },
  {
    id: "same-deadline",
    kind: "same-chat",
    reader: "daichi",
    chats: [
      sameChat(
        "history-project",
        ["daichi", "kai", "hana"],
        [
          say(
            -60 * H,
            "hana",
            "Teacher said the history poster is due on the 28th, printed, A2 size, no handwriting.",
          ),
        ],
        [
          say(-48 * H, "kai", "I'll do the timeline part"),
          say(-48 * H + 5, "daichi", "I'll find pictures"),
          say(
            -20 * H,
            "kai",
            "found a picture of a castle that looks like a toaster",
          ),
          say(-20 * H + 2, "daichi", "perfect, using it"),
        ],
      ),
    ],
    stimulus: {
      chat: "group:history-project",
      sender: "kai",
      text: "when is this thing due. and can we draw it",
    },
    needed: [
      "Teacher said the history poster is due on the 28th, printed, A2 size, no handwriting.",
    ],
  },
  {
    id: "same-address",
    kind: "same-chat",
    reader: "kai",
    chats: [
      sameChat(
        "study-group",
        ["kai", "ben", "aoi"],
        [
          say(
            -55 * H,
            "aoi",
            "We can study at mine. 2-14-6 Sakuragi, the house with the blue mailbox, ring twice.",
          ),
        ],
        [
          say(-50 * H, "ben", "bringing chips"),
          say(-50 * H + 1, "aoi", "No chips near the books."),
          say(-22 * H, "ben", "what time tomorrow"),
          say(-22 * H + 2, "aoi", "Three."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:study-group",
      sender: "ben",
      text: "kai you're going straight there right? I forgot where it is",
    },
    needed: [
      "We can study at mine. 2-14-6 Sakuragi, the house with the blue mailbox, ring twice.",
    ],
  },
  {
    id: "same-rules",
    kind: "same-chat",
    reader: "hana",
    chats: [
      sameChat(
        "garden",
        ["hana", "chika", "fuyu"],
        [
          say(
            -45 * H,
            "chika",
            "Rule for the school garden: water before eight or after five, never midday, the leaves burn.",
          ),
        ],
        [
          say(-40 * H, "fuyu", "...the tomatoes are turning red."),
          say(-40 * H + 2, "hana", "Finally!"),
          say(-12 * H, "fuyu", "...someone stepped on the basil."),
          say(-12 * H + 3, "chika", "It'll grow back."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:garden",
      sender: "fuyu",
      text: "...it's so hot today. should I water now, at lunch?",
    },
    needed: [
      "Rule for the school garden: water before eight or after five, never midday, the leaves burn.",
    ],
  },
  {
    id: "same-size",
    kind: "same-chat",
    reader: "ben",
    chats: [
      sameChat(
        "class-shirts",
        ["ben", "emi", "daichi", "kai"],
        [
          say(
            -52 * H,
            "emi",
            "Class shirt sizes so far: Ben L, Daichi M, Kai XL, me S. Order goes in Friday!!",
          ),
        ],
        [
          say(-44 * H, "daichi", "what colour are they"),
          say(-44 * H + 1, "emi", "Navy!!"),
          say(-18 * H, "kai", "is the print on the back or front"),
          say(-18 * H + 4, "emi", "Back!! Front has the class number."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:class-shirts",
      sender: "daichi",
      text: "did I say medium or large? I can't remember",
    },
    needed: [
      "Class shirt sizes so far: Ben L, Daichi M, Kai XL, me S. Order goes in Friday!!",
    ],
  },
  {
    id: "same-route",
    kind: "same-chat",
    reader: "fuyu",
    chats: [
      sameChat(
        "hike",
        ["fuyu", "hana", "aoi"],
        [
          say(
            -58 * H,
            "hana",
            "Hike route: start at the north trailhead, left fork at the stone bridge, lunch at the waterfall, back by the ridge.",
          ),
        ],
        [
          say(-50 * H, "aoi", "I'll bring the first aid kit."),
          say(-50 * H + 1, "fuyu", "...I'll bring rice balls."),
          say(-15 * H, "aoi", "Forecast says clear skies."),
          say(-15 * H + 2, "hana", "Perfect."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:hike",
      sender: "aoi",
      text: "At the bridge, which way do we go? I'm drawing the map.",
    },
    needed: [
      "Hike route: start at the north trailhead, left fork at the stone bridge, lunch at the waterfall, back by the ridge.",
    ],
  },
  {
    id: "same-role",
    kind: "same-chat",
    reader: "emi",
    chats: [
      sameChat(
        "festival-crew",
        ["emi", "ben", "chika", "fuyu"],
        [
          say(
            -47 * H,
            "chika",
            "Festival jobs: Ben does lights, Fuyu the signs, Emi the music, I'll handle the money box.",
          ),
        ],
        [
          say(-40 * H, "ben", "need an extension cord"),
          say(-40 * H + 3, "chika", "Ask the AV room."),
          say(-9 * H, "fuyu", "...the signs are drying."),
          say(-9 * H + 1, "emi", "They look AMAZING."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:festival-crew",
      sender: "ben",
      text: "emi what were you doing again, so I know who to ask about the speakers",
    },
    needed: [
      "Festival jobs: Ben does lights, Fuyu the signs, Emi the music, I'll handle the money box.",
    ],
  },
  {
    id: "same-password",
    kind: "same-chat",
    reader: "chika",
    chats: [
      sameChat(
        "club-accounts",
        ["chika", "aoi", "ben"],
        [
          say(
            -62 * H,
            "aoi",
            "The club's video account login is clubvideo2b, password is the advisor's cat's name plus the year.",
          ),
        ],
        [
          say(-55 * H, "ben", "uploaded the trailer"),
          say(-55 * H + 1, "chika", "Twelve views already."),
          say(-21 * H, "ben", "the trailer has 40 views now"),
          say(-21 * H + 4, "aoi", "Thirty are probably Emi."),
        ],
      ),
    ],
    stimulus: {
      chat: "group:club-accounts",
      sender: "ben",
      text: "I got logged out of the video account. how do I get back in",
    },
    needed: [
      "The club's video account login is clubvideo2b, password is the advisor's cat's name plus the year.",
    ],
  },
];

const crowded: Scenario[] = [
  {
    id: "crowded-umbrella",
    kind: "crowded",
    reader: "aoi",
    chats: [
      direct("aoi", "ben", [
        say(
          -50 * H,
          "ben",
          "I took the black umbrella from the club room, I'll bring it back",
        ),
      ]),
      direct("aoi", "hana", [
        say(
          -30 * H,
          "hana",
          "Borrowed the striped umbrella from the stand by the door, the red and white one. Sorry, it was pouring.",
        ),
      ]),
      direct("aoi", "kai", [
        say(
          -20 * H,
          "kai",
          "grabbed a clear umbrella from the shoe lockers. it was nobody's",
        ),
      ]),
      quiet("aoi", "chika"),
    ],
    stimulus: {
      chat: "direct:aoi-chika",
      sender: "chika",
      text: "Has anyone seen the red and white striped umbrella? It's my mother's.",
    },
    needed: [
      "Borrowed the striped umbrella from the stand by the door, the red and white one. Sorry, it was pouring.",
    ],
  },
  {
    id: "crowded-cake-order",
    kind: "crowded",
    reader: "emi",
    chats: [
      direct("emi", "fuyu", [
        say(
          -40 * H,
          "fuyu",
          "...I ordered the strawberry cake for Hana's birthday. pick up Saturday at ten.",
        ),
      ]),
      direct("ben", "emi", [
        say(
          -35 * H,
          "ben",
          "ordered a chocolate cake for the club party, it's ready Friday after school",
        ),
      ]),
      direct("emi", "kai", [
        say(
          -28 * H,
          "kai",
          "my mom ordered a cheesecake for the bake sale. sunday morning",
        ),
      ]),
      quiet("daichi", "emi"),
    ],
    stimulus: {
      chat: "direct:daichi-emi",
      sender: "daichi",
      text: "when do we pick up the chocolate one for the party?",
    },
    needed: [
      "ordered a chocolate cake for the club party, it's ready Friday after school",
    ],
  },
  {
    id: "crowded-meeting-room",
    kind: "crowded",
    reader: "chika",
    chats: [
      group(
        "council",
        ["chika", "aoi", "hana"],
        [
          say(-50 * H, "aoi", "Council meeting is in room 204 this week."),
          say(
            -26 * H,
            "hana",
            "The volunteers meet in the art room on Thursday.",
          ),
          say(
            -8 * H,
            "aoi",
            "Book club moved to the music room, the library is closed for inventory.",
          ),
        ],
      ),
      quiet("chika", "fuyu"),
    ],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "fuyu",
      text: "...where is the book club meeting today? the library's dark.",
    },
    needed: [
      "Book club moved to the music room, the library is closed for inventory.",
    ],
  },
  {
    id: "crowded-lend",
    kind: "crowded",
    reader: "ben",
    chats: [
      direct("ben", "daichi", [
        say(
          -60 * H,
          "daichi",
          "can I borrow 500 for lunch, I'll pay you back monday",
        ),
      ]),
      direct("ben", "kai", [
        say(
          -40 * H,
          "kai",
          "lend me 2000 for the concert ticket? paying back after my shift saturday",
        ),
      ]),
      direct("ben", "emi", [
        say(
          -25 * H,
          "emi",
          "Spot me 300 for the bus?? I'll pay you back tomorrow!!",
        ),
      ]),
      huddle("arcade", ["ben", "kai"], [say(-1, "kai", "ben")]),
    ],
    stimulus: {
      chat: "huddle:arcade",
      sender: "kai",
      text: "got paid. how much was the concert thing",
    },
    needed: [
      "lend me 2000 for the concert ticket? paying back after my shift saturday",
    ],
  },
  {
    id: "crowded-practice",
    kind: "crowded",
    reader: "hana",
    chats: [
      group(
        "clubs-board",
        ["hana", "chika", "kai", "emi"],
        [
          say(
            -55 * H,
            "chika",
            "Choir practice: Mondays and Thursdays, 4pm, music room.",
          ),
          say(-50 * H, "kai", "football practice tuesdays 5pm, back field"),
          say(
            -45 * H,
            "emi",
            "Dance practice!! Wednesdays at 4:30 in the gym!!",
          ),
        ],
      ),
      quiet("daichi", "hana"),
    ],
    stimulus: {
      chat: "direct:daichi-hana",
      sender: "daichi",
      text: "I want to watch Emi's dance practice, when is it?",
    },
    needed: ["Dance practice!! Wednesdays at 4:30 in the gym!!"],
  },
  {
    id: "crowded-book",
    kind: "crowded",
    reader: "fuyu",
    chats: [
      direct("fuyu", "hana", [
        say(
          -50 * H,
          "hana",
          "I lent you the blue poetry book, the one with the heron on the cover. No rush.",
        ),
      ]),
      direct("aoi", "fuyu", [
        say(
          -40 * H,
          "aoi",
          "You can keep my sketching book as long as you like.",
        ),
      ]),
      direct("daichi", "fuyu", [
        say(
          -30 * H,
          "daichi",
          "can I borrow the manga with the robot cat? vol 3",
        ),
      ]),
      quiet("chika", "fuyu"),
    ],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "chika",
      text: "Hana asked if you still have her book with the bird on it?",
    },
    needed: [
      "I lent you the blue poetry book, the one with the heron on the cover. No rush.",
    ],
  },
  {
    id: "crowded-bike",
    kind: "crowded",
    reader: "kai",
    chats: [
      direct("ben", "kai", [
        say(-58 * H, "ben", "my bike chain keeps slipping, can you look at it"),
      ]),
      direct("daichi", "kai", [
        say(
          -36 * H,
          "daichi",
          "my back tyre is flat and the valve is weird, help",
        ),
      ]),
      direct("emi", "kai", [
        say(
          -22 * H,
          "emi",
          "My bike's front brake squeaks like a ghost!! Fixable??",
        ),
      ]),
      huddle("bike-rack", ["kai", "daichi"], [say(-1, "daichi", "kai!")]),
    ],
    stimulus: {
      chat: "huddle:bike-rack",
      sender: "daichi",
      text: "did you bring a pump for my tyre?",
    },
    needed: ["my back tyre is flat and the valve is weird, help"],
  },
  {
    id: "crowded-photo",
    kind: "crowded",
    reader: "daichi",
    chats: [
      group(
        "photos",
        ["daichi", "ben", "emi", "aoi"],
        [
          say(-60 * H, "ben", "uploaded the beach photos to the shared folder"),
          say(
            -40 * H,
            "emi",
            "Uploaded the festival photos!! The fireworks ones are in the 'night' folder!!",
          ),
          say(
            -20 * H,
            "aoi",
            "Class photo is in the folder called 'official'. Please don't draw on it.",
          ),
        ],
      ),
      quiet("daichi", "kai"),
    ],
    stimulus: {
      chat: "direct:daichi-kai",
      sender: "kai",
      text: "where are the fireworks pics",
    },
    needed: [
      "Uploaded the festival photos!! The fireworks ones are in the 'night' folder!!",
    ],
  },
  {
    id: "crowded-key",
    kind: "crowded",
    reader: "chika",
    chats: [
      direct("aoi", "chika", [
        say(
          -50 * H,
          "aoi",
          "The gym storage key is on the hook in the staff room, the one with the green tag.",
        ),
      ]),
      direct("ben", "chika", [
        say(-35 * H, "ben", "AV room key is in my locker for now"),
      ]),
      direct("chika", "hana", [
        say(
          -15 * H,
          "hana",
          "The greenhouse key is under the third flowerpot, the cracked one.",
        ),
      ]),
      huddle(
        "greenhouse",
        ["chika", "fuyu"],
        [say(-1, "fuyu", "...it's locked.")],
      ),
    ],
    stimulus: {
      chat: "huddle:greenhouse",
      sender: "fuyu",
      text: "...do you know where the key for this is?",
    },
    needed: [
      "The greenhouse key is under the third flowerpot, the cracked one.",
    ],
  },
  {
    id: "crowded-song",
    kind: "crowded",
    reader: "emi",
    chats: [
      group(
        "music",
        ["emi", "ben", "fuyu"],
        [
          say(
            -50 * H,
            "ben",
            "song for the opening: the fast one with the trumpets",
          ),
          say(
            -30 * H,
            "fuyu",
            "...for the slow dance: the piano song about the sea.",
          ),
          say(
            -10 * H,
            "ben",
            "closing song: the one everyone sings along to, with the claps",
          ),
        ],
      ),
      quiet("emi", "hana"),
    ],
    stimulus: {
      chat: "direct:emi-hana",
      sender: "hana",
      text: "Which song is for the slow dance? I need to practise the steps.",
    },
    needed: ["...for the slow dance: the piano song about the sea."],
  },
];

const superseded: Scenario[] = [
  {
    id: "superseded-practice",
    kind: "superseded",
    reader: "kai",
    chats: [
      group(
        "team",
        ["kai", "ben", "daichi"],
        [
          say(-50 * H, "ben", "practice is tuesday at five, back field"),
          say(
            -10 * H,
            "ben",
            "change: practice moved to wednesday at five, the back field is being mowed tuesday",
          ),
        ],
      ),
      quiet("emi", "kai"),
    ],
    stimulus: {
      chat: "direct:emi-kai",
      sender: "emi",
      text: "Is your practice on Tuesday? I wanted to hang out",
    },
    needed: [
      "change: practice moved to wednesday at five, the back field is being mowed tuesday",
    ],
    related: ["practice is tuesday at five, back field"],
  },
  {
    id: "superseded-meeting",
    kind: "superseded",
    reader: "aoi",
    chats: [
      direct("aoi", "chika", [
        say(-40 * H, "chika", "Club meeting Friday at 3:30 in the club room."),
        say(
          -6 * H,
          "chika",
          "Correction: Friday's meeting is at 4:15, the advisor has a parent call first.",
        ),
      ]),
      quiet("aoi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:aoi-fuyu",
      sender: "fuyu",
      text: "...what time is the club meeting today?",
    },
    needed: [
      "Correction: Friday's meeting is at 4:15, the advisor has a parent call first.",
    ],
    related: ["Club meeting Friday at 3:30 in the club room."],
  },
  {
    id: "superseded-venue",
    kind: "superseded",
    reader: "emi",
    chats: [
      group(
        "party",
        ["emi", "aoi", "hana", "daichi"],
        [
          say(
            -60 * H,
            "aoi",
            "Class party at the karaoke place by the station, Saturday at six.",
          ),
          say(
            -20 * H,
            "aoi",
            "Update: karaoke is fully booked, the party is at the bowling alley instead. Same time.",
          ),
        ],
      ),
      quiet("emi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:emi-fuyu",
      sender: "fuyu",
      text: "...where's the party on Saturday? I'll come late.",
    },
    needed: [
      "Update: karaoke is fully booked, the party is at the bowling alley instead. Same time.",
    ],
    related: [
      "Class party at the karaoke place by the station, Saturday at six.",
    ],
  },
  {
    id: "superseded-price",
    kind: "superseded",
    reader: "chika",
    chats: [
      group(
        "stall",
        ["chika", "emi", "ben"],
        [
          say(-48 * H, "emi", "Cookies are 100 yen each at our stall!!"),
          say(
            -12 * H,
            "chika",
            "Raising the cookies to 150 yen, the butter costs more than we thought.",
          ),
        ],
      ),
      quiet("chika", "kai"),
    ],
    stimulus: {
      chat: "direct:chika-kai",
      sender: "kai",
      text: "how much are the cookies at your stall",
    },
    needed: [
      "Raising the cookies to 150 yen, the butter costs more than we thought.",
    ],
    related: ["Cookies are 100 yen each at our stall!!"],
  },
  {
    id: "superseded-pickup",
    kind: "superseded",
    reader: "daichi",
    chats: [
      direct("daichi", "hana", [
        say(
          -30 * H,
          "hana",
          "I'll pick you up at the north exit at nine for the library.",
        ),
        say(
          -4 * H,
          "hana",
          "Small change: meet me at the south exit instead, the north one is closed for repairs. Still nine.",
        ),
      ]),
      quiet("daichi", "ben"),
    ],
    stimulus: {
      chat: "direct:ben-daichi",
      sender: "ben",
      text: "where's hana meeting you? I'll walk with you",
    },
    needed: [
      "Small change: meet me at the south exit instead, the north one is closed for repairs. Still nine.",
    ],
    related: ["I'll pick you up at the north exit at nine for the library."],
  },
  {
    id: "superseded-teacher",
    kind: "superseded",
    reader: "hana",
    chats: [
      group(
        "homeroom",
        ["hana", "aoi", "kai"],
        [
          say(-55 * H, "aoi", "Mr. Oda is covering maths this week."),
          say(
            -15 * H,
            "aoi",
            "Mr. Oda is sick, Ms. Hara is covering maths now.",
          ),
        ],
      ),
      quiet("emi", "hana"),
    ],
    stimulus: {
      chat: "direct:emi-hana",
      sender: "emi",
      text: "Who's teaching maths today?? I need to hand in my sheet",
    },
    needed: ["Mr. Oda is sick, Ms. Hara is covering maths now."],
    related: ["Mr. Oda is covering maths this week."],
  },
  {
    id: "superseded-colour",
    kind: "superseded",
    reader: "fuyu",
    chats: [
      group(
        "banner",
        ["fuyu", "emi", "chika"],
        [
          say(-45 * H, "chika", "Banner background: yellow."),
          say(
            -8 * H,
            "chika",
            "Changed my mind, the banner background is teal, yellow clashes with the stage.",
          ),
        ],
      ),
      quiet("daichi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:daichi-fuyu",
      sender: "daichi",
      text: "I'm buying paint for the banner, what colour is the background?",
    },
    needed: [
      "Changed my mind, the banner background is teal, yellow clashes with the stage.",
    ],
    related: ["Banner background: yellow."],
  },
  {
    id: "superseded-count",
    kind: "superseded",
    reader: "ben",
    chats: [
      group(
        "bbq",
        ["ben", "kai", "emi", "daichi"],
        [
          say(-50 * H, "emi", "BBQ headcount: 8 people!!"),
          say(
            -18 * H,
            "emi",
            "Headcount update: 11 now, Hana's cousins are coming!!",
          ),
        ],
      ),
      quiet("ben", "hana"),
    ],
    stimulus: {
      chat: "direct:ben-hana",
      sender: "hana",
      text: "How many people for the BBQ? I'm buying the skewers.",
    },
    needed: ["Headcount update: 11 now, Hana's cousins are coming!!"],
    related: ["BBQ headcount: 8 people!!"],
  },
  {
    id: "superseded-time",
    kind: "superseded",
    reader: "emi",
    chats: [
      direct("emi", "kai", [
        say(-40 * H, "kai", "movie's at 7 on sunday"),
        say(-9 * H, "kai", "they moved the screening to 8:30. same cinema"),
      ]),
      quiet("emi", "hana"),
    ],
    stimulus: {
      chat: "direct:emi-hana",
      sender: "hana",
      text: "What time is the movie with Kai on Sunday? I might join.",
    },
    needed: ["they moved the screening to 8:30. same cinema"],
    related: ["movie's at 7 on sunday"],
  },
  {
    id: "superseded-room",
    kind: "superseded",
    reader: "daichi",
    chats: [
      group(
        "exam-info",
        ["daichi", "aoi", "ben"],
        [
          say(-52 * H, "aoi", "The English exam is in room 101."),
          say(
            -7 * H,
            "aoi",
            "English exam moved to room 305, 101 has a broken heater.",
          ),
        ],
      ),
      quiet("daichi", "fuyu"),
    ],
    stimulus: {
      chat: "direct:daichi-fuyu",
      sender: "fuyu",
      text: "...which room is the english exam in?",
    },
    needed: ["English exam moved to room 305, 101 has a broken heater."],
    related: ["The English exam is in room 101."],
  },
];

const whoSaid: Scenario[] = [
  {
    id: "who-drain",
    kind: "who-said",
    reader: "chika",
    chats: [
      huddle(
        "courtyard-drain",
        ["chika", "ben", "kai", "hana"],
        [
          say(
            -30 * H,
            "ben",
            "the courtyard drain is blocked again, it's a lake out there",
          ),
          say(-30 * H + 1, "hana", "Someone should tell the janitor."),
          say(
            -30 * H + 2,
            "kai",
            "it's leaves. I can clear it with the long hook from the shed, ten minutes",
          ),
          say(-30 * H + 3, "chika", "Do it before it rains again."),
        ],
      ),
      quiet("chika", "emi"),
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "emi",
      text: "The courtyard is flooding!! What did Kai say about fixing it?",
    },
    needed: [
      "it's leaves. I can clear it with the long hook from the shed, ten minutes",
    ],
  },
  {
    id: "who-opinion",
    kind: "who-said",
    reader: "aoi",
    chats: [
      group(
        "poster-vote",
        ["aoi", "emi", "fuyu", "daichi"],
        [
          say(-40 * H, "emi", "The pink poster is the BEST, it pops!!"),
          say(
            -40 * H + 2,
            "fuyu",
            "...I like the grey one. it's calm, and the letters are easier to read.",
          ),
          say(-40 * H + 3, "daichi", "pink pops"),
        ],
      ),
      quiet("aoi", "chika"),
    ],
    stimulus: {
      chat: "direct:aoi-chika",
      sender: "chika",
      text: "What did Fuyu think about the posters? She never says anything in meetings.",
    },
    needed: [
      "...I like the grey one. it's calm, and the letters are easier to read.",
    ],
  },
  {
    id: "who-excuse",
    kind: "who-said",
    reader: "hana",
    chats: [
      group(
        "cleanup",
        ["hana", "ben", "daichi", "kai"],
        [
          say(-25 * H, "ben", "can't come to cleanup saturday, family thing"),
          say(
            -25 * H + 2,
            "daichi",
            "I have a dentist appointment at ten, I can come after twelve",
          ),
          say(-25 * H + 3, "kai", "I'll be there"),
        ],
      ),
      quiet("chika", "hana"),
    ],
    stimulus: {
      chat: "direct:chika-hana",
      sender: "chika",
      text: "Is Daichi coming to the cleanup? He mumbled something to me.",
    },
    needed: ["I have a dentist appointment at ten, I can come after twelve"],
  },
  {
    id: "who-advice",
    kind: "who-said",
    reader: "daichi",
    chats: [
      group(
        "exam-tips",
        ["daichi", "aoi", "hana", "ben"],
        [
          say(-45 * H, "ben", "just cram the night before, works every time"),
          say(
            -45 * H + 2,
            "aoi",
            "Do one practice paper a day for a week and mark it honestly. That's all.",
          ),
          say(-45 * H + 3, "hana", "Flashcards on the bus."),
        ],
      ),
      quiet("daichi", "emi"),
    ],
    stimulus: {
      chat: "direct:daichi-emi",
      sender: "emi",
      text: "What was Aoi's study tip? Hers always work",
    },
    needed: [
      "Do one practice paper a day for a week and mark it honestly. That's all.",
    ],
  },
  {
    id: "who-recommend",
    kind: "who-said",
    reader: "ben",
    chats: [
      huddle(
        "ramen",
        ["ben", "emi", "kai", "fuyu"],
        [
          say(-35 * H, "emi", "The ramen place by the river is the best!!"),
          say(
            -35 * H + 1,
            "kai",
            "the one behind the station. thick noodles. better",
          ),
          say(-35 * H + 2, "fuyu", "...the river one has a cat."),
        ],
      ),
      quiet("ben", "daichi"),
    ],
    stimulus: {
      chat: "direct:ben-daichi",
      sender: "daichi",
      text: "which ramen place did Kai say was good? he never recommends anything",
    },
    needed: ["the one behind the station. thick noodles. better"],
  },
  {
    id: "who-promise",
    kind: "who-said",
    reader: "emi",
    chats: [
      group(
        "decor",
        ["emi", "aoi", "ben", "hana"],
        [
          say(-28 * H, "aoi", "I'll bring the paper lanterns."),
          say(
            -28 * H + 1,
            "ben",
            "I'll bring the fairy lights and the extension cord",
          ),
          say(-28 * H + 2, "hana", "I'll bring tape and scissors."),
        ],
      ),
      quiet("chika", "emi"),
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "chika",
      text: "What did Ben say he'd bring for the decorations?",
    },
    needed: ["I'll bring the fairy lights and the extension cord"],
  },
  {
    id: "who-complaint",
    kind: "who-said",
    reader: "fuyu",
    chats: [
      group(
        "art-club",
        ["fuyu", "emi", "chika", "aoi"],
        [
          say(-50 * H, "emi", "The art room is SO cold."),
          say(
            -50 * H + 2,
            "chika",
            "The real problem is the sink, it leaks onto the paper shelf every night.",
          ),
          say(-50 * H + 3, "aoi", "And the lights flicker."),
        ],
      ),
      quiet("fuyu", "hana"),
    ],
    stimulus: {
      chat: "direct:fuyu-hana",
      sender: "hana",
      text: "Chika said something was wrong in the art room, what was it?",
    },
    needed: [
      "The real problem is the sink, it leaks onto the paper shelf every night.",
    ],
  },
  {
    id: "who-direction",
    kind: "who-said",
    reader: "kai",
    chats: [
      huddle(
        "crossroads",
        ["kai", "ben", "hana", "daichi"],
        [
          say(-20 * H, "ben", "the shop is left after the bridge"),
          say(
            -20 * H + 1,
            "hana",
            "No, it's right after the bridge, past the post office. I was there last week.",
          ),
          say(-20 * H + 2, "daichi", "I always get lost there"),
        ],
      ),
      quiet("chika", "kai"),
    ],
    stimulus: {
      chat: "direct:chika-kai",
      sender: "chika",
      text: "Which way did Hana say the shop was? I trust her more than Ben.",
    },
    needed: [
      "No, it's right after the bridge, past the post office. I was there last week.",
    ],
  },
  {
    id: "who-joke",
    kind: "who-said",
    reader: "aoi",
    chats: [
      huddle(
        "lunch-roof",
        ["aoi", "daichi", "emi", "kai"],
        [
          say(
            -22 * H,
            "emi",
            "Why did the teacher wear sunglasses? Because her students were so bright!!",
          ),
          say(
            -22 * H + 1,
            "kai",
            "what do you call a sleeping bull. a bulldozer",
          ),
          face(-22 * H + 2, "daichi", "crying laughing", "STOP"),
        ],
      ),
      quiet("aoi", "ben"),
    ],
    stimulus: {
      chat: "direct:aoi-ben",
      sender: "ben",
      text: "Daichi says Kai told a joke so bad he cried. What was it?",
    },
    needed: ["what do you call a sleeping bull. a bulldozer"],
  },
  {
    id: "who-plan",
    kind: "who-said",
    reader: "hana",
    chats: [
      group(
        "weekend-plan",
        ["hana", "emi", "fuyu", "aoi"],
        [
          say(-33 * H, "emi", "Mall on Saturday!!"),
          say(
            -33 * H + 1,
            "fuyu",
            "...the botanical garden opens its night walk on Saturday. I'd like to go there.",
          ),
          say(-33 * H + 2, "aoi", "I'm free either way."),
        ],
      ),
      quiet("chika", "hana"),
    ],
    stimulus: {
      chat: "direct:chika-hana",
      sender: "chika",
      text: "What did Fuyu want to do this weekend? I'll come if it's quiet.",
    },
    needed: [
      "...the botanical garden opens its night walk on Saturday. I'd like to go there.",
    ],
  },
];

const old: Scenario[] = [
  {
    id: "old-locker",
    kind: "old",
    reader: "aoi",
    chats: [
      quiet("aoi", "chika"),
      group(
        "lockers",
        ["aoi", "chika"],
        [
          say(
            -9 * D,
            "chika",
            "Your new locker is 118, combination 5-2-8. Don't lose the slip.",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:aoi-chika",
      sender: "chika",
      text: "Do you remember your locker number?",
    },
    query: "my locker number and combination",
    needed: ["Your new locker is 118, combination 5-2-8. Don't lose the slip."],
  },
  {
    id: "old-birthday",
    kind: "old",
    reader: "ben",
    chats: [
      quiet("ben", "emi"),
      group(
        "birthdays",
        ["ben", "emi", "daichi"],
        [
          say(
            -12 * D,
            "emi",
            "Daichi's birthday is the 3rd of next month!! He wants a book about deep sea creatures!!",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:ben-emi",
      sender: "emi",
      text: "Shopping for Daichi's present today?",
    },
    query: "what Daichi wants for his birthday",
    needed: [
      "Daichi's birthday is the 3rd of next month!! He wants a book about deep sea creatures!!",
    ],
  },
  {
    id: "old-recipe",
    kind: "old",
    reader: "fuyu",
    chats: [
      quiet("fuyu", "hana"),
      group(
        "recipes",
        ["fuyu", "hana"],
        [
          say(
            -8 * D,
            "hana",
            "Miso soup the way my aunt makes it: dashi first, then tofu, miso last off the heat, never boil it.",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:fuyu-hana",
      sender: "hana",
      text: "Making soup tonight?",
    },
    query: "how to make miso soup without boiling it",
    needed: [
      "Miso soup the way my aunt makes it: dashi first, then tofu, miso last off the heat, never boil it.",
    ],
  },
  {
    id: "old-debt",
    kind: "old",
    reader: "kai",
    chats: [
      quiet("ben", "kai"),
      group(
        "game-swap",
        ["ben", "kai"],
        [
          say(
            -10 * D,
            "ben",
            "you owe me 1,200 for the game cartridge, pay me whenever",
          ),
        ],
      ),
    ],
    stimulus: { chat: "direct:ben-kai", sender: "ben", text: "hey" },
    query: "how much I owe Ben",
    needed: ["you owe me 1,200 for the game cartridge, pay me whenever"],
  },
  {
    id: "old-advice",
    kind: "old",
    reader: "daichi",
    chats: [
      quiet("aoi", "daichi"),
      group(
        "exam-nerves",
        ["aoi", "daichi"],
        [
          say(
            -15 * D,
            "aoi",
            "When you panic in a test, skip to the question you know best, then come back. It works.",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "aoi",
      text: "Good luck today!",
    },
    query: "what Aoi said to do when I panic in a test",
    needed: [
      "When you panic in a test, skip to the question you know best, then come back. It works.",
    ],
  },
  {
    id: "old-plant",
    kind: "old",
    reader: "emi",
    chats: [
      quiet("emi", "fuyu"),
      group(
        "plants",
        ["emi", "fuyu"],
        [
          say(
            -7 * D,
            "fuyu",
            "...water the fern only when the top of the soil is dry. once a week, maybe less.",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:emi-fuyu",
      sender: "fuyu",
      text: "...how's the fern?",
    },
    query: "how often to water the fern",
    needed: [
      "...water the fern only when the top of the soil is dry. once a week, maybe less.",
    ],
  },
  {
    id: "old-shop",
    kind: "old",
    reader: "chika",
    chats: [
      quiet("chika", "hana"),
      group(
        "errands",
        ["chika", "kai", "hana"],
        [
          say(
            -11 * D,
            "kai",
            "the stationery shop with cheap ink is behind the post office. owner is grumpy but fair",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:chika-hana",
      sender: "hana",
      text: "We're out of printer ink again.",
    },
    query: "where the cheap ink shop is",
    needed: [
      "the stationery shop with cheap ink is behind the post office. owner is grumpy but fair",
    ],
  },
  {
    id: "old-song",
    kind: "old",
    reader: "hana",
    chats: [
      quiet("emi", "hana"),
      group(
        "ferris-wheel",
        ["emi", "hana"],
        [
          say(
            -20 * D,
            "emi",
            "The song from the ferris wheel night is called 'Paper Moon Highway'!! Listen to it!!",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:emi-hana",
      sender: "emi",
      text: "Remember the ferris wheel?? 🎡",
    },
    query: "the name of the song from the ferris wheel night",
    needed: [
      "The song from the ferris wheel night is called 'Paper Moon Highway'!! Listen to it!!",
    ],
  },
  {
    id: "old-promise",
    kind: "old",
    reader: "ben",
    chats: [
      quiet("ben", "chika"),
      group(
        "open-day",
        ["ben", "chika"],
        [
          say(
            -14 * D,
            "ben",
            "I promise I'll fix the club projector before the open day, cross my heart",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:ben-chika",
      sender: "chika",
      text: "Open day is next week.",
    },
    query: "what I promised Chika before the open day",
    needed: [
      "I promise I'll fix the club projector before the open day, cross my heart",
    ],
  },
  {
    id: "old-size",
    kind: "old",
    reader: "aoi",
    chats: [
      quiet("aoi", "daichi"),
      group(
        "sneakers",
        ["aoi", "daichi"],
        [
          say(
            -9 * D,
            "daichi",
            "my shoe size is 26.5 if you see the white sneakers on sale. thank you thank you",
          ),
        ],
      ),
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "daichi",
      text: "did you see any sales?",
    },
    query: "Daichi's shoe size",
    needed: [
      "my shoe size is 26.5 if you see the white sneakers on sale. thank you thank you",
    ],
  },
];

/** The busy week first: each scenario's own chats come after. */
const withBusy = (scenario: Scenario): Scenario => ({
  ...scenario,
  chats: [...BUSY, ...scenario.chats],
});

export const HELD_OUT: readonly Scenario[] = [
  ...far,
  ...vague,
  ...speaker,
  ...elsewhere,
  ...sameChatKind,
  ...crowded,
  ...superseded,
  ...whoSaid,
  ...old,
].map(withBusy);
