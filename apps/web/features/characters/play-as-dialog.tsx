"use client";

import type { CharacterSummary } from "@kazusa/client";
import { EyeIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "@/ui/toast";
import { useCast, useCharacters } from "@/hooks/use-characters";
import { usePlay } from "@/hooks/use-play";
import { useSources } from "@/lib/source/provider";
import { firstName } from "@/lib/format";
import { closePlayDialog, useUiStore } from "@/lib/state/ui-store";
import { Button } from "@/ui/button";
import { Dialog, DialogClose, DialogPanel } from "@/ui/dialog";
import { CharacterChooser, NOBODY, type Nobody } from "./character-chooser";

const OBSERVER: Nobody = {
  group: "Watch",
  label: "Observer",
  sub: "Watch without playing anyone",
  summary:
    "See everything, everywhere, and talk to nobody but the world's console.",
  icon: <EyeIcon />,
};

/**
 * Who the person is in the world: one of the cast, or nobody, watching. The
 * list chooses, the side says who that is and what the switch does to whoever
 * is left, and the button names the act.
 */
export function PlayAsDialog() {
  const { open, pick } = useUiStore((state) => state.playDialog);
  const [switching, setSwitching] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !switching) closePlayDialog();
      }}
    >
      {open ? (
        <PlayAsForm
          pick={pick}
          switching={switching}
          setSwitching={setSwitching}
        />
      ) : null}
    </Dialog>
  );
}

function PlayAsForm({
  pick,
  switching,
  setSwitching,
}: {
  pick?: string | undefined;
  switching: boolean;
  setSwitching: (switching: boolean) => void;
}) {
  const { byId } = useCharacters();
  const cast = useCast();
  const { player, watching, play } = usePlay();
  const { world } = useSources();
  const systemAgent = world?.console?.member;
  const current = watching ? undefined : byId.get(player.id);
  const [chosen, setChosen] = useState(pick ?? current?.id ?? NOBODY);

  const next = chosen === NOBODY ? undefined : byId.get(chosen);
  const playedElsewhere = (one: CharacterSummary) =>
    Boolean(one.status?.playedBy) && one.id !== current?.id;
  const elsewhere = Boolean(next && playedElsewhere(next));
  const isSystemAgent = next !== undefined && next.id === systemAgent;
  const unchanged = (next?.id ?? NOBODY) === (current?.id ?? NOBODY);
  const rowOf = (one: CharacterSummary) =>
    one.id === systemAgent
      ? { sub: "The system agent", disabled: true }
      : playedElsewhere(one)
        ? { sub: "Played by someone else", disabled: true }
        : one.id === current?.id
          ? { sub: "You play them now" }
          : {};
  const outcome = (next: CharacterSummary | undefined) =>
    next && next.id === systemAgent
      ? `${firstName(next.name)} is the system agent. Pick someone else for that in Settings first.`
      : next && playedElsewhere(next)
        ? `${firstName(next.name)} is already being played by someone else.`
        : (next?.id ?? NOBODY) === (current?.id ?? NOBODY)
          ? next
            ? `You play ${firstName(next.name)} now.`
            : "You're watching now."
          : [
              next
                ? `You take over ${firstName(next.name)}: they say and do only what you choose, and become active if they were inactive.`
                : "You stop playing and watch.",
              current
                ? `${firstName(current.name)} goes back to thinking for themselves, after looking back on what you did as them.`
                : "",
            ]
              .filter(Boolean)
              .join(" ");

  async function confirm() {
    if (!play || unchanged || elsewhere || isSystemAgent) return;
    setSwitching(true);
    try {
      await play(next?.id ?? null);
      closePlayDialog();
    } catch (error) {
      toast.error("Couldn't switch", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSwitching(false);
    }
  }

  return (
    <DialogPanel
      title="Play as character"
      description="Be someone in the world, or watch it."
      size="lg"
      full
      className="sm:h-[min(34rem,90dvh)]"
      footer={
        <>
          <DialogClose render={<Button tone="ghost" disabled={switching} />}>
            Cancel
          </DialogClose>
          <Button
            tone="primary"
            disabled={!play || unchanged || elsewhere || isSystemAgent}
            pending={switching}
            onClick={() => void confirm()}
          >
            Confirm
          </Button>
        </>
      }
    >
      <CharacterChooser
        label="Who to play"
        group="Play"
        nobody={OBSERVER}
        cast={cast}
        value={chosen}
        onValueChange={setChosen}
        rowOf={rowOf}
        outcome={outcome}
      />
    </DialogPanel>
  );
}
