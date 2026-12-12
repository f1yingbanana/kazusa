import type { WorldCharacter, WorldOption } from "@/lib/setup/setup";

export function startingGroups(world: WorldOption) {
  const characters = new Map(
    world.characters.map((character) => [character.id, character]),
  );
  return (world.startingGroups ?? []).flatMap(({ name, ids }) => {
    const members = ids.flatMap((id) => characters.get(id) ?? []);
    return members.length ? [{ name, members }] : [];
  });
}

export type StartingGroup = ReturnType<typeof startingGroups>[number];
