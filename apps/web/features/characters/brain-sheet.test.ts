// @vitest-environment jsdom
import type { BrainTurn } from "@kazusa/client";
import { cleanup } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "@/lib/i18n/testing";
import { TurnCard } from "./brain-sheet";

const show = (turn: Partial<BrainTurn>): string =>
  render(
    createElement(TurnCard, {
      turn: { id: "t", prompts: ["wake up"], calls: [], ...turn },
    }),
  ).container.textContent ?? "";

afterEach(cleanup);

describe("a turn with no model calls", () => {
  it("says it's waiting, and nothing about how it ended", () => {
    expect(show({ run: "waiting" })).toBe("wake upWaiting to start");
  });
  it("says it's thinking", () => {
    expect(show({ run: "thinking" })).toBe("wake upThinking");
  });
  it("says it ended once its run is over", () => {
    expect(show({})).toBe("Ended without doing anythingwake up");
  });
  it("says why it failed", () => {
    expect(show({ error: "No API key" })).toBe("Failedwake upNo API key");
  });
});

it("counts the model calls of a turn that made some", () => {
  expect(show({ calls: [{ id: "c", steps: [] }] })).toContain("1 model call");
});
