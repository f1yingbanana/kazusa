// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "use-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import type { DisplayMessage } from "@/lib/source/chats/runs";
import { useOpenedVoices } from "@/lib/state/opened-voices";
import { VoiceMessageLine } from "./voice-message-line";

const mocks = vi.hoisted(() => ({
  canHear: undefined as boolean | undefined,
  speakLine: vi.fn(),
  playVoice: vi.fn(),
}));
vi.mock("@/hooks/use-voice", () => ({ useCanHear: () => mocks.canHear }));
vi.mock("@/lib/source/voice/http", () => ({ speakLine: mocks.speakLine }));
vi.mock("@/lib/voice/player", () => ({
  playVoice: mocks.playVoice,
  stopVoice: vi.fn(),
  allowVoice: vi.fn(),
}));

const words = "He sat on the cake.";
const show = () =>
  render(
    createElement(IntlProvider, {
      locale: "en",
      messages: messagesFor("en"),
      timeZone: "UTC",
      children: createElement(VoiceMessageLine, {
        side: "start",
        tone: "theirs",
        message: {
          id: "m1",
          senderId: "akane",
          text: words,
          type: "voice",
          voice: { sound: "giggling" },
        } as DisplayMessage,
      }),
    }),
  );

describe("VoiceMessageLine", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.canHear = true;
    useOpenedVoices.setState({ ids: [], looks: {} });
  });
  afterEach(cleanup);

  it("keeps its words until it is played, and shows them from then on", async () => {
    mocks.speakLine.mockResolvedValue(new Blob(["wav"]));
    mocks.playVoice.mockResolvedValue(true);
    const { unmount } = show();
    expect(document.body.textContent).not.toContain(words);
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /play/i })),
    );
    expect(document.body.textContent).toContain(words);
    expect(document.body.textContent).not.toContain("giggling");
    unmount();
    show();
    expect(document.body.textContent).toContain(words);
  });

  it("opens its words for whoever can't listen now, without making audio", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /words/i }));
    expect(document.body.textContent).toContain(words);
    expect(mocks.speakLine).not.toHaveBeenCalled();
  });

  it("is its words, and how they sounded, where it can't be played", () => {
    mocks.canHear = false;
    show();
    expect(document.body.textContent).toContain(words);
    expect(document.body.textContent).toContain("giggling");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
