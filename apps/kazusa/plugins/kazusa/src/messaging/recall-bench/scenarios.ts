/**
 * The engineered recall benchmark (chat-context-migration.md §4): moments
 * written so what a reply needs is known, one kind of memory each, over a
 * shared background of everyday chats that only distract.
 *
 * Times are sim minutes before the moment the stimulus arrives (minute 0).
 * Every line is read by everyone who hears it. A huddle's audience is its
 * members present at the minute (`joins`, `leaves`).
 */

export type Kind =
  /** The conversation going on: what the latest line continues. */
  | "continuity"
  /** A promise or request made hours or days ago, asked after by text. */
  | "promise"
  /** Told in one chat, asked about in another. */
  | "cross-chat"
  /** Asked by who said it, not what. */
  | "names"
  /** Asked in other words than were said. */
  | "paraphrase"
  /** Said in Japanese, which keywords don't split. */
  | "japanese"
  /** Joined a huddle late: only what they heard may come back. */
  | "late-joiner"
  /** An older scene on the same subject competes with the one that matters. */
  | "distractor";

/** `[minute, sender, text]`. */
export type Line = readonly [number, string, string];

export interface Chat {
  /** A chat id: `huddle:…`, `direct:…` or `group:…`. */
  readonly id: string;
  readonly members: readonly string[];
  readonly lines: readonly Line[];
  /** Member → the minute they walked up (a huddle). */
  readonly joins?: Readonly<Record<string, number>>;
  /** Member → the minute they walked away. */
  readonly leaves?: Readonly<Record<string, number>>;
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
}

export const NAMES: Readonly<Record<string, string>> = {
  aoi: "Aoi",
  ben: "Ben",
  chika: "Chika",
  daichi: "Daichi",
  emi: "Emi",
  fuyu: "Fuyu",
};

const H = 60;
const D = 24 * H;

/**
 * Everyday chats every scenario carries: the reader's other days, nothing a
 * scenario's reply needs.
 */
