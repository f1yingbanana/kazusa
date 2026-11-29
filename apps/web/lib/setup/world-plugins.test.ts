import { describe, expect, it } from "vitest";
import { mergeWorldPlugins } from "./world-plugins";

describe("world plugin configuration", () => {
  it("merges entry settings without discarding host fields or mutating the base", () => {
    const base = {
      allow: ["kazusa", "provider"],
      slots: { contextEngine: "kazusa" },
      entries: { provider: { enabled: true, config: { keep: 1, change: 1 } } },
    };
    const result = mergeWorldPlugins(base, {
      entries: {
        provider: { config: { change: 2 } },
        duty: { enabled: false },
      },
    });
    expect(result.entries?.provider).toEqual({
      enabled: true,
      config: { keep: 1, change: 2 },
    });
    expect(result.slots).toEqual(base.slots);
    expect(result.allow).toEqual(["kazusa", "provider", "duty"]);
    expect(base.entries.provider.config.change).toBe(1);
  });

  it("does not introduce an allow list when the host and world omit one", () => {
    expect(
      mergeWorldPlugins(
        { entries: { kazusa: {} } },
        {
          entries: { duty: { enabled: true } },
        },
      ).allow,
    ).toBeUndefined();
  });
});
