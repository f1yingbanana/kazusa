# Memory & Knowledge

Designed in the order set by the kazusa skill: simulation, then player, then
prompt. §4–§6 are written for the people who use it (content creator, ARONA, the
character); §7 is the engine.

Goal: a character knows what someone in their position would know, recognizes
people and places without being asked, can try to remember or look something up,
holds beliefs that may be wrong and says where they came from, and learns from
what happens to them. The world's author edits Markdown and nothing else.

A character's World Wiki page is who they are, read whole on their turns; their
inner voice is a section `Known by:` them, the only `Known by:` there is. Who
knows any page is one field, `known`: each group and how well its members know
it (`heard of`, `knows`, `close`), with `everyone` for every character (§3.3).
Only a group (a page with `group: true`) can know a page. A secret only some
others know goes in each of their own wikis.

## What long-term memory is for

Every choice below is held against this. When something doesn't work, start
again here, not from the code.

**A character remembers what mattered to them, tells it as themselves, and is
changed by it.**

Three questions, in this order. A part that fails one goes, however well it is
built:

1. **Is it how a person does it?** People keep the few moments that stood out
   and lose the steps between. They tell a thing again as it now looks to them.
   They see someone differently after something happened between them. Now and
   then something teaches them, not every evening.
2. **Is it fun for the player?** They bring up the day you did something to
   them, hold it against you, owe you for it, and tell it well.
3. **Does it fit what we have?** The fewest parts and the fewest questions to a
   model that do the job.

What it has to do, and how we tell:

| It has to                                    | We look at                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------ |
| Keep the biggest moments                     | someone who read only the chats lists them; how many are there, told     |
| Be true                                      | claims checked against the chats; nobody takes another's words as theirs |
| Sound like them                              | who wrote it can be told without the name                                |
| Tell each thing once                         | no story twice, no summary pasted on other pages                         |
| Change how they see people, and what they do | only when something happened, never by the day                           |
| Work for everyone                            | the busiest, the quietest and those who never sleep                      |
| Survive a restart                            | nothing is only in memory                                                |

Rules for its parts:

- **It never waits for sleep.** Some characters don't.
- **One place for each thing.** What was said is in the message store, what they
  remember is in their wiki. Neither is copied: a page points to its lines.
- **One look back is one thought.** Stories, people and lessons come from the
  same answer, by someone who knows who they are and has the real lines in front
  of them. A summary of a summary is where mistakes grew.
- **The model tells, the decision model judges, code counts.** Nobody is asked
  how long something will be remembered.
- **Left out on purpose:** goals (they changed on 11 of 1,204 nights) and dreams
  (written on 96% of nights, told in about 1 of 18,000 messages).

### The design these goals lead to (tried in a lab, not built)

What §7.8 describes is what the code does now. Held against the goals it falls
short: it knows a character by name only, makes people's pages and lessons from
notes instead of from what was said, keeps a copy of the chats, and asks up to
five kinds of question. This is to take its place:

1. **When.** Enough was said around someone since they last looked back, or a
   day has passed. All that is kept for this is how far each has read.
2. **One answer.** The chat model gets who they are, what they remember of the
   last days, how things stand with the people here, and the lines themselves
   from the message store. It answers as them: the one or two stories worth
   keeping, each told whole in a paragraph or two; for whom it changed
   something, how things are between them now; and what they will do
   differently, if anything. What was told stays: a story that goes on gets its
   next part under it. Told again as a whole, it lost its beginning, once the
   biggest moment of the day. After the stories come the people, things, places
   and ideas they changed something about, two to five, each once: what they are
   to them now, what is promised, and what they think that person makes of them.
3. **One judgment.** The decision model answers the same plain questions about
   each story, and code makes its strength of them.
4. **Pages.** Each story is a page of their wiki with its strength and its
   lines. How things are goes on that person's or thing's page, in place of what
   was there. Someone or something without a page gets one that says what a
   stranger would need: who they are, how they met, what they did and gave; or
   what it is, where it comes from and what happened with it. A page everyone
   can look up keeps its facts; only the character's own view of it changes.
   Strong stories, against that character's own others, come to mind, told in
   full; weak ones only when asked for, and then as the one sentence each story
   also has. A story that fades goes from the first to the second.

No notes, no database of its own, no writing step, no people step, no end of
day. Nothing searches the chats for concepts: a thing earns a page when a story
turned around it and it has a name. One page is for a whole kind of thing, with
a line for each single one, which stays when the page is told again. The
character sees their pages numbered and says which one a thing goes on. The
decision model, in the same question as the stories, says whether each new line
is one of those; what plainly isn't (under 0.2) gets a page of its own. Code
checks that a person was really there, that a thing's name was really said, and
that it isn't a chat.

**What it showed** (8 characters from the busiest to a quiet one, the same two
saved days, Gemma 4 31B; readers who weren't told which was which listed the
biggest moments from the chats first):

|                             | The old nights | §7.8     | This     |
| --------------------------- | -------------- | -------- | -------- |
| Biggest moments told, of 60 | 4              | 14       | 45       |
| Only mentioned              | 16             | 30       | 7        |
| Claims that were wrong      | 9 of 84        | 19 of 89 | 16 of 97 |
| Human, 1 to 5               | 2.4            | 2.1      | 3.9      |
| Their own voice, 1 to 5     | 2.8            | 3.0      | 4.5      |
| Fun for the player, 1 to 5  | 2.1            | 2.8      | 4.5      |
| Questions to a model        | not measured   | 170      | 92       |

Five characters it was not tried on before, most of them quiet, each got three
to twelve stories in their own voice; nobody has judged those.

Pages for people and things were tried on four characters. Visitors came out
recognizable, with what they gave and asked for. An eater of strange food got
pages for six foods, a gravy and a pudding from visitors among them; a quiet
genius got three small ones. Nobody has judged these against the chats blind.
Six foods for much the same thing were then brought together on one eater's
saved days: with the pages numbered and the kinds said plainly, all glowing food
was one page in all of the last 11 runs, and with the check nothing foreign
stayed on it in the last five. A day of schemes, gadgets and visitors held up as
well: 22 to 26 stories over two days, every big moment in both runs. In a real
wiki the numbered pages have to be the closest ones, found by the search
`recall` uses, since all of them won't fit. The model laid the parts out in
three different ways, so the reader has to take all of them.

The character does not judge how big a story is. Asked for one of three sizes,
the busiest called 10 of 15 the biggest; asked to compare with their other
stories and their strengths, 4 of 6, and gave the day's best story the shorter
telling. So every story is told in full, and code decides how much of it comes
back, by its strength against the character's own other stories: about the top
third in full, the rest as the one sentence. A fixed line does not work: at 60
it lets 21 of 25 through for the busiest and none for a quiet one. (Not tried
yet: telling every story in full, and the top third in real chats.)

Stories link through the pages they share. Asked what a story came out of, the
model says nothing; code can say it: a story that begins where another ended, in
the same place within 20 minutes, came out of it. On two saved runs that found
ten links: eight right, and two between things that only went on at the same
time.

**Not good enough yet:** the busiest still tell one event in two stories, and a
second wording didn't mend it; about one claim in six is wrong, mostly small
things, such as who gave them what; promises are kept for some and lost for
others; titles still like "the great". Not tried: weeks of it, states, a restart
in the middle, and whether a character does anything differently for it.

## 0. Principles applied

- **One memory: the wiki.** A character's memory is their personal wiki plus
  `MEMORY.md`. What happened to them is wiki pages too: stories (§7.8). There is
  no second memory system (memory-core, `memory/` diaries, vector store as
  truth).
- **What they remember was said.** Every page made of what happened lists the
  lines of chat it came from (§7.8), and recalling a story brings some back.