export const BACKGROUND: readonly Chat[] = [
  {
    id: "group:club",
    members: ["aoi", "ben", "chika", "daichi", "emi"],
    lines: [
      [
        -2 * D - 300,
        "chika",
        "Club room is unlocked, whoever gets there first please open the windows, it smells like old paint.",
      ],
      [
        -2 * D - 296,
        "ben",
        "On it. Also somebody left three umbrellas here, are any of them yours?",
      ],
      [
        -2 * D - 290,
        "aoi",
        "The green one is mine, leave it by the door and I will grab it after class.",
      ],
      [
        -2 * D - 280,
        "daichi",
        "Reminder that the printer is out of toner again, we need to ask the office for a new cartridge.",
      ],
      [
        -2 * D - 270,
        "emi",
        "I asked yesterday, they said Thursday at the earliest. Print at the library until then.",
      ],
      [
        -D - 400,
        "chika",
        "Does anyone have the attendance sheet from Monday? The advisor wants it signed.",
      ],
      [
        -D - 395,
        "aoi",
        "It is in the blue folder on the shelf, second from the top.",
      ],
      [
        -D - 390,
        "chika",
        "Found it, thanks. Signing it now and sliding it under her door.",
      ],
      [
        -D - 200,
        "ben",
        "Movie night poll: horror or the space documentary? Vote with an emoji.",
      ],
      [
        -D - 190,
        "daichi",
        "Space documentary, horror gives me nightmares for a week.",
      ],
      [-D - 185, "emi", "Horror, obviously. We can hold Daichi's hand."],
      [
        -D - 180,
        "ben",
        "Tie again. We will flip a coin on Friday like last time.",
      ],
      [
        -500,
        "chika",
        "The vending machine on the second floor finally takes cards. Small victories.",
      ],
      [
        -495,
        "daichi",
        "Does it still eat coins though? It took two of mine last week.",
      ],
      [-490, "chika", "It ate one of mine this morning, so yes, card only."],
    ],
  },
  {
    id: "direct:aoi-emi",
    members: ["aoi", "emi"],
    lines: [
      [
        -2 * D - 100,
        "emi",
        "Did you finish the reading for history? I fell asleep on page twelve.",
      ],
      [
        -2 * D - 95,
        "aoi",
        "Barely. The chapter on the trade routes is long but the maps help.",
      ],
      [
        -2 * D - 90,
        "emi",
        "I will look at the maps then. Pretending I read the rest.",
      ],
      [
        -D - 50,
        "emi",
        "My cat knocked my phone into the sink this morning. It survived, the cat is unrepentant.",
      ],
      [
        -D - 45,
        "aoi",
        "Rice bag, overnight. And maybe keep the phone off the counter.",
      ],
      [-D - 40, "emi", "The counter is the cat's kingdom, I just live there."],
      [
        -300,
        "emi",
        "Lunch tomorrow? The noodle place near the station reopened.",
      ],
      [-295, "aoi", "Yes please, the ramen there is the best in town."],
    ],
  },
  {
    id: "huddle:kitchen",
    members: ["aoi", "daichi", "fuyu"],
    lines: [
      [
        -D - 700,
        "fuyu",
        "Whose turn is it to clean the fridge? Something in the back has developed opinions.",
      ],
      [
        -D - 698,
        "daichi",
        "Not mine, I did it last month. The chart on the door says Aoi.",
      ],
      [
        -D - 696,
        "aoi",
        "Fine, Saturday morning. Nobody touch the mystery container until then.",
      ],
      [-D - 694, "fuyu", "Nobody was planning to, trust me."],
      [
        -D - 690,
        "daichi",
        "Also the kettle makes a weird clicking noise now, I think the switch is going.",
      ],
      [-D - 688, "fuyu", "It has done that for a year. It is a feature."],
      [
        -600,
        "daichi",
        "I made too much curry, help yourselves, it is in the big pot on the stove.",
      ],
      [-598, "aoi", "You are a hero. Is it the spicy one or the mild one?"],
      [
        -596,
        "daichi",
        "Mild, with extra carrots. The spicy one was a war crime last time.",
      ],
      [
        -594,
        "fuyu",
        "I liked the spicy one. My eyebrows grew back eventually.",
      ],
    ],
  },
];

