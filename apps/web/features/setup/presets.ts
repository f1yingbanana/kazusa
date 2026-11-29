import type { WorldCharacter, WorldOption } from "@/lib/setup/setup";

type Preset = {
  name: string;
  cast: readonly string[];
  roles: readonly string[];
  scene?: string;
};

const kivotosRoles = ["airi-kurimura", "kei-tendou", "minori-yasumori"];

const presets: Readonly<Record<string, readonly Preset[]>> = {
  "blue-archive": [
    {
      name: "Foreclosure Task Force",
      scene: "/onboarding/abydos.webp",
      cast: [
        "hoshino-takanashi",
        "shiroko-sunaookami",
        "nonomi-izayoi",
        "serika-kuromi",
        "ayane-okusora",
      ],
      roles: kivotosRoles,
    },
    {
      name: "Game Development Department",
      scene: "/onboarding/millennium.webp",
      cast: ["yuzu-hanaoka", "momoi-saiba", "midori-saiba", "aris-tendou"],
      roles: kivotosRoles,
    },
  ],
  "elden-ring": [
    {
      name: "Ranni’s circle",
      cast: ["ranni", "blaidd", "iji", "seluvis"],
      roles: ["melina", "alexander"],
    },
    {
      name: "Roundtable Hold",
      cast: ["gideon-ofnir", "nepheli-loux", "fia", "roderika"],
      roles: ["blaidd", "melina", "alexander"],
    },
  ],
  "genshin-impact": [
    {
      name: "Knights of Favonius",
      cast: ["jean", "kaeya", "lisa", "amber"],
      roles: ["bennett", "fischl", "collei"],
    },
    {
      name: "Sumeru friends",
      cast: ["alhaitham", "kaveh", "cyno", "sethos"],
      roles: ["amber", "kaeya", "collei"],
    },
  ],
};

export const OBSERVER = ":observer";

export function worldCover(id: string) {
  const covers: Readonly<Record<string, string>> = {
    "blue-archive": "kivotos",
    "elden-ring": "elden-ring",
    "genshin-impact": "genshin-indigo",
  };
  return covers[id] ? `/onboarding/${covers[id]}.png` : undefined;
}

export function startingGroups(world: WorldOption) {
  const characters = new Map(
    world.characters.map((character) => [character.id, character]),
  );
  const resolve = (ids: readonly string[]) =>
    ids
      .map((id) => characters.get(id))
      .filter((character): character is WorldCharacter => Boolean(character));
  return (presets[world.id] ?? []).flatMap(({ name, cast, roles, scene }) => {
    const members = resolve(cast);
    if (members.length !== cast.length) return [];
    return [
      {
        name,
        scene: scene ?? worldCover(world.id),
        members,
        roles: resolve(roles.filter((id) => !cast.includes(id))),
      },
    ];
  });
}

export type StartingGroup = ReturnType<typeof startingGroups>[number];
