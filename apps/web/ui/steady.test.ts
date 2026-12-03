// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { installSteadyAnimations } from "./steady";

function fakeAnimation(name: string, iterations: number) {
  return {
    animationName: name,
    startTime: 123 as number | null,
    finished: false,
    effect: { getTiming: () => ({ iterations }) },
    finish() {
      this.finished = true;
    },
  };
}

function fire(target: Element, type: string, animationName: string) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "animationName", { value: animationName });
  target.dispatchEvent(event);
}

let stop = () => {};
afterEach(() => {
  stop();
  document.body.innerHTML = "";
});

describe("installSteadyAnimations", () => {
  it("locks a looping animation in a steady list to the document's clock, and plays a one-off once", () => {
    stop = installSteadyAnimations();
    document.body.innerHTML =
      '<div data-steady><ul><li id="ring"></li><li id="group"></li></ul></div><p id="outside"></p>';
    const ring = fakeAnimation("ui-pulse", Infinity);
    const enter = fakeAnimation("ui-enter", 1);
    const elsewhere = fakeAnimation("ui-pulse", Infinity);
    const set = (id: string, animation: object) =>
      Object.assign(document.getElementById(id)!, {
        getAnimations: () => [animation],
      });
    set("ring", ring);
    set("group", enter);
    set("outside", elsewhere);

    fire(document.getElementById("ring")!, "animationstart", "ui-pulse");
    expect(ring.startTime).toBe(0);
    // Its first entrance plays; moved later, it doesn't play again.
    const group = document.getElementById("group")!;
    fire(group, "animationstart", "ui-enter");
    expect(enter.finished).toBe(false);
    fire(group, "animationend", "ui-enter");
    fire(group, "animationstart", "ui-enter");
    expect(enter.finished).toBe(true);
    // Outside a steady list nothing is touched.
    fire(document.getElementById("outside")!, "animationstart", "ui-pulse");
    expect(elsewhere.startTime).toBe(123);
  });
});
