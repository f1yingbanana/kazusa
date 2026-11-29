"use client";

import type { ComponentProps } from "react";
import { Button } from "@/ui/button";

type SetupActionProps = Pick<
  ComponentProps<typeof Button>,
  "children" | "disabled" | "pending" | "onClick"
>;

// StarBorder, adapted from React Bits for Kazusa's existing pill button.
function StarBorder() {
  return (
    <span className="setup-star-border" aria-hidden="true">
      <svg className="setup-star-track">
        {[40, 28, 16, 5].map((length, index) => (
          <rect
            key={length}
            pathLength={100}
            strokeDasharray={`${length} ${100 - length}`}
            opacity={(index + 1) / 4}
          />
        ))}
      </svg>
    </span>
  );
}

export function SetupAction({
  children,
  disabled,
  pending,
  onClick,
}: SetupActionProps) {
  return (
    <Button
      tone="primary"
      className="setup-action"
      disabled={disabled}
      pending={pending}
      onClick={onClick}
    >
      <StarBorder />
      {children}
    </Button>
  );
}
