import { describe, expect, it, vi } from "vitest";
import { ensureInOwnCatalog } from "./own-catalog.ts";

type Load = NonNullable<Parameters<typeof ensureInOwnCatalog>[2]>;

const KNOWN = {
  id: "zai/glm-5.3-flash",
  name: "GLM 5.3 Flash",
  provider: "openrp",
};

const loader = () => vi.fn<Load>(async () => [KNOWN]);

describe("ensureInOwnCatalog", () => {
  it("only reads the catalog when it has the model", async () => {
    const load = loader();
    await ensureInOwnCatalog("airi", "openrp/zai/glm-5.3-flash", load);
    expect(load.mock.calls).toEqual([[{ agentId: "airi", readOnly: true }]]);
  });

  it("asks a missing model's provider again, for that character only", async () => {
    const load = loader();
    await ensureInOwnCatalog("airi", "openrp/venice/mistral-5-nano", load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(load).toHaveBeenLastCalledWith({
      agentId: "airi",
      refreshFullCatalog: true,
      providerDiscoveryProviderIds: ["openrp"],
    });
  });
});