- **Markdown is the only source of truth.** The search index is a cache in
  `.state/`, rebuilt from file hashes. Deleting it is always safe.
- **Knowledge is graded, not binary.** What a character knows about a world page
  is a _depth_ (none, heard of, familiar, intimate) derived in code from who
  they are and how well known the thing is. Exclusive lore is the extreme end,
  not the model.
- **Personal wikis hold only experience and divergence.** Common knowledge is
  derived, never copied into 150 workspaces.
- **Prose is never a fact.** Characters never write the world wiki. World
  changes come from the author, ARONA, or (later) tools.
- **Code vs. judgment.** Code owns depth, retrieval, contact, dates, sources,
  file writes and caps. The character owns impressions, opinions, certainty,
  synthesis and what to write down.
- **Sim time everywhere.** Every note carries a sim date. Nothing is scheduled
  on the wall clock.
- **Words, not numbers.** Certainty and relations are words, like desires.

## 1. Simulation: how a person knows and remembers

| What a real person does                                                          | Kazusa                                                                                                                          |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Knows their own club and dorm inside out, their school well, rivals by name only | **Depth** from the groups a page names, how well each knows it, and home (§3.3).                                                |
| Recognizes a face or a place instantly, with feelings attached                   | **Prefetch**: retrieval before every brain turn, no tool call (§7.2).                                                           |
| Sees what is actually there, and notices when it changed                         | **Contact**: the world page of what they stand in or face, and its dated changes since they last saw it (§7.3).                 |
| Has something on the tip of the tongue                                           | `recall`.                                                                                                                       |
| Believes gossip, misreads people, holds theories                                 | Notes with a source (`told by natsu-yutori`) and a certainty word. Canon never corrects them silently.                          |
| Guesses what others think of them, and is often wrong                            | **What they think of me** on every people page: a guess with a certainty word, never a mirror of their own view (§3.5).         |
| Writes down what would hurt to forget: a promise, someone new, a change of heart | `remember`, in the moment; the rest is left to their stories.                                                                   |
| Learns from experience, and does better the next time                            | **Lessons**: what a day taught them, on the page of whom or what it is about, linked to the stories that taught it (§7.8).      |
| Remembers the big days, and what they keep telling                               | **Stories**: pages of what happened to them, that come to mind by how strong they were and how often they were recalled (§7.8). |
| Sees people anew by what they went through with them                             | Stories change how things stand on people's pages once the day is over (§7.8).                                                  |
| Forgets details, keeps a general sense                                           | Only the big stories are told in full, and the older one is the less easily it comes to mind (§7.8).                            |
| Always has family, friends and home in mind; a café seen once fades              | **People you know** and **Places you know**, ranked by familiarity: recency and frequency over sim time (§7.7).                 |

## 2. Player: what is fun, and where it surfaces

- **Callbacks.** A character brings up something Sensei said days ago: their
  page on `sensei` is a seed in every direct chat with Sensei, played or not.
- **Opinions that drift.** After a fight, Kazusa's view of Yoshimi changes; the
  client shows each character's page on a peer.
- **Gossip with provenance.** "Natsu told me the patisserie is closing (I think
  so)" next to the world page that says otherwise: dramatic irony.
- **Misreadings.** Kazusa thinks Yoshimi finds her cold; Yoshimi's page says she
  admires her. The client shows both pages and both guesses side by side, so the
  player sees misunderstandings coming before the characters do.
- **Discovery.** Walking into Angel 24 after the fire: "The shutters are down.
  It was open when you were last here."
- **Their stories.** What happened to them in their own words, the most readable
  thing we produce, each linked to what it came out of and led to.
- **Learning the hard way.** Cheated twice, she watches the third time, and her
  page on the cheat says which stories taught her.
- **Never fun.** "According to my notes…". The conventions skill forbids citing
  notes as notes.

## 3. The model

### 3.1 Files

```text
shared/wiki/                          WORLD WIKI (canon; author and ARONA write)
├── characters/<id>.md                the cast: who they are, `in`, `home`
└── concepts/<id>.md                  everything else: lore, groups (`group: true`),
                                      places (`place_id` and the map's fields)

workspaces/<agent_id>/                PERSONAL (the character's mind)
├── (who they are: their World Wiki page; SOUL.md and IDENTITY.md are not read)
├── MEMORY.md                         always loaded: who I am lately, goals, plans
├── .start/                           both as before their first story, for publishing
└── wiki/
    ├── characters/<id>.md            people (same id as the world page; a visitor's is
    │                                 their id without `guest:`, kept in `peer_id`)
    ├── concepts/<id>.md              places and views on world concepts, or their own
    ├── stories/<date>-<about>-<n>.md what happened to them, one page each (§7.8)
    └── days/<YYYY-MM-DD>.md          older worlds only: a day's gist, still read

.state/kazusa/memory-vectors.sqlite   embeddings (cache, rebuildable)
```

A page's id is its filename. A personal page with the same id as a world page is
the character's annotation of that thing: what they think of it and what they
noted, never a copy of the world page, which they read alongside it; one with no
world counterpart is the character's own concept ("Natsu's romance theory").
Removed: `memory/` (diaries become `days/`), `memory/relationships/` (moves to
`entities/characters/`), `reports/`, `syntheses/`, and the YAML `claims:`
schema.

### 3.2 Page anatomy

Every page, world or personal, is read in **layers**, which double as levels of
detail in the prompt:

| Layer | Where in the file                             | Shown at depth |
| ----- | --------------------------------------------- | -------------- |
| L0    | `summary` in front matter (else 1st sentence) | heard of       |
| L1    | the lead: text between the H1 and first `##`  | familiar       |
| L2    | `##` sections                                 | intimate       |

**Open threads.** A shared World Wiki `## Open threads` bullet is L2 and
requires `intimate` depth both to match in search and to appear in the prompt.
Characters can search their own Personal Wiki threads at any world knowledge
depth. Those threads appear as `Unfinished` when the page is surfaced. A future
design may add familiar-depth world developments, such as ongoing construction,
with their own retrieval and rendering filters.

**Two folders, components, links (2026-11-20).** A wiki has two folders:
`characters/` (the cast, each tied to an agent workspace) and `concepts/`
(everything else). What a concept is comes from its components, its fields, not
its folder, so a school is one page that is both a place and a group:

| Component | Fields                                                                             | Makes it                                  |
| --------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| place     | `place_id`, `parent` (its area), `entry_minutes`, `connections`, `map`, `backdrop` | somewhere to be, on the map               |
| group     | `group: true`                                                                      | something people are in, that knows pages |

There are no other relations in front matter: a club's school, a rival, an
event's cast are `[[id]]` or `[[id|words]]` links anywhere in the text. They are
the knowledge graph, read in tiers: a character follows a link only from a part
of the page they can see (the summary if they have heard of it, the opening if
they know it, the sections if they are close). A place's area is also an edge.

**World page:**

```markdown
---
summary: The academy's night patrol; feared and overworked.
aliases: [the Watch, Night Watch]
group: true
known: # who knows it, and how well: heard of | knows | close
  everyone: heard of
  northgate_academy: knows
---

# Night Watch

The patrol of [[northgate_academy|Northgate]]: lanterns, armbands, a captain who
never sleeps… (L1)

## Inner workings

Shift rotations, the budget fights with [[student_council]]… (L2)
```

A character's page names the groups they are in and how involved:
`in: { night_watch: close, northgate_academy: knows }` (`heard of` is an
associate). Involvement caps what they get through a group: a page a group knows
`close` reaches its close members whole, its members to the opening, its
associates to the summary. Two members know each other as well as the less
involved of them, and their prompt says it is "through" that group; `known` adds
others (`everyone: knows` for a public figure, `harbor_college: heard of` for a
rival school). Only a group can be named in `known` or `in`. Someone's groups
show on their entry ("In: Northgate Academy, Night Watch") to whoever knows the
group (`knows` or closer), so page text needn't repeat them; a group known only
by name keeps its members to itself.

