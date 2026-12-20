import { describe, expect, it, vi } from "vitest";
import { picturesOf } from "./discord.ts";
import { fetchDiscordPicture } from "./register.ts";

const PNG = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  Buffer.from("a picture"),
]);
const JPEG = Buffer.concat([
  Buffer.from("ffd8ffe000104a464946", "hex"),
  Buffer.from("a picture"),
]);

describe("picturesOf", () => {
  it("takes the attachments that are pictures Kazusa keeps, in order", () => {
    expect(
      picturesOf({
        attachments: [
          {
            url: "https://cdn.discordapp.com/a.png",
            content_type: "image/png",
          },
          {
            url: "https://cdn.discordapp.com/b.svg",
            content_type: "image/svg+xml",
          },
          {
            url: "https://cdn.discordapp.com/c.pdf",
            content_type: "application/pdf",
          },
          {
            url: "https://cdn.discordapp.com/d.jpg",
            content_type: "image/jpeg; charset=binary",
          },
          { url: "https://cdn.discordapp.com/e" },
        ] as never,
      }),
    ).toEqual([
      { url: "https://cdn.discordapp.com/a.png", contentType: "image/png" },
      { url: "https://cdn.discordapp.com/d.jpg", contentType: "image/jpeg" },
    ]);
  });
});

describe("fetchDiscordPicture", () => {
  const answer = (body: Buffer, headers: Record<string, string> = {}) =>
    vi.fn(async () => new Response(new Uint8Array(body), { headers }));

  it("fetches only from Discord's own hosts, over https", async () => {
    const get = answer(PNG);
    for (const url of [
      "https://example.com/a.png",
      "http://cdn.discordapp.com/a.png",
      "https://cdn.discordapp.com.evil.test/a.png",
    ])
      await expect(
        fetchDiscordPicture({ url, contentType: "image/png" }, get),
      ).rejects.toThrow("Not a Discord attachment");
    expect(get).not.toHaveBeenCalled();
  });

  it("keeps a picture by its bytes, and refuses one that isn't or is too big", async () => {
    const ref = await fetchDiscordPicture(
      { url: "https://cdn.discordapp.com/a.png", contentType: "image/png" },
      answer(PNG),
    );
    expect(ref).toMatchObject({
      ext: "png",
      id: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    // Discord names the type after the file's extension, whatever is in it.
    expect(
      await fetchDiscordPicture(
        { url: "https://cdn.discordapp.com/b.png", contentType: "image/png" },
        answer(JPEG),
      ),
    ).toMatchObject({ ext: "jpg" });
    await expect(
      fetchDiscordPicture(
        { url: "https://media.discordapp.net/a.png", contentType: "image/png" },
        answer(Buffer.from("<svg/>")),
      ),
    ).rejects.toThrow("isn't a picture");
    await expect(
      fetchDiscordPicture(
        { url: "https://cdn.discordapp.com/a.png", contentType: "image/png" },
        answer(PNG, { "content-length": "20000000" }),
      ),
    ).rejects.toThrow("too big");
  });
});
