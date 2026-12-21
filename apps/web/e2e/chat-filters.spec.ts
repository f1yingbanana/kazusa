import { expect, test } from "@playwright/test";
import type { Chat, ObservedChat } from "@kazusa/client";

// A group can have just two members. Only the chat type distinguishes it
// from a DM. Keep these conversations in the browser, out of the live world.
const mine: Chat[] = [
  {
    id: "direct:mina",
    sessionKey: "chat:direct:mina",
    type: "direct",
    name: "Mina",
    members: ["user:player", "mina"],
  },
  {
    id: "group:book",
    sessionKey: "chat:group:book",
    type: "group",
    name: "Book Club",
    members: ["user:player", "ren"],
  },
];
const others: ObservedChat[] = [
  {
    id: "group:art",
    type: "group",
    name: "Art Club",
    members: ["mina", "kai"],
  },
  {
    id: "direct:ren:kai",
    type: "direct",
    name: "Ren & Kai",
    members: ["ren", "kai"],
  },
];

for (const width of [1440, 320]) {
  test(`chat filters include owned and observed conversations at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      localStorage.setItem(
        "kazusa:preferences",
        JSON.stringify({
          version: 1,
          state: { watchlist: ["mina"] },
        }),
      );
    });
    await page.route("**/kazusa/chats", (route) =>
      route.fulfill({
        json: {
          operator: { id: "user:player", name: "Player" },
          player: null,
          chats: mine,
        },
      }),
    );
    const requestedKinds = new Set<string>();
    await page.route("**/kazusa/observe/chats?*", (route) => {
      const query = new URL(route.request().url()).searchParams;
      const kind = query.get("kind");
      if (kind) requestedKinds.add(kind);
      const chats =
        query.get("type") === "huddle"
          ? []
          : others.filter((chat) => !kind || kind === chat.type);
      return route.fulfill({ json: { chats, hasMore: false } });
    });
    await page.route("**/kazusa/observe/messages?*", (route) =>
      route.fulfill({ json: { messages: [], hasMore: false } }),
    );
    await page.goto("/?view=chats");
    const list = page.getByRole("complementary", { name: "Chats list" });
    const filters = list.getByRole("radiogroup", { name: "Filter chats" });
    const rows = list.getByRole("listitem");
    await expect(rows).toHaveCount(4);
    await expect(filters.getByRole("radio")).toHaveText([
      "All",
      "DMs",
      "Group Chats",
      "Favorites",
    ]);
    expect(
      await filters.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await filters.getByText("DMs").click();
    await expect(rows).toHaveCount(2);
    await expect(list.getByText("Mina", { exact: true })).toBeVisible();
    await expect(list.getByText("Ren & Kai")).toBeVisible();
    await filters.getByText("Group Chats").click();
    await expect(rows).toHaveCount(2);
    await expect(list.getByText("Book Club")).toBeVisible();
    await expect(list.getByText("Art Club")).toBeVisible();
    expect(requestedKinds).toEqual(new Set(["direct", "group"]));
    await expect(page).toHaveURL(/chats.show=group/);
    const search = list.getByRole("searchbox");
    await search.fill("book");
    await expect(rows).toHaveCount(1);
    await expect(list.getByText("Book Club")).toBeVisible();
    await search.fill("Ren & Kai");
    await expect(rows).toHaveCount(0);
    await expect(list.getByText("No chats match “Ren & Kai”.")).toBeVisible();
    await search.clear();
    await filters.getByText("Favorites").click();
    await expect(rows).toHaveCount(2);
    await expect(list.getByText("Mina", { exact: true })).toBeVisible();
    await expect(list.getByText("Art Club")).toBeVisible();
    await filters.getByText("All").click();
    await expect(rows).toHaveCount(4);
    await expect(page).not.toHaveURL(/chats.show=/);
  });
}