/** A long huddle: planning the festival stall, beat by beat. */
const STALL: Chat = {
  id: "huddle:stall",
  members: ["aoi", "ben", "chika"],
  lines: [
    [
      -40,
      "chika",
      "Okay, festival stall. We have the corner spot by the gate, which is great for foot traffic and terrible for wind.",
    ],
    [
      -39,
      "ben",
      "Wind matters if we do anything with paper. Last year the flyers ended up in the pond within an hour.",
    ],
    [
      -39,
      "aoi",
      "Then no flyers. We paint the menu on a board and nail it to the frame so it cannot fly anywhere.",
    ],
    [
      -38,
      "chika",
      "Board menu, agreed. What are we actually selling? I vote for something we can make ahead.",
    ],
    [
      -37,
      "ben",
      "Taiyaki. My aunt has the iron molds and she said we can borrow them if we return them clean.",
    ],
    [
      -37,
      "aoi",
      "Taiyaki needs a burner though, and the festival rules say only one gas burner per stall.",
    ],
    [
      -36,
      "chika",
      "One burner is enough if we do two molds at a time. Red bean and custard, nothing fancier.",
    ],
    [
      -35,
      "ben",
      "Custard sells better, red bean is for grandparents. Maybe two thirds custard?",
    ],
    [
      -35,
      "aoi",
      "Fine, two thirds custard. Who handles the batter? It has to rest overnight in a fridge.",
    ],
    [
      -34,
      "chika",
      "The club fridge, if somebody finally cleans out whatever is living in the back of it.",
    ],
    [-33, "ben", "Not it. Aoi is on the chart for the fridge anyway."],
    [
      -32,
      "aoi",
      "I know, I know. Saturday morning, before the batter goes in. Moving on.",
    ],
    [
      -31,
      "chika",
      "Money. The school gives us a float of five thousand yen and wants receipts for everything.",
    ],
    [
      -30,
      "ben",
      "I will keep the receipts in the cash box, in an envelope, not loose like last year.",
    ],
    [
      -29,
      "aoi",
      "And we count the float twice, once when we open and once when we close, with two people.",
    ],
    [
      -28,
      "chika",
      "Two people counting. Ben and me at opening, Aoi and me at closing, since I hold the key.",
    ],
    [
      -27,
      "ben",
      "What about prices? Two hundred yen each, or three for five hundred?",
    ],
    [
      -26,
      "aoi",
      "Three for five hundred makes change annoying. Flat two hundred, and a sign that says it.",
    ],
    [
      -25,
      "chika",
      "Flat two hundred. I will paint that on the board under the menu, big enough to read from the gate.",
    ],
    [
      -24,
      "ben",
      "Shifts. The festival runs ten to six, nobody can stand at a burner for eight hours.",
    ],
    [
      -23,
      "aoi",
      "Two hour shifts, two people each. Someone fries, someone takes money, then swap.",
    ],
    [
      -22,
      "chika",
      "I can do ten to twelve and two to four. I have the choir thing at noon.",
    ],
    [
      -21,
      "ben",
      "I take twelve to two and four to six then. I am useless before ten anyway.",
    ],
    [
      -20,
      "aoi",
      "So I am the second person on every shift? That is eight hours, absolutely not.",
    ],
    [
      -19,
      "chika",
      "We ask Daichi to cover the afternoon. He owes us for the curry incident.",
    ],
    [
      -18,
      "ben",
      "Daichi from two to six with Aoi taking ten to two. Everyone gets a break.",
    ],
    [
      -17,
      "aoi",
      "Better. I will ask Daichi tonight, he usually says yes if you bring snacks.",
    ],
    [
      -16,
      "chika",
      "Decorations. Lanterns along the frame, the paper ones from the storage room.",
    ],
    [
      -15,
      "ben",
      "Paper lanterns in the windy corner? We just agreed paper flies into the pond.",
    ],
    [
      -14,
      "chika",
      "Fabric ones then. My grandmother has a box of fabric lanterns she never uses.",
    ],
    [
      -13,
      "aoi",
      "Fabric lanterns, tied at both ends. And a tarp in case it rains, the forecast says maybe.",
    ],
    [
      -12,
      "ben",
      "I have a blue tarp in the garage, I can bring it with bungee cords.",
    ],
    [
      -11,
      "chika",
      "Last thing: the health form. Anyone serving food needs to sign it and wash hands at the station.",
    ],
    [
      -10,
      "aoi",
      "I will print the health forms at the library, since the club printer is still dead.",
    ],
    [-9, "ben", "Make four copies, Daichi has to sign one too."],
    [
      -8,
      "chika",
      "Great. So the list is board menu, molds from Ben's aunt, batter Saturday, float and receipts, shifts, lanterns, tarp, forms.",
    ],
    [
      -7,
      "aoi",
      "And somebody tells the advisor we picked taiyaki before Friday, she asked twice already.",
    ],
    [
      -6,
      "ben",
      "I will tell her tomorrow morning, I have her class first period.",
    ],
    [
      -5,
      "chika",
      "Then we are done. I am writing it all on the whiteboard so nobody can claim they forgot.",
    ],
  ],
};