- `## History` holds dated in-world events (§3.4). Undated edits anywhere else
  are retcons.
- World character pages: `in` (the groups they are in, and how involved),
  `known` (the groups that know them, beyond those) and `home`. Their lead is
  what anyone who sees them notices.

**Personal page:**

```markdown
---
summary: Open all night; the side gate from the dorm is fastest.
learned: been there # how they first knew it: been there | told by <id> | read it | always known
seen: 2026-10-24 # last sim date of contact (code-owned)
---

# Angel 24

My go-to for strawberry milk after club. Lately I'm not sure it'll last.

## Notes

- 2026-10-24 (seen it, sure): Shutters down, "closed for repairs" on the door.
- 2026-10-22 (told by natsu-yutori, suspect): They might drop strawberry milk.
- 2026-10-20 (seen it, sure): Open all night.
```

- **Notes** are one line each, like a dated journal entry with an aside:
  `- date (source, certainty): text`.
  - Sources: `seen it`, `told by <id>`, `overheard <id>`, `read it`, `my guess`,
    `always known` (seeded).
  - Certainty: `sure`, `think so`, `suspect`, `doubt it`.
  - Newest first. Old notes stay: they are the history of the character's
    thinking. A malformed line stays as plain text with a lint warning.
- **People pages** add `relation` (words: "close friend", "clubmate", "rival"),
  an `## Open threads` list (promises, unfinished business) and
  `## What they think of me` (§3.5). No `familiarity`/`affinity`/`trust`
  numbers.
- **What stories write** (§7.8): `## Lately` and `## What I learned` on the
  pages of people, places and things, and `said: [<chat>#<first>-<last>]` on
  every page they touch: the lines of chat it comes from.
- **Day pages** (`days/<date>.md`) are from before stories. They are still read,
  and nothing writes them.
- **`MEMORY.md`**: `## Lately` (who I am these days), `## Long-Term Goals`,
  `## Plans recorded for <date>` (promises). No machine state (location,
  hunger).

### 3.3 Knowledge depth

`depth(character, worldPage)` is one of `none < heard of < familiar < intimate`,
computed in code as the **highest** of:

1. **The page's `known`.** Each group it names reaches that group's members:
   `heard of` gives heard of, `knows` familiar, `close` intimate, capped by how
   involved each member is. `everyone` reaches every character.
2. **Membership.** A character is in every group their own page's `in` names:
   `heard of` (associate), `knows` (member) or `close` (close member). They know
   that group's page as well as their entry says.
3. **Home**: their `home`, the place it is in and everything in that give
   intimate, except someone else's home that no group knows (their own room).
