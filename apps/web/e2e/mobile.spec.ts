import { expect, test, type Page } from "@playwright/test";
import { CharactersResponseSchema } from "@kazusa/client";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const errors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const failures: string[] = [];
  errors.set(page, failures);
  page.on("pageerror", (error) => failures.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("kazusa.visitor-welcome.seen", "1");
    Object.defineProperty(document, "fullscreenEnabled", { value: false });
  });
});

test.afterEach(async ({ page }) => {
  expect(errors.get(page), "browser runtime errors").toEqual([]);
});

test("mobile fields use readable text, and More shows one Activities count without update alerts", async ({
  page,
}) => {
  await page.goto("/?view=chats");
  const search = page.getByRole("searchbox", { name: "Search chats" });
  await expect(search).toBeVisible();
  expect(
    await search.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)),
  ).toBeGreaterThanOrEqual(16);
  await search.focus();
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
  await page.getByRole("button", { name: /^Menu/ }).click();
  const menu = page.getByRole("dialog", { name: "Menu", exact: true });
  await expect(
    menu.getByRole("button", { name: /^Activities \d+$/ }),
  ).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Update to / })).toHaveCount(
    0,
  );
  await expect(page.getByText(/^Kazusa .+ is available$/)).toHaveCount(0);
});

test("a stale chat link returns to the mobile list and stays there after changing sections", async ({
  page,
}) => {
  await page.goto("/?view=chats&chats.id=missing-mobile-regression");
  await expect(
    page.getByRole("searchbox", { name: "Search chats" }),
  ).toBeVisible();
  await expect(page).not.toHaveURL(/chats.id=/);
  await expect(
    page.getByText("Pick a conversation", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Wiki", exact: true }).press("Enter");
  await expect(
    page.getByRole("searchbox", { name: /Search/ }).first(),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Chats", exact: true }).press("Enter");
  await expect(
    page.getByRole("searchbox", { name: "Search chats" }),
  ).toBeVisible();
});

test("character More opens Details, and Brain is a square full-height right sheet that scrolls", async ({
  page,
}) => {
  const response = await page.request.get("/kazusa/characters");
  expect(response.ok()).toBe(true);
  const { characters } = CharactersResponseSchema.parse(await response.json());
  const character = characters.find(
    (entry) => entry.kind === "agent" && !entry.isSystemAgent,
  );
  expect(character).toBeDefined();
  if (!character) return;
  await page.goto(
    `/?view=characters&character=${encodeURIComponent(character.id)}`,
  );
  await page
    .getByRole("button", { name: `More for ${character.name}`, exact: true })
    .tap();
  await page.getByRole("menuitem", { name: "Details", exact: true }).tap();
  const details = page.getByRole("dialog", { name: "Details", exact: true });
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "Brain", exact: true }).tap();
  const brain = page.getByRole("dialog", {
    name: `${character.name}'s brain`,
    exact: true,
  });
  await expect(brain).toBeVisible();
  await expect
    .poll(async () =>
      brain.evaluate((el) => ({
        radius: getComputedStyle(el).borderRadius,
        top: Math.round(el.getBoundingClientRect().top),
        bottom: Math.round(el.getBoundingClientRect().bottom),
      })),
    )
    .toEqual({ radius: "0px", top: 0, bottom: 844 });
  const scroller = brain.locator("div.overflow-y-auto");
  await expect(scroller).toBeVisible();
  await expect(brain.getByText("Loading…", { exact: true })).toHaveCount(0);
  const before = await scroller.evaluate((el) => ({
    top: el.scrollTop,
    total: el.scrollHeight,
    height: el.clientHeight,
  }));
  if (before.total > before.height + 100) {
    await scroller.hover();
    await page.mouse.wheel(0, before.top > 100 ? -500 : 500);
    await expect
      .poll(async () => scroller.evaluate((el) => el.scrollTop))
      .not.toBe(before.top);
  }
});

test("a mobile screenshot keeps its natural proportions", async ({ page }) => {
  await page.goto("/?view=chats");
  const list = page.getByRole("complementary", {
    name: "Chats list",
    exact: true,
  });
  await list.getByRole("list").getByRole("button").first().click();
  const message = page.locator("[data-shot-id]").last();
  await message.dispatchEvent("pointerdown", {
    pointerType: "touch",
    pointerId: 1,
    clientX: 200,
    clientY: 400,
  });
  const actions = page.getByRole("dialog").filter({
    has: page.getByRole("button", { name: "Screenshot", exact: true }),
  });
  await expect(actions).toBeVisible();
  await message.dispatchEvent("pointerup", {
    pointerType: "touch",
    pointerId: 1,
  });
  await actions.getByRole("button", { name: "Screenshot", exact: true }).tap();
  await expect(actions).toHaveCount(0);
  const messages = page.locator("[data-shot-id]");
  const count = await messages.count();
  await messages.nth(Math.max(0, count - 12)).tap();
  await page.getByRole("button", { name: "Create image", exact: true }).click();
  const image = page
    .getByRole("dialog", { name: "Screenshot", exact: true })
    .getByRole("img", { name: /^Screenshot of/ });
  await expect(image).toBeVisible();
  await expect
    .poll(async () =>
      image.evaluate((el) => {
        const img = el as HTMLImageElement;
        return Math.abs(
          img.clientWidth / img.clientHeight -
            img.naturalWidth / img.naturalHeight,
        );
      }),
    )
    .toBeLessThan(0.01);
});

test("full screen reached from the mobile world list covers both bars", async ({
  page,
}) => {
  await page.goto("/?view=world");
  await page.getByRole("radio", { name: "Who's where", exact: true }).click();
  await page
    .getByRole("button", { name: /^Listen in:/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Full screen", exact: true }).click();
  const stage = page.locator('[data-fullscreen="window"]');
  await expect
    .poll(async () =>
      stage.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return {
          top: Math.round(rect.top),
          left: Math.round(rect.left),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      }),
    )
    .toEqual({ top: 0, left: 0, width: 390, height: 844 });
  await expect(
    page.getByRole("tablist", { name: "Sections", exact: true }),
  ).toBeHidden();
  await expect(page.getByRole("banner")).toBeHidden();
  await page
    .getByRole("button", { name: "Exit full screen", exact: true })
    .click();
  await expect(
    page.getByRole("tablist", { name: "Sections", exact: true }),
  ).toBeVisible();
});

test("desktop Settings is a standalone button and deselects the main tabs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/?view=chats");
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Settings", exact: true }),
  ).toHaveCount(0);
  await settings.press("Enter");
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { selected: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Chats", exact: true }).press("Enter");
  await expect(
    page.getByRole("tab", { name: "Chats", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(settings).toHaveAttribute("aria-pressed", "false");
});
