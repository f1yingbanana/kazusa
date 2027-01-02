"use client";

import type { CharacterSummary } from "@kazusa/client";
import { XIcon } from "lucide-react";
import { useSelection } from "@/hooks/use-selection";
import { shortName } from "@/lib/format";
import { IconButton } from "@/ui/button";
import { Tooltip } from "@/ui/tooltip";
import { CharacterAvatar } from "./character-avatar";

/** Someone's face and first name in a row of people; opens them. */
export function PersonChip({ person }: { person: CharacterSummary }) {
  const [, select] = useSelection();
  return (
    <Tooltip label={person.name} names>
      <button
        type="button"
        className="inline-flex items-center gap-1.5 rounded-full bg-ui-tint py-0.5 ps-0.5 pe-2.5 text-[0.8125rem] font-bold hover:inset-ring-2 hover:inset-ring-ui-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-primary"
        onClick={() => void select({ kind: "character", id: person.id })}
      >
        <CharacterAvatar
          id={person.id}
          name={person.name}
          avatarUrl={person.avatarUrl}
          kind={person.kind}
          size="sm"
          decorative
        />
        <span>{shortName(person)}</span>
      </button>
    </Tooltip>
  );
}

/** Someone picked, whose × takes them out again. */
export function PickedPersonChip({
  person,
  removeLabel,
  onRemove,
}: {
  person: CharacterSummary;
  removeLabel: string;
  onRemove: () => void;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-ui-tint p-0.5 text-[0.8125rem] font-bold">
      <CharacterAvatar
        id={person.id}
        name={person.name}
        avatarUrl={person.avatarUrl}
        kind={person.kind}
        size="sm"
        decorative
      />
      <span className="truncate">{person.name}</span>
      <IconButton
        label={removeLabel}
        size="sm"
        className="-ms-1 size-7"
        onClick={onRemove}
      >
        <XIcon aria-hidden />
      </IconButton>
    </span>
  );
}
