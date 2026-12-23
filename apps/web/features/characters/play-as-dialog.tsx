"use client";

import type { CharacterSummary } from "@kazusa/client";
import { EyeIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslations } from "use-intl";
import { toast } from "@/ui/toast";
import { useCast, useCharacters } from "@/hooks/use-characters";
import { usePlay } from "@/hooks/use-play";
import { useSources } from "@/lib/source/provider";
import { firstName } from "@/lib/format";
import { closePlayDialog, useUiStore } from "@/lib/state/ui-store";
import { Button } from "@/ui/button";
import { Dialog, DialogClose, DialogPanel } from "@/ui/dialog";
import { CharacterChooser, NOBODY, type Nobody } from "./character-chooser";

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
  const t = useTranslations("characters.playAs");
  const { byId } = useCharacters();
  const cast = useCast();
  const { player, watching, play } = usePlay();
  const { world } = useSources();
  const systemAgent = world?.console?.member;
  const current = watching ? undefined : byId.get(player.id);
  const [chosen, setChosen] = useState(pick ?? current?.id ?? NOBODY);

  const observer = useMemo<Nobody>(
    () => ({
      group: t("observer.group"),
      label: t("observer.label"),
      sub: t("observer.sub"),
      summary: t("observer.summary"),
      icon: <EyeIcon />,
    }),
    [t],
  );

  const next = chosen === NOBODY ? undefined : byId.get(chosen);
  const playedElsewhere = (one: CharacterSummary) =>
    Boolean(one.status?.playedBy) && one.id !== current?.id;
  const elsewhere = Boolean(next && playedElsewhere(next));
  const isSystemAgent = next !== undefined && next.id === systemAgent;
  const unchanged = (next?.id ?? NOBODY) === (current?.id ?? NOBODY);
  const rowOf = (one: CharacterSummary) =>
    playedElsewhere(one)
      ? { sub: t("playedBySomeoneElse"), disabled: true }
      : {};
  const outcome = (target: CharacterSummary | undefined) => {
    if (target && target.id === systemAgent)
      return t("outcome.systemAgent", { name: firstName(target.name) });
    if (target && playedElsewhere(target))
      return t("outcome.playedElsewhere", { name: firstName(target.name) });
    if ((target?.id ?? NOBODY) === (current?.id ?? NOBODY))
      return target
        ? t("outcome.alreadyPlaying", { name: firstName(target.name) })
        : t("outcome.alreadyWatching");
    if (target && current)
      return t("outcome.takeOverFrom", {
        next: firstName(target.name),
        current: firstName(current.name),
      });
    if (target) return t("outcome.takeOver", { name: firstName(target.name) });
    if (current)
      return t("outcome.stopPlayingFrom", {
        current: firstName(current.name),
      });
    return t("outcome.stopPlaying");
  };

  async function confirm() {
    if (!play || unchanged || elsewhere || isSystemAgent) return;
    setSwitching(true);
    try {
      await play(next?.id ?? null);
      closePlayDialog();
    } catch (error) {
      toast.error(t("switchError"), {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSwitching(false);
    }
  }

  return (
    <DialogPanel
      title={t("title")}
      description={t("description")}
      size="lg"
      full
      className="sm:h-[min(34rem,90dvh)]"
      footer={
        <>
          <DialogClose render={<Button tone="ghost" disabled={switching} />}>
            {t("cancel")}
          </DialogClose>
          <Button
            tone="primary"
            disabled={!play || unchanged || elsewhere || isSystemAgent}
            pending={switching}
            onClick={() => void confirm()}
          >
            {t("confirm")}
          </Button>
        </>
      }
    >
      <CharacterChooser
        label={t("chooserLabel")}
        group={t("chooserGroup")}
        nobody={observer}
        cast={cast}
        value={chosen}
        onValueChange={setChosen}
        you={current?.id}
        rowOf={rowOf}
        outcome={outcome}
      />
    </DialogPanel>
  );
}
