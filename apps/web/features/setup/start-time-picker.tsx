"use client";

import { useTranslations } from "use-intl";
import { useFormatters } from "@/lib/i18n/format";
import { simPhase } from "@/lib/time/sim";
import { DaySlider } from "@/ui/day-slider";
import { DateField, TimeField } from "@/ui/field";
import { MonthCalendar } from "@/ui/month-calendar";

const pad = (value: number) => String(value).padStart(2, "0");

/** This moment on the viewer's own clock, as a world's start is written. */
export function startNow(now = new Date()): string {
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  return `${date.map(pad).join("-")}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Characters can't be told of anything at or before this moment. */
const EPOCH = "1970-01-01T00:00";

export const canStartAt = (value: string) => value > EPOCH;

/** When a new world's time begins, as `YYYY-MM-DDTHH:mm` on its own clock. */
export function StartTimePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("setup.startTimePicker");
  const fmt = useFormatters();
  const [date, time] = value.split("T");
  const setDate = (next: string | null) => next && onChange(`${next}T${time}`);
  const setTime = (next: string | null) => next && onChange(`${date}T${next}`);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-7">
      <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
        <DateField
          label={t("date")}
          value={date}
          onValueChange={setDate}
          error={canStartAt(value) ? undefined : t("tooEarly")}
        />
        <TimeField label={t("time")} value={time} onValueChange={setTime} />
      </div>
      <div className="flex flex-col gap-3 sm:grid sm:min-h-0 sm:flex-1 sm:grid-cols-[minmax(0,1fr)_21rem] sm:gap-4">
        <DaySlider
          label={t("timeOfDay")}
          value={time}
          onValueChange={setTime}
          className="h-44 rounded-[1.25rem] inset-ring inset-ring-ui-line/70 sm:h-auto"
        >
          <span className="text-sm font-bold text-ui-ink">
            {fmt.phase(simPhase(Date.parse(`${value}Z`)))}
          </span>
        </DaySlider>
        <MonthCalendar
          value={date}
          onValueChange={setDate}
          min={EPOCH.slice(0, 10)}
          className="rounded-[1.25rem] p-3 inset-ring inset-ring-ui-line/70"
        />
      </div>
    </div>
  );
}
