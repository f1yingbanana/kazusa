import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAuth, resolveAuthToken, sendFile } from "./helpers.ts";

const apiWith = (token?: string) =>
  ({
    config: token ? { gateway: { auth: { token } } } : {},
  }) as unknown as OpenClawPluginApi;

describe("Gateway token", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("comes from the environment when the config has none", () => {
    vi.stubEnv("OPENCLAW_GATEWAY_TOKEN", "from-env");
    expect(resolveAuthToken(apiWith())).toBe("from-env");
    expect(resolveAuthToken(apiWith("from-config"))).toBe("from-config");
  });

  it("refuses a request without it", () => {
    const request = (authorization?: string) =>
      ({ headers: { authorization }, url: "/kazusa/send" }) as IncomingMessage;
    expect(checkAuth(request(), "secret")).toBe(false);
    expect(checkAuth(request("Bearer wrong"), "secret")).toBe(false);
    expect(checkAuth(request("Bearer secret"), "secret")).toBe(true);
    expect(checkAuth(request("Bearer secret"))).toBe(false);
    expect(checkAuth(request())).toBe(false);
  });

  it("is never read from the URL, where browsers and logs keep it", () => {
    expect(
      checkAuth(
        { headers: {}, url: "/kazusa/events?token=secret" } as IncomingMessage,
        "secret",
      ),
    ).toBe(false);
  });
});

describe("sendFile", () => {
  it("lets go of the file when the reader leaves partway", async () => {
    const dir = await mkdtemp(join(tmpdir(), "send-file-"));
    const file = join(dir, "big.bin");
    await writeFile(file, Buffer.alloc(20_000_000));
    let sent: Promise<void> | undefined;
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Length": 20_000_000 });
      sent = sendFile(res, file);
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      const { port } = server.address() as AddressInfo;
      await new Promise<void>((resolve) => {
        get({ port }, (res) => {
          res.once("data", () => {
            res.destroy();
            resolve();
          });
        });
      });
      await expect(sent).rejects.toThrow();
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