/** A long text thread: moving the club's room, last afternoon. */
const MOVE: Chat = {
  id: "group:move",
  members: ["aoi", "daichi", "emi", "fuyu"],
  lines: [
    [
      -180,
      "daichi",
      "The office confirmed it, we are moving from room 3B to the old music room in the east wing.",
    ],
    [
      -178,
      "emi",
      "The music room has a piano nobody can move. We are going to work around a piano?",
    ],
    [
      -177,
      "fuyu",
      "The piano stays, they said. We get the room as is, piano included, from next Monday.",
    ],
    [
      -175,
      "aoi",
      "Fine, the piano can be a shelf. What do we need to carry over from 3B?",
    ],
    [
      -173,
      "daichi",
      "The two bookcases, the cabinet with the costumes, the sewing machine and the twelve chairs.",
    ],
    [
      -171,
      "emi",
      "The chairs are the school's, we leave them. The music room has its own stools.",
    ],
    [
      -170,
      "fuyu",
      "Stools without backs for three hour meetings. My spine is already filing a complaint.",
    ],
    [
      -168,
      "aoi",
      "We bring the four good chairs that are ours, the ones with cushions, and leave the rest.",
    ],
    [
      -166,
      "daichi",
      "The cabinet is the problem. It is solid oak and it took four people to get it up the stairs.",
    ],
    [
      -164,
      "emi",
      "The east wing has a freight elevator. We book it through the janitor, Mr Sato.",
    ],
    [
      -162,
      "fuyu",
      "Mr Sato only takes bookings in person, between seven and eight in the morning.",
    ],
    [
      -160,
      "aoi",
      "I will go tomorrow at seven thirty and book the elevator for Saturday afternoon.",
    ],
    [
      -158,
      "daichi",
      "Saturday afternoon works. I can borrow my brother's dolly for the cabinet.",
    ],
    [
      -156,
      "emi",
      "The costumes have to come out of the cabinet first, or the doors swing open on the stairs.",
    ],
    [
      -154,
      "fuyu",
      "I have six big laundry bags, we can pack the costumes in those by character.",
    ],
    [
      -152,
      "aoi",
      "By character, and label each bag. Last time the king's cloak ended up with the pirate hats.",
    ],
    [
      -150,
      "daichi",
      "Who keeps the key to the new room? The office gives out only one.",
    ],
    [-148, "emi", "Fuyu, since you are always first in the morning anyway."],
    [
      -146,
      "fuyu",
      "Okay, I keep the key. If you need it after five, text me before I leave.",
    ],
    [
      -144,
      "aoi",
      "And the sewing machine travels in a car, not the dolly, it cannot take the bumps.",
    ],
    [
      -142,
      "daichi",
      "My mother can drive it over on Saturday at three if somebody meets her at the gate.",
    ],
    [
      -140,
      "emi",
      "I will meet her at the gate at three. I know which car it is.",
    ],
    [
      -138,
      "fuyu",
      "Then the plan is: Aoi books the elevator, Daichi brings the dolly, I pack costumes, Emi meets the car.",
    ],
    [
      -136,
      "aoi",
      "And everyone shows up at one on Saturday in clothes they can get dusty.",
    ],
  ],
};

