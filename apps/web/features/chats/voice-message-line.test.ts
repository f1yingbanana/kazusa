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
  seekVoice: vi.fn(),
  resumeVoice: vi.fn(),
}));
vi.mock("@/hooks/use-voice", () => ({ useCanHear: () => mocks.canHear }));
vi.mock("@/lib/source/voice/http", () => ({ speakLine: mocks.speakLine }));
vi.mock("@/lib/voice/player", () => ({
  playVoice: mocks.playVoice,
  seekVoice: mocks.seekVoice,
  resumeVoice: mocks.resumeVoice,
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

  it("moves while it plays, held until let go, keeping the words said", async () => {
    mocks.speakLine.mockResolvedValue(new Blob(["wav"]));
    mocks.playVoice.mockReturnValue(new Promise(() => {}));
    show();
    // Nothing to move in one never heard.
    expect(screen.queryByRole("slider")).toBeNull();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /play/i })),
    );
    const report = mocks.playVoice.mock.calls[0][1] as (
      fraction: number,
      seconds: number,
    ) => void;
    act(() => report(0.6, 10));
    const said = document.querySelector("p")?.firstChild?.textContent;
    expect(said?.length).toBeGreaterThan(4);
    const slider = screen.getByRole("slider", { name: "Position" });
    act(() => slider.focus());
    fireEvent.keyDown(slider, { key: "Home" });
    expect(mocks.seekVoice).toHaveBeenLastCalledWith(0);
    expect(mocks.resumeVoice).not.toHaveBeenCalled();
    fireEvent.keyUp(slider, { key: "Home" });
    expect(mocks.resumeVoice).toHaveBeenCalledOnce();
    expect(document.querySelector("p")?.firstChild?.textContent).toBe(said);
    expect(mocks.playVoice).toHaveBeenCalledOnce();
  });

  it("plays from where it is pressed, once it was opened", async () => {
    useOpenedVoices.setState({ ids: ["m1"], looks: {} });
    mocks.speakLine.mockResolvedValue(new Blob(["wav"]));
    mocks.playVoice.mockReturnValue(new Promise(() => {}));
    show();
    const slider = screen.getByRole("slider", { name: "Position" });
    act(() => slider.focus());
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(mocks.speakLine).not.toHaveBeenCalled();
    await act(async () => fireEvent.keyUp(slider, { key: "ArrowRight" }));
    const from = mocks.playVoice.mock.calls[0][2] as number;
    expect(from).toBeGreaterThan(0);
    expect(from).toBeLessThan(0.1);
    // Its words were already out.
    expect(document.body.textContent).toContain(words);
  });

  it("isn't played, or moved, by a touch that scrolls the chat", async () => {
    useOpenedVoices.setState({ ids: ["m1"], looks: {} });
    show();
    const control = document.querySelector('[data-slot="slider-control"]')!;
    control.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    const track = document.querySelector('[data-slot="slider-track"]')!;
    track.getBoundingClientRect = () => new DOMRect(0, 0, 100, 20);
    const touch = {
      pointerId: 7,
      pointerType: "touch",
      isPrimary: true,
      clientX: 50,
    };
    fireEvent.pointerDown(control, { ...touch, button: 0, buttons: 1 });
    const slider = screen.getByRole<HTMLInputElement>("slider");
    expect(Number(slider.value)).toBeGreaterThan(0);
    await act(async () => fireEvent.pointerCancel(control, touch));
    expect(slider.value).toBe("0");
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