4. **Experience**: having a personal page with that id gives at least familiar
   (they've been there or met them).

A page with no `known` (a dorm room, a hideout) is known only to those who live
there or around it, and to those who have been there. The Wiki shows each page's
groups at the top, with who in the cast is in a group (`GET /kazusa/wiki/reach`
gives the names for each depth and a group's members).

Depth gates what is eligible for prefetch and `recall`, and the deepest layer
shown. Contact (§7.3) is separate: standing in a place shows it whatever the
depth.

### 3.4 Retcon vs. in-world event

- **Undated edit** (anywhere but `## History`): a retcon. It was always true,
  and everyone with the depth to know it always knew it. No discrepancy is
  shown. Characters' existing notes that contradict it stay unless edited.
- **Dated `## History` line**: an event at that sim date. Known only through
  contact (they see it), hearsay (someone tells them) or `(news)` (everyone at
  depth heard of or above learns it on that date).

### 3.5 What they think of me (second-order beliefs)

Kazusa's page on Yoshimi holds two different things: what Kazusa thinks of
Yoshimi (the lead) and what Kazusa _guesses_ Yoshimi thinks of her. The guess is
its own section, with a certainty word:

```markdown
## What they think of me

Probably finds me cold and a bit scary; laughs it off around the others. (think
so)
```

- **Asymmetric by construction.** Each side's guess lives only in their own
  wiki, and no code path ever shows one character another's wiki. Kazusa can
  like Yoshimi and believe Yoshimi resents her. Both can be wrong.
- **Never a mirror.** The guess is built from evidence (what the other person
  said and did, how they reacted, what others said about them), not from the
  character's own feelings. Without this, models default to assuming mutual
  warmth, and every character ends up polite and alike.
- **Who writes it**: seeding (ARONA, deliberately not mirroring the lead),
  stories (revised from what happened, §7.8), and the author. `remember` can add
  a note about it in the moment ("she flinched when I raised my voice").
- **Where it shows**: one clause after the person's line in **On your mind**
  ("…you think she finds you cold"). This is the character's guess.
  `roleplay-conventions` tells them to keep their guesses tentative.

## 4. Content creator: doing things

Everything is a Markdown edit. Changes reach the next turn, with no restart. The
world and workspaces are tracked in git, so every edit has a diff and history.

**Create a new world**

1. The world's root page in `concepts/`, then its groups there (`group: true`):
   schools, their clubs, each with the `known` that say who knows it
   (`everyone: heard of` for a school anyone has heard of).
2. The map in `concepts/` (see `location.md` §4.1), each place with the groups
   that know it. Homes list none.
3. Character pages in `characters/`: `in` (a club `close`, a school `knows`: the
   groups they are in and how involved), `home`, and an opening saying what
   people see.
4. Lore in `concepts/`: `summary`, `known`, and `[[links]]` to what it relates
   to. Put what outsiders would know in the opening and insider detail in `##`
   sections.
5. Check lint (Gateway log, client Wiki panel, or ask ARONA).
6. Ask ARONA to seed each character (§5).

**Add a concept, place or person mid-run.** Drop the file in. It reaches
characters at their depth immediately, as if it always existed.

**Make something exclusive.** Narrow its `known` to the groups who know it, or
leave it out so only those who live there or have been there know it. A secret a
few people share goes in each of their own wikis.

**Give someone an unusual background.** Write it into their own wiki: a personal
page on the black market makes it familiar to them.

**Something happens in the world.** Add a dated line under `## History`; add
`(news)` after the date if it is a public announcement. Characters discover it
by being there or being told.

**Retcon a world fact.** Edit the text without a date. If some characters should
also have always believed it, edit their notes or ask ARONA to sweep (§5).

**Retcon what a character believes.** Edit their page: lead, notes or open
threads. Your edit wins over any concurrent write, and stories build on it.

**Plant a common misconception.** Say it in the summary, which everyone who has
heard of it reads (the lead reaches only those who know it), and keep the truth
in a section only those close to it get; or seed it as a note in the believers'
own wikis.

**Check what someone knows.** The explainer: pick a character and a page to see
depth and why ("familiar: northgate_academy: knows"), or a character alone for
their footprint ("38 intimate, 120 familiar, 300 heard of"). Client Wiki panel,
or ask ARONA (`knowledge_explain`).

**Rename or remove a page.** The id is the filename. Lint lists dangling links
and orphaned personal pages. Keep the old id in `aliases` to preserve links, and
rename personal pages with the same id (ARONA can sweep).

## 5. ARONA: seeding, backfill and repair

ARONA writes Markdown with her file tools (scoped to `apps/kazusa`, so both
wikis) and has no tool for Gateway RPCs. The memory module therefore gives her
tools of her own, allowlisted for her only:

| Tool                              | Purpose                                                  |
| --------------------------------- | -------------------------------------------------------- |
| `wiki_lint`                       | Lint both wikis, or one character's.                     |
| `knowledge_explain(agent, page?)` | Depth and the rule that gave it, or the whole footprint. |

**Seed a new character**

1. Read their `SOUL.md`, `IDENTITY.md` and world card. `wiki_lint` until
   `school`, `club`, `home` and `knows` resolve.
2. `knowledge_explain(agent)` for their footprint; read the intimate and
   familiar pages that matter to them.
3. Write personal pages only where the character _colors_ the facts:
   - people they have a relationship with (lead in first person, `relation`,
     open threads, and a `What they think of me` guess that does not simply
     mirror the lead). Relationships live only here, never in `IDENTITY.md` or
     `SOUL.md`: a page is what brings a person to mind and what stories and
     `remember` keep current;
   - strong opinions on concepts ("the rivalry is stupid, but Hina scares me");
   - misconceptions (`think so`, `suspect`) and secrets they hold.

   Notes are dated at world start with source `always known`. Never copy world
   text; never give them a page they couldn't know (check depth).

4. Write `MEMORY.md`: lately, goals, plans.
5. `wiki_lint`, spot-check with `knowledge_explain`, and `world_audit`: nobody
   in `knowNobody`, and one society in `socialGroups`, not one per club (people
   know their leaders, classmates and neighbors). List the files written for
   Sensei to review.

**Backfill the current world** (one-off)

- World: add `summary` to every concept; infer `known` from the schools a page
  links or mentions and list the ambiguous ones for Sensei; move character
  cards' `## Public Background` into the lead; give homes no `known`.
- Personal: move `memory/relationships/*.md` into `wiki/entities/characters/`;
  move root-level pages into `concepts/`; convert interaction logs into notes;
  replace number fields with `relation`; turn `memory/*.md` diaries into
  `days/`; strip machine state from `MEMORY.md`.

**Sweep after a retcon.** Find personal pages and notes about a page id
(`wiki_lint` reports them) and edit the ones Sensei names.

Rules: requests come from Sensei only; a character's dialogue never authorizes a
wiki edit.

## 6. The character: what they see and do

**Prefetched in the situation message**, after **Where you are**:

```text
### On your mind
Natsu `natsu-yutori` (close friend): philosophical troublemaker who calls you
"Boss Cath Palug"; you think she sees you as her reluctant boss and enjoys
needling you. Still need to stop her saying it in front of the club.
  · Oct 22, she told you Angel 24 might drop strawberry milk (you suspect so).
Angel 24 `angel_24_trinity`: your go-to for strawberry milk after club.
Sweets Club room `sweets_club_room`: The club room, with tea and a place to rest.
Airi `airi-kurimura` (clubmate): Friendly and fond of ice cream.

### People you know
Airi `airi-kurimura` (clubmate) · Natsu `natsu-yutori` (close friend) · …
```

Contact appears inside **Where you are** ("The shutters are down… It was open
when you were last here.").

**Tools** (replacing `memory_search`, `memory_get`, `read`, `edit`, `write`):

| Tool                                              | Does                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `recall(query)`                                   | Searches their own wiki, days and `MEMORY.md`, plus world pages at their depth, then their chats. Returns L1, labelled "yours" or "everyone knows", then the 4 chunks of what was said that match it best, each repeating little of those before (about 1,150 tokens) ([messaging](messaging.md#chat-search)). |
| `remember(about, note, source?, certainty?, on?)` | Appends one dated note now. `about` is a name or id (someone new starts a page) or `me` (`MEMORY.md`, under `## Plans recorded for <on>`).                                                                                                                                                                     |

**Guidance.** `kazusa-tools` describes when to use `recall` and `remember`. The
character uses `remember` for what is worth keeping past today, such as a plan,
promise, or something that changes how they see someone.

**A turn is one moment** (`src/turn.ts`): at most one activity per 2 minutes,
blocked in code, and a character may still talk or look things up after it. At
most two lookups per run. A send that repeats this run's words is blocked.
Records are capped (`contextEngine.ledgerMaxTokens`, 3000) and append-only, past
brain turns are not replayed, and the situation sits before the turn under way,
so tool results stay last and the model doesn't answer its own prompt twice.

## 7. The engine (`src/memory/`)

### 7.1 Pages and index

- **Parser** (Zod): front matter, layers, sections with `Known by:`, notes,
  history, links (`[[id]]`, backticked ids, front-matter references). Shared by
  both wikis and lint. Prettier wraps long lines, so a note, history line or
  open thread continues on its indented lines, and `Known by:` is its whole
  first paragraph.
- **Index** (`index.ts`): one process-wide cell (`Symbol.for("kazusa.memory")`)
  holding parsed pages by scope (`world` | `agent:<id>`) and an in-memory FTS5
  table of chunks (L0, L1, each bullet or paragraph of a section, each note).
  Names and edges are read from the parsed pages.
- **Embeddings** (`embeddings.ts`): an OpenAI-compatible `/embeddings` call with
  the plugin's `memory.embedding` settings, cached by chunk hash in
  `.state/kazusa/memory-vectors.sqlite`. New chunks embed in the background; a
  turn only waits for its own query (3 s at most, then keywords only). Vectors
  are compared by brute-force cosine over the world and that character's pages.
- **Freshness**: no watcher. Each retrieval stats that character's wiki, and the
  world at most once a second, and re-reads what changed, so an edit reaches the
  next turn. This avoids a watcher owner under repeated plugin registration and
  recursive watching on Linux. A model change re-embeds everything.
- **Depth** is computed per (character, page) from the index and cached until
  either page or the character's card changes.

### 7.2 Retrieval (prefetch)

Brain assembly retrieves from distinct concurrent concerns: what was said in
each chat, the ongoing activity, and today's dated plans. The stimulus never
displaces the other two. What was said is one query per chat, newest line first
(`spokenByChat`): a search keeps the first 24 words, and in one text a long
chat's lines left a short chat's message unsearched (lab, 2026-11-30). A
delivery with no chat lines is searched whole. `searchTexts` deduplicates these
queries; all today's plans share one query. Generic check-in wording is not
perceived content (`brainRequest`). Perception also uses this retrieval path,
without semantic query vectors.

1. **Eligibility:** own personal pages plus world pages at least heard of.
   Search hits respect depth and exclude restricted world sections; dated
   history requires the existing seen/news eligibility. One function holds these
   rules (`sightOf`), and every hop asks it, the hop from a page to the chats
   included (step 6).
2. **Candidate signals:** current people/place and senders are seeds; mentions
   come from the concurrent concerns. Each concern independently contributes
   BM25 hits and, when enabled, cosine-nearest embedding hits. Per-concern
   floors and caps prevent weak word matches; lists are interleaved before
   fusion so a long conversation cannot consume all candidate slots. Every
   keyword search forgives typos and spacing as search engines do
   (`spelling.ts`, rules shared with ⌘K in `@kazusa/client` `typos.ts`,
   Meilisearch's defaults): each typed word is kept and searched beside what it
   may have meant (a typo of a word the wiki has, two words run together, one
   split), ranked below an exact match. A word the wiki has gets no other
   spelling, and common words are never what a typo meant.
3. **Associations:** follow accessible links one hop from seeded and mentioned
   pages. A page linked from several distinct current cues ranks above one
   linked from a single cue. No four-neighbor cutoff or world-specific duty
   detector. Open threads, unanswered peers, recent notes/news and familiarity
   supply the remaining signals; weighted reciprocal-rank fusion pins seeds. Two
   more: a page a recalled chat episode names comes up (`episode`, weight 1,
   eligible pages only), and each passage of a named place or thing searches the
   rest of what they know by its words, under the keyword signal's rules. What
   that reaches is shown where its page comes up anyway; it never raises a page,
   since on labelled turns the pages it raised were never needed.
4. **Entity:** merge the world page and the character's page by id. What they
   may see of it: the world summary at heard-of depth; summary and opening at
   knows/familiar; public sections at close/intimate; their own view, sections,
   notes, unfinished threads and second-order guesses, plus eligible history.
   Restricted world sections remain excluded. **What On your mind shows of it**
   is what bears on the moment, and little else (`inFocus`): notes and threads a
   cue reached; the character's own page for a day, whole; and for someone or
   something in front of them or named, who they are (summary), how things are
   between them (a person's `Lately`, §7.8) and what is still open (threads). No
   leads, views, sections or today's notes otherwise, and nothing of a page a
   recalled episode only names but what a cue reached. Passive recall is
   precision-first and `recall` on a topic finds the rest: On your mind ends
   with `kazusa-deliveries#mind-more` saying so, and the `recall` tool asks for
   one specific topic. On blind labels of the 2026-12-01 live run, 24% of the
   wiki tokens On your mind showed on ordinary turns were of use at all, least
   the long views and openings a name match pulled in; the lean set, with 2
   recalled episodes, met 42 of 62 needs passively and 10 more by `recall` on
   the topic (10 lost, against 46, 7 and 9 before), at 381 wiki tokens a turn
   instead of 972, and 73% of On your mind's tokens of use on ordinary turns
   instead of 58%. An entity with nothing to show but its name is left out.
   `recall` still shows whole entities: the character asked. An entry that shows
   less than they know of it (by at least `MORE_WORDS_MIN`, 12 words, what
   `recall` would add) ends its first line with
   `kazusa-deliveries#mind-entry-more`: how many more words and
   `recall "<page name>"`, as a file read says how many lines are left. A page
   read as one line looked whole: a duty student saw the office chat's address
   in a summary, never the rule in the page's text that the student on duty
   joins it, and neither came to mind nor asked (2026-12-02). **The matched
   passage:** each reached passage but a page's name-and-summary is scored by
   cosine to the turn's closest concern (`Entity.passages`, best first), since
   keyword and vector hits score on scales of their own; up to `MAX_PASSAGES`
   (3) entries, in ranked order, show their best passage not already shown,
   whole as the index cut it, if it scores at least `PASSAGE_FLOOR` (0.45), on
   its own line under the entry; a passage alone brings an entry in. Only that
   passage: not the other page's with the same id. Read on 308 live turns
   (2026-12-03): below 0.45 passages mostly shared the moment's register, not
   its subject; by score alone, a plan's own procedure (the duty page's opening,
   0.48) lost to passages about whoever was talking. Wiki text went from 387 to
   816 tokens a turn (median; p90 2.1k → 3.1k). A passage a keyword reached with
   no vector to score it (no query vectors this turn, or not embedded yet)
   scores at the floor: shown only if nothing nearer is. Someone known only from
   their own page shows by their `summary` there, who they are to them in a
   line.
5. **Budget:** `memory.maxTokens` (inherited `onYourMindTokens`) defaults to
   **8000**. Explicit world/character overrides retain precedence. Ranked
   entries fit under this allowance, each kept or skipped whole (as focus shows
   it), never cut or replaced by an `Also` summary. Overall assembly still obeys
   the context budget.
6. **Earlier episodes** (passive recall): the same prefetch runs the chat
   episode reader ([messaging](messaging.md#chat-search)) alongside the wiki, on
   the same concerns, what was said split by chat. Every chunk the character
   took in in the last 72 sim hours gets one score: how it stands out for each
   concern and for the moment in its context (the tail's last 4 lines and what
   was said), by vector and by words; its age; whether it is from this chat, has
   the person speaking in it, or is a conversation still going in another chat;
   and whether a page the concerns name links to it or a reached note came from
   it. One function, `recollect`, runs both this and `recall` (active settings:
   no window, no fading, no chat and no stimulus speaker, the person pages its
   query names standing in as speakers, whole entities), in order: the wiki, the
   notes it reached as cues for the chats (each searches the conversation it
   came from, below), the chats, then the wiki again with the pages the 3
   strongest recalled episodes name (from fainter ones they were 1% needed). A
   page the concerns name (`linkedPages`: only one they can see, not their own
   card or a day, not who is in front of them) is followed to the chunks it
   links to, by name or by a vector of a passage they can read. A reached note
   (at most 3 a turn) searches the conversation it came from: that day, with a
   line by whoever told it, the nearest to the note by vector . Episodes go
   inside On your mind, after the wiki entries, at most 4 chunks in 1,200 tokens
   (`DIALOGUE` in the context engine's `config.ts`), never a line the chat tail
   shows ([context assembly](context_engine.md#selection-and-token-budgets)). On
   the real pool they found 91% of what the moments needed beyond the tail,
   where 3 episodes found half.
7. **Cost and lifecycle:** a turn embeds each concern's words in one request
   when Perception hands the brain its messages (`warm`), for the wiki and the
   chats alike. The prefetch asks in one more request only for what warming
   couldn't know, the moment in its context (with who said each line, as chunks
   embed). Query vectors are kept two minutes (`queryVectorsFor`); page chunks
   embed in the background. Recall reads every chunk heard in the window, about
   40 ms a turn on the pool's worlds. Track provider cost/latency and inspect
   the exact captured prompt before attributing a behavioral miss to the model.

**People you know** remains a separate familiarity-ranked roster, excluding
people already recalled or in front of the character (`memory.rosterLimit`,
default 20). **Places you know** remains Location's mental map: home, places
named in the turn/plans, then familiar personal place cards. Current location
summaries are always visible; the opening appears automatically on a first
visit, not every return. Knowing a concept permits retrieval; it does not force
the full page into every prompt.

#### Budget evidence (2026-11-28)

Using text characters / 4, the same approximation used by memory rendering, the
pre-reset world's last 16 simulation hours across 146 characters held:

| Ledger source | Median | 90th percentile | Maximum |
| ------------- | -----: | --------------: | ------: |
| Chat text     |   1695 |            5760 |   12553 |
| Task text     |   1920 |            2969 |    5563 |
| Combined      |   3676 |            8124 |   14931 |

These are source-text estimates, not provider token counts or exact assembled
prompts: ledger headers add text, grid-aligned windows may include older rows,
and final assembly can omit records to fit its budget. Captured diagnostic
prompts redact some history, so redacted blocks were not counted as zero-sized
history. After the reset, median available ledger text was much smaller.

A keyword/link replay of Miyo's captured arrival inputs retrieves her duty
procedure with the new selection and a 4000/8000-token allowance. This uses
current wiki files and no historical query embeddings or familiarity scores; it
is focused local evidence, not proof of a new live brain's behavior.

### 7.3 Contact

- **Place**: Location already shows the full description when there is no card.
  If the world page has `## History` lines dated after the card's `seen`,
  **Where you are** adds "Since you were last here:". Assembly may be retried,
  so nothing is written then: moving on to the next activity sets `seen` and
  appends a `(seen it, sure)` note, with the stub.
- **People seen**: the lead of their world card, whatever their depth.
- **Hearsay** needs no mechanism: chats and huddles are in the ledgers with
  attributed senders, and stories are made of what was said there.

### 7.4 Writes

| Writer                    | What                                                       |
| ------------------------- | ---------------------------------------------------------- |
| Stories (code)            | story pages; how things stand on people's; lessons; Lately |
| Location / contact (code) | stubs, `seen`, `seen it` notes                             |
| `remember` (character)    | one note, or a `MEMORY.md` plan                            |
| Author, ARONA             | anything                                                   |

Every code write is an **operation** (append note, replace lead, replace open
threads, set field), not a file rewrite: read, apply, and if the file's hash
changed since the read, re-read and re-apply; then tmp + rename. Operations
never touch text they don't own, so a human edit made at the same moment
survives.

### 7.5 A name nothing answers to

`knownOrNew`, for `remember`, at any time: when `about` resolves to neither a
page of theirs nor a world page, nothing is written; the reply lists the closest
pages they have, from the same retrieval `recall` uses (`similarTo`). They say
it again about one of those, or with `new: true`. Without this a friend called
by first name got a second page.

### 7.6 Read models

`GET /kazusa/wiki` (both wikis, per character), `GET /kazusa/wiki/lint` (every
wiki at once: the World Wiki's findings, then each cast member's own tagged
`agent`); SSE `memory` on every write. The client Wiki view shows the world page
next to each character's page, notes with sources, and depth with its reason;
the status bar counts the problems and opens them. The `wiki_lint` tool still
takes one wiki at a time.

### 7.7 How long-term memory reaches a turn

A person doesn't search their memory; things come to mind. Some always do (home,
family, the people they see every day), some because of what is happening now,
and some only when they try. Each is its own part of the prompt, and nothing is
shown twice.

| Part of the prompt             | Holds                                                                 | Chosen by                                              |
| ------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------ |
| `MEMORY.md` (system prompt)    | who they are lately, what they learned about themselves, goals, plans | the character and their stories                        |
| Records (`contextEngine`)      | the last day as it happened                                           | time                                                   |
| **People you know**            | names and relations, no detail                                        | familiarity (`memory.rosterLimit`)                     |
| **Places you know** (Location) | home, places named now, then the most used                            | familiarity, then distance                             |
| **On your mind**               | the pages this moment brings up                                       | cues (§7.2), at their depth (§3.3), `onYourMindTokens` |
| `recall`                       | what is on the tip of the tongue                                      | the character, by asking                               |

People you know leaves out who On your mind shows and who is present; Places you
know leaves out the current place, Around you and On your mind. Memory's
prefetch runs before Location's whereabouts so the two can exclude each other.

**Familiarity** (`familiarity.ts`, keyed store `familiarity`, one record per
character) is how much they have to do with each person and place. A _use_ is
something they did, never something they were shown, which would feed itself (a
story is the exception, §7.8):

- a message: every recipient uses the sender, and in a chat of six or fewer the
  sender uses each member (`usesOfMessage`, from Messaging's events);
- going somewhere (`where` on `start_task`);
- a note or a page moving: the page's latest date counts as a use, so a world
  with no history yet still ranks what they last touched.

Uses are counted per **episode** of `memory.familiarity.episodeHours` (24): a
later contact inside it moves the episode's time on instead of adding a use. Ten
days of contact count ten times, one long party once, which is the spacing
effect. Within the hour, nothing changes. The score is ACT-R base-level
activation, `ln Σ age^-d` (`decay` 0.5), with the `recent` (4) uses kept exactly
and the older ones estimated from the count and first use (Petrov's hybrid). It
fades with sim time: a best friend who moved away drifts down over weeks, and a
stranger from one evening drops below a twice-weekly clubmate the next day.

Familiarity ranks the two lists and nudges On your mind (§7.2): among what this
moment brought up, what they know best ranks higher. It never adds a page on its
own, and it never changes depth.

**Who someone is to them** is their personal page, and only that: `relation`,
their view in their own voice, what they guess the other thinks of them, open
threads and dated notes. Depth (§3.3) decides how much of the canon they see;
having a personal page makes it at least familiar. Public figures and a player
the whole cast knows get `everyone: heard of` or `everyone: knows` in the
`known` on their world page.

**What comes to mind** uses concurrent perceived events, ongoing activity and
plans; §7.2 is the selection and rendering contract. Compare input concerns,
candidate signals, knowledge depth and rendered output separately when a
character misses a responsibility. Increasing budget alone cannot fix a missing
query or an ineligible candidate.

**Writing it down** happens in two ways. In the moment, `remember` notes a plan
or promise, someone new, or something that changes how they see someone; a
person it doesn't know yet gets a page. The rest comes from their stories
(§7.8): how things stand with the people in them, and what they learned. A
visitor (`guest:<id>`) they were written to by gets a person's page like anyone
else, found by the name that visitor goes by now (`visitorNamed`); they are
never in People you know, since nobody can go and look for them. So when a page
comes up in front of them or by name, they see every retained note with its
source; otherwise the notes the moment reached and today's (§7.2 step 4).

**Checking it**: the 104 cases in `fixtures/cases.ts` run with the unit tests
(keywords) and need real embeddings for the `semantic` ones. A change to
retrieval keeps every case passing and is then spot-checked on the live world
with real query vectors: waking, a check-in, a message from family, from someone
familiar, and from a stranger, which should bring up nothing about the stranger.
`world_audit` checks the seeding: `knowNobody` empty, one society in
`socialGroups`.

### 7.8 Stories (`src/stories/`, `memory/story-page.ts`)

What happened to a character is kept as stories. The big ones are pages of their
own wiki, which come to mind like the rest, and all of them change what their
pages say of the people in them, and what they learned. It is the one way a
character's memory grows by itself. `stories.characters` names whose stories are
kept (ids, or `everyone`, the default); with nobody named, no database is
opened, no timer runs and no model is asked.

**Looking back.** Each line someone said, saw or heard is set aside for them in
`<stateDir>/kazusa/stories.sqlite`. Once `lookAfterChars` (20,000) of new ones
wait and the oldest is `restHours` (3, sim) old, or `lookAfterHours` (24) after
it at the latest, a cheap model goes over them. Code counts; nothing waits for a
quiet moment or for sleep, since some characters have neither. The rest keeps
whoever texts all day to about eight looks: over five saved days everyone had
1.5 a day (median 1, most 10), and without it 2.9 (most 49).

A look is one call for the notes and their stories, one to the decision model
for all stories it touched, and one for each strong story that has paused. Once
a day is over come one for every six people in it and one for what it taught.

**A restart loses nothing.** Lines wait in the database until the answer about
them is kept, in the same write that lets them go. What is to do next is a step
kept with each story, and when is read from the times of its notes; nothing is
only in memory. A telling is kept before the page is written, so a page is never
begun twice. A test stops it at every call and every write of two days and comes
to the same stories, pages and people, asking again only what was on its way. An
answer that can't be read is asked for three times and then let be, with a line
in the log and a longer wait each time before the next look, so a model that
only talks nonsense isn't paid for all day; when a model can't be reached,
nothing changes and it is tried later, less and less often.

- A line is set aside ten sim minutes after it was said, if they took it in
  (read, for a text), cut to 150 characters. A text read later than that is
  missed: 1% of them in the last 15,000 messages before 3 December. In a chat of
  more than 20, only their own lines and those naming them. The first pass
  begins at the present, and so does one that finds itself more than 48 sim
  hours behind.
- **Notes.** The lines, in blocks (one place or one chat, cut after 1,200
  characters or where a chat pauses for ten minutes), become short notes: one
  for each turn things took. Nothing later reads a day again; everything works
  on notes. A look reads 60,000 characters at most. When more wait it leaves out
  the texts they took no part in (two thirds of such a flood), and what is still
  too much is for the next look. Lines nobody will answer about are halved and
  asked about again.
- **Place.** The same answer puts its notes in a story they have (shown: the 9
  that moved last, and up to 5 older ones that share words with what they said),
  in a new one of at least three notes, or in none yet, and says what the story
  is called and, in two sentences, how it began and stands. The last 15 in none
  are offered again, so an idle offer can become how a story began. A new story
  that mostly happens in the same unbroken stay in a place as the one it came
  from is that story: without this, one scene became two pages.
- **Judge.** The decision model (Jev) reads all notes of every story that got
  new ones, up to eight stories in a call, and answers seven plain questions
  about each (`story-judgment`, below). So one that began dull can become
  strong. In the same call it says which earlier story each came out of, of up
  to nine that mostly happened before it and end no more than a day before it
  begins; at 50% sure they are linked, else what the chat model named stands. On
  49 saved stories, with the answers written down first, that is right for 46:
  one link missed, one to another story than meant, one made up (the 50% and the
  rule on time were picked on the same 49).
- **Write.** One of at least `pageFrom` (70) is told on a page, from its first
  note on, whenever it gets there, once it pauses: nothing came of it for an
  hour longer than `restHours`, or some of it has waited `lookAfterHours`. So a
  chase over a whole day is told in one go, not in a piece for each look, and
  also when nobody says another word; lines that still wait are read first,
  since it may go on in them. What it came out of comes first: a story with a
  page in half a sentence, and up to three weak ones, which nothing else tells,
  in a short paragraph. What a weak one has from the middle of this story is
  told where it happened, as its own. The first telling also gives it the title
  it keeps. After that only what is new is added; a paragraph that mostly copies
  the page is left out in code, since shown a long page the model once began
  with its last two again. Weaker ones keep their title, two sentences, notes
  and strength, and don't come to mind. The words of the lines are let go once
  told, or after seven sim days.

**Strength** (0 to 100). No model is asked how long something will be
remembered. The decision model answers plain questions about each story on five
levels, 0 to 4 and in between (what physically happened to them, what was at
stake, how hurt they were, how rare it is, how many people know, how good a
story it is), and code adds six of them up:

`8·stake + 7·tell + 6·(rare + body) + 4·(known + hurt) + 3·log₂(1 + own lines) − 30`

It never falls: a dull end takes nothing away. The seventh, `part`, says how
much of it they were part of: under 2 it was other people's, however big, and
gets no page. The weights were fitted on 78 stories from a saved world, and set
so that 70 lets through about what it did when the chat model scored. With them
Jev agrees with two readers' marks at 0.86 (rank correlation, on the stories
they were fitted on; 0.83 on people left out of the fit) and with one player's
own marks on 21 at 0.83. The chat model, asked the same, came to 0.82 and 0.82.
Asked about several stories in one call, it says the same as about each alone
(0.94; 2 points apart).

**The page** is `wiki/stories/<date>-<title>-<n>.md`, with `date`, `seen`,
`strength`, and who and what is in it as links and `touched`. It opens with how
the story began and stands now, which is replaced each time; then all of it is
told, each part under its day (`## Mar 10`). What people wrote on the page
stays. Anyone who speaks in it, is named in the telling and has no page of
theirs gets one, with the story as its first note, visitors included, known also
by the short of their name ("ann" for "ann (night courier)"). A moment two
stories share is told in one of them. `## Linked stories`, on both pages, says
what it came out of and led to, also by way of weak stories in between. No story
is published.

**People.** Once a sim day is over and all of it has been read, what its stories
say of someone, those without a page too, is held against the page they have of
them (two notes at least), six people to a question. The model says how much it
changes how they see them, from 0 (nothing, and the page is left alone) to 3
(they are someone else to them now). Then `relation`, `## Lately` (two or three
sentences on how things are between them), at most three `## Open threads` and
`## What they think of me` are written anew in place of the old. The opening,
who someone is to them, changes only at 3, or where there is none yet. So a page
says how things stand and doesn't grow. `Lately` is shown with whoever is in
front of them or named (§7.2).

**Learning.** Then one question more, for the whole day (`learn` in
`stories/look.ts`): its stories, those they came out of, up to five older ones
that share words with them, and up to 20 lessons they learned before. The model
says what they expected and what came of it, and from that at most three
lessons: what someone is like or how something works, and what they will do
about it. Most days teach one or none. A lesson has to name the story that
taught it; one that names none of theirs is dropped.

It goes under `## What I learned` on the page of whom or what it is about
(`memory/lessons.ts`), with links to the stories it came from, so the graph runs
from people, places and things through lessons to what happened. A thing with no
page yet gets one. Lessons about themselves go in `MEMORY.md`, which is always
in front of them, with links to their stories but no list of lines. A page keeps
its last six, newest first; one that proved wrong gives way to the one that says
so. They are shown with whoever or whatever is at hand or named (§7.2).

The same answer gives `## Lately` in `MEMORY.md` (one or two sentences), and
moves the states that go by a rubric ([status](status.md)). Plans for days gone
by leave `MEMORY.md` then.

**Based on what was said.** Every block of lines keeps its chat and the first
and last message in it, by the sequence they were accepted in, which never
changes. Notes keep the blocks they were made of, so code knows what each story,
each change to a person's page and each lesson rests on, and writes it on the
page: `said: ["<chat>#<first>-<last>"]`, the last 40 (`memory/said.ts`). It
costs no question to a model. When a character asks for a story (`recall`), the
chunks that hold those lines are cues too (`PageLink.said`), at most two of
them, those that fit the question best: so they tell it by what was said, not
only by how they remember it. Only what they took in themselves comes back, and
a chat deleted since brings nothing. In passing (On your mind) a story comes
without them, since that costs prompt.

**Their first story** changes pages their author wrote, so before the first
write `MEMORY.md` and `wiki/` are copied to `.start/` ([worlds](worlds.md)).

**How easily it is recalled** (`storyActivation`), on the scale of familiarity
(§7.7): what happened counts as many uses as it was strong, and each time it
came to mind since as one more, one a day at most; all fade with sim time.

`ln( 10^(0.5·(strength − 15)/25) · hours^−0.5 + Σ hours since each recall^−0.5 )`

Hours count from its last part. So 25 points more last ten times as long. A
recall is a story shown in a real turn, or found with `recall`; a look at the
prompt counts for nothing.

**Which comes to mind** (`STORY` in `retrieve.ts`, the one place to tune it):

`cosine + 0.05·shared words + 0.03·activation + 0.03 if someone in it is there`

A story has to be about the moment (0.38 before the rest is added), however big
it was. With no vectors, words stand in for the cosine: two at least and 40% of
those searched for, or the only one. At most `MAX_STORIES` (2) from 0.45 up are
shown: how each began and stands, and its links. The full telling comes with
`recall`. Stories are ranked among themselves, out of the keyword, semantic and
link signals, so hundreds of them never crowd out other pages; the one or two
shown count toward the length like any entry.

**Looking in**: `GET /kazusa/memory/stories?agent=` (who may manage the world)
gives someone's stories, the last to move first, with their answers, strength
and page.

The part that follows is from before the decision model judged, when the chat
model scored each story in a call of its own.

**What the lab showed** (one character's two busiest saved days, Gemma 4 31B,
five runs over the same notes): 31 to 35 stories a run, 4 to 7 of them pages.
The four biggest had a page in all five, and two that an earlier version told as
one, or one of them twice, stood apart in all five. One scene was split in two
in 1 of 5 (before the rule about stays, which prevents it) and one long evening
in 3 of 5. A story's strength differs by 5 to 10 between runs, so one near 70
has a page in some and not in others. Nine people's pages over those days: 15
updates, 11 of them "a little new"; one took a shout of victory for a fact,
which `notes` now warns of.

**What this code did with the same character** (her busiest day and the night
before it, 32 hours, three runs with notes of their own; the first two still
looked for a second story in each): 25 to 28 calls to the chat model and 13 or
14 to the decision model, where one question at a time took 259, and about 4
cents. 16 to 19 stories, 6 to 9 of them pages. Her six biggest moments (a theft,
a takeover, a chase, a day's hunt for a gold card, a narrow escape, a car crash)
had a page in all three; the theft had none before. What is still wrong: an
escape and a failed surprise stayed just under 70 in all three (61 to 67). In
the last run the chase began in a second story, too weak for a page, so its page
starts partway, and under the day of an older note that was put in with it.

**What recall showed**, with stories of an earlier version (no model asked): 63
pages from the lab week, 22 questions about the big ones in other words, matched
by words alone. The right story came to mind for 21 the next day and 20 a month
on, and on 2 of 120 unrelated moments some story did. With real vectors (90 of
each character's own dated notes standing in for stories) one showed on 41 of
180 ordinary moments, prompts stayed as long, and 36 of 1,184 other entries made
room. Over twelve days, counting recalls didn't let a few take over: the most
shown one had 13, 27 and 35% of the showings, against 15, 27 and 34% uncounted.
No model has yet answered a turn with stories in it.

**What learning showed** (the same character, two saved days, one question each,
Gemma 4 31B): two lessons a day, each with the right stories and about the right
person or thing: someone she beat is slippery, so check the loot before
bragging; a gadget is glitchy, so check where it leads. An earlier wording let
one replace a lesson it had nothing to do with; the present one did not. That is
all that has been tried: not on other characters, not over weeks, and not
whether a lesson changes what they do.

**Cost**: the run above came to 0.3 cents a look with all that follows from it.
Over five saved days characters looked back 1.5 times a day on average, so
stories for all 171 should cost about a dollar a day with Gemma 4 31B, the
question on what a day taught them (0.03 cents each) included. That is worked
out from one character; no world has run with everyone's stories. What a night
over the day used to cost was never measured. Setting 200 messages aside takes
22 ms of the main thread.

## 10. What's hard

1. **Retrieval quality.** Fusion weights and cut-offs are guesses without the
   evaluation set; keeping it current is the real cost of owning retrieval.
2. **Entity linking.** Nicknames ("Cath Palug"), first names alone, shared
   family names (Momoi and Midori Saiba). Graph proximity to the current seeds
   breaks ties.
3. **Drift over many nights.** Telephone-game impressions, inflating certainty,
   growing pages. Caps and the lines each page rests on (`said`, §7.8) are the
   guards; watch them live. Also watch for guesses drifting back into mirrors of
   the character's own view (§3.5): compare the two sections across a cast.
4. **Concurrent writers.** `remember`, stories, Location and a human editor on
   one file: operations plus the hash check (§7.4).
5. **Depth correctness.** Defaults that surprise the author. The explainer is
   the mitigation; without it, authoring by rules is just a different headache.
6. **Plumbing.** Embedding latency in the turn path (lexical fallback on
   failure), a full re-embed on model change.

Not hard: BM25 (FTS5), vectors at this scale, the graph from front matter, the
note format.

## 11. Open questions

- Sightings name everyone (`location.md` §4.5), so strangers' names leak. Should
  an unknown person be "a Gehenna student with a red armband" until introduced?
- Verify before building: `subagent.complete` with the deployed model; that
  `MEMORY.md` bootstrap injection works with the memory slot off; the embedding
  provider factory signatures.
- Are the anchor depths right (school → familiar)? Tune after backfill with the
  footprint view.

## 12. Decision log

- **No memory-wiki**: a vault is global or per-agent, never both; vault init
  writes `AGENTS.md` into the workspace; its tools are out of world.
- **No memory-lancedb-pro**: it is a memory-slot plugin built for an assistant
  remembering a user. It has no graph, indexes only `MEMORY.md`, `memory/` and
  sessions, runs decay and dreaming on wall-clock time, and its write side
  (extraction, dreaming) can't be bent to sleep in a character's voice without a
  fork. The pieces we'd use (hybrid search) are a small part of it; the SDK
  already exposes embeddings, SQLite and chunking.
- **No memory-core**: its index can't share one world wiki across agents without
  embedding it per agent, and its dreaming has the wrong clock, voice and
  selection signal.
- **Depth over exclusive lore** (openrp's model): binary common/exclusive can't
  say "a Trinity student has heard of the Prefects but can't find their office".
- **Notes over `claims:` YAML**: one readable line carries date, source and
  certainty, and an author can edit it without learning a schema.
- **Second-order beliefs as their own section** (2026-10-29): characters guess
  what others think of them instead of assuming it mirrors their own feelings.
  This keeps interactions from going uniformly polite and alike, and it costs
  only a section and a skill paragraph because personal wikis are already
  private and asymmetric.
- **Beliefs shadow canon** (2026-10-30): a personal lead replaces the world's
  lead in the prompt, even when both exist. Showing both would quietly correct
  wrong beliefs and spend tokens; `recall` and experience are how a character
  learns.
- **Familiarity is ACT-R base-level activation over day-long episodes**: it is
  the standard model of how recency and frequency combine, it fades on sim time,
  and counting an episode once is what makes regular contact outweigh one long
  evening. It ranks; it never decides what a character knows.
- **Retrieval searches what was perceived**: Kazusa's own wording (check-ins,
  the closing reminder) is shared by every character and matches the wrong
  pages. A check-in searches the activity and the day's plans instead.
- **Keyword-only pages need a subject, not a word**: rank fusion only orders, so
  the top keyword hit scored the same whether it matched "joint pain" or
  "activity". Matching two query words (half, for what they've merely heard of)
  is the floor; their own pages need one.
- **Relationships only in personal pages**: a relationship written in
  `IDENTITY.md` or `SOUL.md` reaches the system prompt but can never be
  retrieved, ranked or updated by stories, and repeats what the page says.
- **`plugins.slots.memory: "none"`, not our plugin**: claiming the slot would
  mean building a host memory capability for features we removed on purpose.
  `skipBootstrap` only stops files being created, not read.
- **Stories are found by amount, not at bedtime** (2026-12-28): going over a day
  in the turn that goes to bed missed those who never sleep, and any fixed hour
  cuts talks in half (48% of the time, every six hours). Counting what is new
  needs neither sleep nor quiet.
- **A model answers plain questions; code decides what lasts** (2026-12-28): how
  long something will be remembered is a hard question for a small model. Six
  things it can see in the notes are not, and their weights can be fitted again
  without asking it anything.
- **The decision model judges stories** (2026-12-29): scoring was one call to
  the chat model for each story a look touched. Jev answers it for all of them
  in one, ranks them as well, and gives no text to misread.
- **The decision model links stories** (2026-12-29): the chat model links only a
  story it has just begun, and on a saved night and day no two pages were
  linked, since a weak story stood between them. A page also left out what "is
  told somewhere else" when that story had no page, so a theft was told nowhere.
- **Nothing cuts a story in two** (2026-12-29): notes and stories in one answer
  keep events apart by themselves. A step that then looked for a second story
  made seven cuts in two saved days, and five of them broke up one event: a
  heist, a takeover, a delivery.
- **One answer a look, and a page once a story pauses** (2026-12-29): notes,
  stories and titles come in one answer, at most every three hours, and a page
  is written when nothing more comes of its story. A busy day and night went
  from 259 calls to 25, and more of the big moments held together.
- **Stories are made of notes** (2026-12-29): a look that found the stories in
  the lines, joined parts and read unfinished ones again told some events twice
  and gave dull ones pages. Short notes are placed instead, and every story is
  scored again as a whole when it goes on: everything is kept, and only what
  makes a good read gets a page.
- **No nightly pass, and no `reflect`** (2026-12-29): what it was for is that
  characters learn from what they live through, and stories already hold what
  that was. One question a day over them does it, in place of a turn with a tool
  of its own, whole pages in the prompt and a model that had to be kept from
  rewriting them. Dreams, day pages, goals rewritten at night and undoing a
  night went with it.
- **Pages say what they rest on** (2026-12-29): a memory written by a small
  model from notes drifts from what happened, and nobody could tell where. The
  lines are known to code all along; writing them down is free, and lets
  `recall` answer with them.
- **Stories are pages, not a store beside the wiki** (2026-12-28): they are
  linked, searched, shown and edited like everything else a character knows. How
  strong one was and how often it was recalled only rank it among what fits the
  moment, in code, so it can be tuned without writing any page again.