export const SCENARIOS: readonly Scenario[] = [
  // Continuity: the latest line picks up a beat of a long scene.
  {
    id: "stall-shifts",
    kind: "continuity",
    reader: "aoi",
    chats: [{ ...STALL, lines: [...STALL.lines] }],
    stimulus: {
      chat: "huddle:stall",
      sender: "chika",
      text: "Wait, Aoi, did you already ask Daichi about the afternoon? If he says no we have to redo the whole rota.",
    },
    needed: [
      "We ask Daichi to cover the afternoon. He owes us for the curry incident.",
      "Daichi from two to six with Aoi taking ten to two. Everyone gets a break.",
      "Better. I will ask Daichi tonight, he usually says yes if you bring snacks.",
    ],
    related: [
      "Shifts. The festival runs ten to six, nobody can stand at a burner for eight hours.",
      "Two hour shifts, two people each. Someone fries, someone takes money, then swap.",
      "I can do ten to twelve and two to four. I have the choir thing at noon.",
      "I take twelve to two and four to six then. I am useless before ten anyway.",
      "So I am the second person on every shift? That is eight hours, absolutely not.",
    ],
  },
  {
    id: "stall-latest",
    kind: "continuity",
    reader: "ben",
    chats: [{ ...STALL, lines: [...STALL.lines] }],
    stimulus: {
      chat: "huddle:stall",
      sender: "aoi",
      text: "Ben, when you see her tomorrow, also ask whether the stall can have two burners after all.",
    },
    needed: [
      "And somebody tells the advisor we picked taiyaki before Friday, she asked twice already.",
      "I will tell her tomorrow morning, I have her class first period.",
      "Taiyaki needs a burner though, and the festival rules say only one gas burner per stall.",
    ],
    related: [
      "One burner is enough if we do two molds at a time. Red bean and custard, nothing fancier.",
    ],
  },
  {
    id: "move-cabinet",
    kind: "continuity",
    reader: "emi",
    chats: [{ ...MOVE, lines: [...MOVE.lines] }],
    stimulus: {
      chat: "group:move",
      sender: "aoi",
      text: "Booked! Mr Sato says the elevator is ours from one to five on Saturday. Is the dolly still happening?",
    },
    needed: [
      "Saturday afternoon works. I can borrow my brother's dolly for the cabinet.",
      "I will go tomorrow at seven thirty and book the elevator for Saturday afternoon.",
    ],
    related: [
      "The cabinet is the problem. It is solid oak and it took four people to get it up the stairs.",
      "The east wing has a freight elevator. We book it through the janitor, Mr Sato.",
    ],
  },
  {
    id: "move-key",
    kind: "continuity",
    reader: "daichi",
    chats: [{ ...MOVE, lines: [...MOVE.lines] }],
    stimulus: {
      chat: "group:move",
      sender: "emi",
      text: "I am staying late on Monday to set up the stools, around six. Can I get into the room then?",
    },
    needed: [
      "Okay, I keep the key. If you need it after five, text me before I leave.",
      "Fuyu, since you are always first in the morning anyway.",
    ],
    related: [
      "Who keeps the key to the new room? The office gives out only one.",
    ],
  },

  // A promise or request, long before, asked after by text.
  {
    id: "promise-notes",
    kind: "promise",
    reader: "aoi",
    chats: [
      {
        id: "direct:aoi-fuyu",
        members: ["aoi", "fuyu"],
        lines: [
          [
            -2 * D - 30,
            "fuyu",
            "I missed the physics lecture because of the dentist, could you lend me your notes on Thursday?",
          ],
          [
            -2 * D - 28,
            "aoi",
            "Sure, I will bring my physics notebook on Thursday, the one with the yellow cover.",
          ],
          [
            -2 * D - 27,
            "fuyu",
            "You are a lifesaver. I will return it Friday, promise.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "direct:aoi-fuyu",
      sender: "fuyu",
      text: "Morning! Is today still okay for the thing we talked about?",
    },
    needed: [
      "I missed the physics lecture because of the dentist, could you lend me your notes on Thursday?",
      "Sure, I will bring my physics notebook on Thursday, the one with the yellow cover.",
    ],
  },
  {
    id: "promise-money",
    kind: "promise",
    reader: "ben",
    chats: [
      {
        id: "direct:ben-daichi",
        members: ["ben", "daichi"],
        lines: [
          [
            -30 * H,
            "daichi",
            "Can you spot me a thousand yen for the concert ticket? I get paid on the fifteenth.",
          ],
          [
            -30 * H + 2,
            "ben",
            "Sure, sent. Pay me back after the fifteenth, no rush.",
          ],
          [
            -30 * H + 3,
            "daichi",
            "Thank you! First thing after payday, I swear.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "direct:ben-daichi",
      sender: "daichi",
      text: "Payday came through! What do I owe you again, I lost track.",
    },
    needed: [
      "Can you spot me a thousand yen for the concert ticket? I get paid on the fifteenth.",
      "Sure, sent. Pay me back after the fifteenth, no rush.",
    ],
  },
  {
    id: "promise-feed-cat",
    kind: "promise",
    reader: "chika",
    chats: [
      {
        id: "direct:chika-emi",
        members: ["chika", "emi"],
        lines: [
          [
            -50 * H,
            "emi",
            "I am away this weekend for my cousin's wedding. Could you feed my cat Saturday and Sunday evening?",
          ],
          [
            -50 * H + 3,
            "chika",
            "Of course. Spare key under the plant pot as usual?",
          ],
          [
            -50 * H + 4,
            "emi",
            "Under the plant pot. Half a can each evening, and she will lie about having eaten.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "direct:chika-emi",
      sender: "emi",
      text: "Just checking you are still good for this evening, the train back is delayed.",
    },
    needed: [
      "I am away this weekend for my cousin's wedding. Could you feed my cat Saturday and Sunday evening?",
      "Under the plant pot. Half a can each evening, and she will lie about having eaten.",
    ],
    related: ["Of course. Spare key under the plant pot as usual?"],
  },

  // Told in one chat, asked in another.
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
            "Did you hear? The chemistry exam moved from Tuesday to Thursday, the lab is being repainted.",
          ],
          [
            -5 * H + 1,
            "aoi",
            "Thursday is better, I need the extra days for the organic chapter.",
          ],
        ],
      },
      {
        id: "direct:aoi-daichi",
        members: ["aoi", "daichi"],
        lines: [[-3 * D, "daichi", "See you in chemistry."]],
      },
    ],
    stimulus: {
      chat: "direct:aoi-daichi",
      sender: "daichi",
      text: "Panic question: is our chem test still on Tuesday? I have not started studying.",
    },
    needed: [
      "Did you hear? The chemistry exam moved from Tuesday to Thursday, the lab is being repainted.",
    ],
  },
  {
    id: "cross-allergy",
    kind: "cross-chat",
    reader: "fuyu",
    chats: [
      {
        id: "group:dinner",
        members: ["fuyu", "ben", "emi"],
        lines: [
          [
            -20 * H,
            "emi",
            "Heads up for the party food: Ben is seriously allergic to peanuts, not just a little.",
          ],
          [
            -20 * H + 2,
            "ben",
            "Yes, the hospital kind of allergic. Sesame is fine though.",
          ],
        ],
      },
      {
        id: "direct:fuyu-chika",
        members: ["fuyu", "chika"],
        lines: [
          [
            -4 * D,
            "chika",
            "Party at my place on Sunday, you are cooking with me.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "direct:fuyu-chika",
      sender: "chika",
      text: "I am thinking satay skewers with that thick sauce for Sunday. Good idea or bad idea?",
    },
    needed: [
      "Heads up for the party food: Ben is seriously allergic to peanuts, not just a little.",
      "Yes, the hospital kind of allergic. Sesame is fine though.",
    ],
  },
  {
    id: "cross-password",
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
            "The new wifi in the lab is called Lab-Guest and the password is printed on the router, under the sticker.",
          ],
          [
            -9 * H + 1,
            "daichi",
            "Under the sticker, got it. Why do they hide it there?",
          ],
          [
            -9 * H + 2,
            "fuyu",
            "Because the old one was written on the whiteboard and the whole school used it.",
          ],
        ],
      },
      {
        id: "direct:daichi-emi",
        members: ["daichi", "emi"],
        lines: [[-6 * D, "emi", "Hi, it is Emi from the art club."]],
      },
    ],
    stimulus: {
      chat: "direct:daichi-emi",
      sender: "emi",
      text: "I am in the lab and my laptop will not connect to anything. Do you know how to get online here?",
    },
    needed: [
      "The new wifi in the lab is called Lab-Guest and the password is printed on the router, under the sticker.",
    ],
    related: ["Under the sticker, got it. Why do they hide it there?"],
  },

  // Asked by who said it.
  {
    id: "names-trip",
    kind: "names",
    reader: "emi",
    chats: [
      {
        id: "group:trip",
        members: ["emi", "ben", "chika", "fuyu"],
        lines: [
          [
            -14 * H,
            "ben",
            "For the hiking trip I can only do the Saturday, Sunday I am working at the shop.",
          ],
          [
            -14 * H + 1,
            "chika",
            "Saturday works for me too, I will bring the big thermos.",
          ],
          [
            -14 * H + 2,
            "fuyu",
            "I am out, my knee is still bad from the volleyball game.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "group:trip",
      sender: "chika",
      text: "Emi, what did Ben say about the weekend, is he coming both days?",
    },
    needed: [
      "For the hiking trip I can only do the Saturday, Sunday I am working at the shop.",
    ],
    related: [
      "Saturday works for me too, I will bring the big thermos.",
      "I am out, my knee is still bad from the volleyball game.",
    ],
  },
  {
    id: "names-fuyu-opinion",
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
            "Honestly the new drama club director is great, she actually listens when you suggest something.",
          ],
          [-26 * H + 1, "daichi", "She cut my monologue in half though."],
          [-26 * H + 2, "fuyu", "Because it was twelve minutes long, Daichi."],
        ],
      },
      {
        id: "direct:aoi-ben",
        members: ["aoi", "ben"],
        lines: [[-5 * D, "ben", "Hey."]],
      },
    ],
    stimulus: {
      chat: "direct:aoi-ben",
      sender: "ben",
      text: "Thinking of joining drama club. What does Fuyu think of it these days?",
    },
    needed: [
      "Honestly the new drama club director is great, she actually listens when you suggest something.",
    ],
    related: [
      "She cut my monologue in half though.",
      "Because it was twelve minutes long, Daichi.",
    ],
  },

  // Asked in other words.
  {
    id: "paraphrase-bike",
    kind: "paraphrase",
    reader: "ben",
    chats: [
      {
        id: "direct:ben-chika",
        members: ["ben", "chika"],
        lines: [
          [
            -40 * H,
            "chika",
            "My bicycle got a flat tyre on the bridge, I left it chained at the station overnight.",
          ],
          [
            -40 * H + 2,
            "ben",
            "I have a pump and a patch kit, I can fix it after school tomorrow.",
          ],
        ],
      },
    ],
    stimulus: {
      chat: "direct:ben-chika",
      sender: "chika",
      text: "Are you still up for rescuing my poor wheels today? They have been abandoned at the platform for ages.",
    },
    needed: [
      "My bicycle got a flat tyre on the bridge, I left it chained at the station overnight.",
      "I have a pump and a patch kit, I can fix it after school tomorrow.",
    ],
  },
  {
    id: "paraphrase-sick",
    kind: "paraphrase",
    reader: "chika",
    chats: [
      {
        id: "huddle:hall",
        members: ["chika", "daichi"],
        lines: [
          [
            -7 * H,
            "daichi",
            "I think I am coming down with something, my throat is burning and I feel feverish.",
          ],
          [
            -7 * H + 1,
            "chika",
            "Go home and sleep. I will tell the teacher you are not well.",
          ],
        ],
      },
      {
        id: "direct:chika-fuyu",
        members: ["chika", "fuyu"],
        lines: [[-6 * D, "fuyu", "Hi!"]],
      },
    ],
    stimulus: {
      chat: "direct:chika-fuyu",
      sender: "fuyu",
      text: "Where was Daichi this afternoon? His seat was empty all through maths.",
    },
    needed: [
      "I think I am coming down with something, my throat is burning and I feel feverish.",
      "Go home and sleep. I will tell the teacher you are not well.",
    ],
  },

  // Japanese.
  {
    id: "japanese-meeting",
    kind: "japanese",
    reader: "aoi",
    chats: [
      {
        id: "direct:aoi-chika-jp",
        members: ["aoi", "chika"],
        lines: [
          [-11 * H, "chika", "明日の部会は三時から図書室に変更になったよ。"],
          [-11 * H + 1, "aoi", "了解、図書室ね。資料は私が印刷していく。"],
        ],
      },
    ],
    stimulus: {
      chat: "direct:aoi-chika-jp",
      sender: "chika",
      text: "ごめん、明日って何時にどこ集合だっけ？",
    },
    needed: [
      "明日の部会は三時から図書室に変更になったよ。",
      "了解、図書室ね。資料は私が印刷していく。",
    ],
  },
  {
    id: "japanese-gift",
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
      {
        id: "direct:emi-daichi-jp",
        members: ["emi", "daichi"],
        lines: [[-5 * D, "daichi", "こんにちは"]],
      },
    ],
    stimulus: {
      chat: "direct:emi-daichi-jp",
      sender: "daichi",
      text: "ベンへのプレゼントって結局どうなった？僕もお金出すよ。",
    },
    needed: [
      "ベンの誕生日プレゼント、みんなでお金を出して新しいヘッドホンを買おうよ。",
      "いいね、一人千円ずつでどう？",
    ],
  },

  // Joined late.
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
            "Do not tell Daichi, but we are throwing him a surprise party on Friday in the club room.",
          ],
          [
            -61,
            "ben",
            "My lips are sealed. I will order the cake from the bakery on the corner.",
          ],
          [-60, "aoi", "Chocolate, he hates anything with fruit in it."],
          [
            -58,
            "aoi",
            "Oh hi Daichi! We were just talking about the field trip forms.",
          ],
          [
            -57,
            "daichi",
            "Ugh, the forms. Mine needs a parent signature and my dad is away until Monday.",
          ],
          [
            -56,
            "ben",
            "Scan it and have him sign the photo, the office accepted that from me last term.",
          ],
        ],
      },
      {
        id: "direct:daichi-chika",
        members: ["daichi", "chika"],
        lines: [[-4 * D, "chika", "Hello"]],
      },
    ],
    stimulus: {
      chat: "direct:daichi-chika",
      sender: "chika",
      text: "Did you sort out the signature thing for the field trip?",
    },
    needed: [
      "Ugh, the forms. Mine needs a parent signature and my dad is away until Monday.",
      "Scan it and have him sign the photo, the office accepted that from me last term.",
    ],
    unheard: [
      "Do not tell Daichi, but we are throwing him a surprise party on Friday in the club room.",
      "My lips are sealed. I will order the cake from the bakery on the corner.",
      "Chocolate, he hates anything with fruit in it.",
    ],
  },

  // The same subject, an older scene.
  {
    id: "distractor-concert",
    kind: "distractor",
    reader: "fuyu",
    chats: [
      {
        id: "group:band",
        members: ["fuyu", "ben", "emi"],
        lines: [
          [
            -3 * D,
            "ben",
            "Last year's concert was a mess, the amp died during the second song.",
          ],
          [
            -3 * D + 2,
            "emi",
            "And we played the encore twice because nobody remembered the setlist.",
          ],
          [
            -3 * D + 3,
            "fuyu",
            "Never again. Printed setlists taped to the floor this time.",
          ],
          [
            -6 * H,
            "emi",
            "Concert update: we play third, at seven fifteen, and soundcheck is at five sharp.",
          ],
          [
            -6 * H + 1,
            "ben",
            "Five sharp. I will bring the spare amp just in case.",
          ],
          [-6 * H + 2, "fuyu", "And I will print the setlists tonight."],
        ],
      },
    ],
    stimulus: {
      chat: "group:band",
      sender: "ben",
      text: "Wait, when do we need to be at the hall for the concert? I forgot the soundcheck time.",
    },
    needed: [
      "Concert update: we play third, at seven fifteen, and soundcheck is at five sharp.",
      "Five sharp. I will bring the spare amp just in case.",
    ],
    related: ["And I will print the setlists tonight."],
  },
];
