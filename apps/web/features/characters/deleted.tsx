"use client";

import type { DeletedCharacter } from "@kazusa/client";
import { useCallback, useState } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { useCastChange } from "@/hooks/use-characters";
import { restoreCharacter } from "@/lib/source/characters/http";
import { Avatar } from "@/ui/avatar";
import { Button } from "@/ui/button";
import { Dialog, DialogPanel } from "@/ui/dialog";
import { toast } from "@/ui/toast";

/** Restores someone deleted, saying how it went; whether they are back. */
export function useRestoreCharacter() {
  const t = useTranslations("characters.deleted");
  const change = useCastChange();
  return useCallback(
    async ({ id, name }: Pick<DeletedCharacter, "id" | "name">) => {
      try {
        await change(() => restoreCharacter(id));
        toast.success(t("restored", { name }));
        return true;
      } catch (failure) {
        toast.error(t("error", { name }), {
          description:
            failure instanceof Error ? failure.message : String(failure),
        });
        return false;
      }
    },
    [change, t],
  );
}

/** Everyone deleted, to be restored; it closes once nobody is left. */
export function DeletedCharactersDialog({
  open,
  onOpenChange,
  deleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deleted: readonly DeletedCharacter[];
}) {
  const t = useTranslations("characters.deleted");
  const format = useFormatter();
  const restore = useRestoreCharacter();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open && deleted.length > 0}
      dismissible={!busy}
      onOpenChange={onOpenChange}
    >
      <DialogPanel title={t("title")} closable={!busy}>
        <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1">
          {deleted.map((one) => (
            <li
              key={one.id}
              className="flex items-center gap-3 rounded-2xl bg-ui-ground px-3.5 py-3 inset-ring inset-ring-ui-line"
            >
              <Avatar name={one.name} src={one.avatarUrl} decorative />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="truncate font-bold">{one.name}</p>
                <p className="text-xs text-ui-soft">
                  {t("when", {
                    ago: format.relativeTime(new Date(one.at), new Date()),
                  })}
                </p>
              </div>
              <Button
                size="sm"
                tone="soft"
                aria-label={t("restoreNamed", { name: one.name })}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  if ((await restore(one)) && deleted.length === 1)
                    onOpenChange(false);
                  setBusy(false);
                }}
              >
                {t("restore")}
              </Button>
            </li>
          ))}
        </ul>
      </DialogPanel>
    </Dialog>
  );
}
