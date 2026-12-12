"use client";

import type { WorldDownload } from "@/lib/run-script";

/** Roughly how long is left, once enough has come in to tell. */
function remaining(download: WorldDownload): string | null {
  if (download.percent < 5 || download.percent >= 100) return null;
  const elapsed = download.updatedAt - download.startedAt;
  const left = (elapsed / download.percent) * (100 - download.percent);
  const minutes = Math.round(left / 60_000);
  if (minutes < 1) return "less than a minute left";
  return minutes === 1
    ? "about a minute left"
    : `about ${minutes} minutes left`;
}

/** A template's download as git reports it: a bar, a percent, time left. */
export function DownloadProgress({
  title,
  download,
}: {
  title: string;
  download: WorldDownload | undefined;
}) {
  const percent = download?.percent ?? 0;
  const indeterminate = !download || download.stage === "preparing";
  const status = !download
    ? "Starting…"
    : download.stage === "preparing"
      ? "Getting ready…"
      : download.stage === "updating" || download.stage === "checking"
        ? "Unpacking…"
        : [`${percent}%`, remaining(download)].filter(Boolean).join(" · ");

  return (
    <div className="world-transfer">
      <div className="world-transfer-status" role="status">
        <span>downloading resource...</span>
        <span>{status}</span>
      </div>
      <div
        className="world-transfer-track"
        role="progressbar"
        aria-label={`Downloading ${title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : percent}
        aria-valuetext={status}
      >
        <div
          className="world-transfer-fill"
          data-pending={indeterminate || undefined}
          style={{ width: indeterminate ? "19.8%" : percent + "%" }}
        />
      </div>
    </div>
  );
}
