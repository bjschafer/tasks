import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemDetailResponse, ItemsResponse } from "../src/shared/api";

/**
 * Flows the Worker tests cannot see, because they live in the frontend's
 * orchestration rather than in any one endpoint: the promote flow answering
 * the API's preconditions for the user, and the backlog filter.
 *
 * Each test seeds through the API and clears Now first, so it does not care
 * what the local D1 happened to hold.
 *
 * The desktop project skips this file (see playwright.config.ts): both
 * projects share the one local D1 and the one dev user, so a second parallel
 * run would fight this one over the same Now cap. The flows do not differ by
 * engine, so running them once is enough.
 */

const API = "/api/v1";

test.describe.configure({ mode: "serial" });
// Tests that stub a frontend request need it to reach Playwright rather than
// the PWA's network-only service worker.
test.use({ serviceWorkers: "block" });

async function api<T>(
  request: APIRequestContext,
  path: string,
  init?: { method?: string; data?: unknown },
): Promise<T> {
  const res = await request.fetch(API + path, {
    method: init?.method ?? "GET",
    ...(init?.data === undefined ? {} : { data: init.data }),
  });
  const body = await res.text();
  const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : null;
  if (!res.ok()) throw new Error(`${init?.method ?? "GET"} ${path} -> ${res.status()} ${body}`);
  return parsed as T;
}

/** Now is capped, so a promote test needs the room first. */
async function clearNow(request: APIRequestContext) {
  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  await Promise.all(
    items.map((item) =>
      api(request, `/items/${item.id}/demote`, { method: "POST", data: { reason: "not_today" } }),
    ),
  );
}

test("the backlog filter chips can always get back to the default view", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const task = `Filter task ${stamp}`;
  const idea = `Filter idea ${stamp}`;
  await api(request, "/items", { method: "POST", data: { title: task, source: "web" } });
  await api(request, "/items", {
    method: "POST",
    data: { title: idea, intent: "idea", source: "web" },
  });

  await page.goto("/backlog");
  await expect(page.locator(".item-card", { hasText: idea })).toBeVisible();

  await page.getByRole("button", { name: "Ideas", exact: true }).click();
  await expect(page.locator(".item-card", { hasText: task })).toHaveCount(0);
  await expect(page.locator(".item-card", { hasText: idea })).toBeVisible();

  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.locator(".item-card", { hasText: task })).toBeVisible();
  await expect(page.locator(".item-card", { hasText: idea })).toBeVisible();
});

test("the backlog filter survives opening an item and coming back", async ({ page, request }) => {
  const stamp = Date.now();
  const task = `Filter task ${stamp}`;
  const idea = `Filter idea ${stamp}`;
  await api(request, "/items", { method: "POST", data: { title: task, source: "web" } });
  await api(request, "/items", {
    method: "POST",
    data: { title: idea, intent: "idea", source: "web" },
  });

  await page.goto("/backlog");
  const ideasChip = page.getByRole("button", { name: "Ideas", exact: true });
  await ideasChip.click();
  await expect(page.locator(".item-card", { hasText: task })).toHaveCount(0);

  const card = page.locator(".item-card", { hasText: idea });
  await expect(card).toBeVisible();
  await expect(card).not.toContainText("ago");
  await card.getByRole("link", { name: idea }).click();
  await expect(page.getByRole("heading", { name: idea, level: 1 })).toBeVisible();
  await expect(page.locator(".timeline-time")).toContainText("ago");
  await page.getByRole("button", { name: "Back", exact: true }).click();

  await expect(ideasChip).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".item-card", { hasText: task })).toHaveCount(0);
});

test("a picker closes on a tap outside it", async ({ page, request }) => {
  const title = `Backdrop ${Date.now()}`;
  await api(request, "/items", { method: "POST", data: { title, source: "web" } });

  await page.goto("/backlog");
  const card = page.locator(".item-card", { hasText: title });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: `More actions for ${title}` }).click();
  await card.getByRole("button", { name: "Drop", exact: true }).click();
  await expect(page.locator("dialog[open]")).toBeVisible();

  // Top-left of the viewport is backdrop for every dialog in the app.
  await page.mouse.click(8, 8);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("split suggestions appear first in a readable title field", async ({ page, request }) => {
  const title = `List tires ${Date.now()}`;
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: {
      title,
      note: "Need a picture with a coin to show tread depth",
      source: "web",
    },
  });

  await page.route("**/api/v1/ai/draft-items", async (route) => {
    await route.fulfill({
      json: {
        items: [
          {
            title: "Take tire tread photo with a coin",
            note: "Show the tread depth clearly",
            size: "15m",
          },
        ],
        model: "test-model",
      },
    });
  });

  await page.goto(`/items/${item.id}`);
  await page.getByRole("button", { name: "Split", exact: true }).click();
  const dialog = page.getByRole("dialog");

  // A pre-existing manual row used to keep the newly appended AI row below
  // the fold, making a successful request look like it did nothing.
  await dialog.getByRole("button", { name: "Add another" }).click();
  await dialog.getByRole("button", { name: "Suggest a split" }).click();

  await expect(dialog.getByRole("status")).toHaveText("Added 1 suggestion.");
  const suggestedTitle = dialog.locator(".draft-row-title").first();
  await expect(suggestedTitle).toHaveValue("Take tire tread photo with a coin");

  const titleBox = await suggestedTitle.boundingBox();
  if (!titleBox) throw new Error("the suggested title is not visible");
  expect(titleBox.width).toBeGreaterThanOrEqual(240);
});

test("a manual split keeps the original and adds the split-off item", async ({ page, request }) => {
  const originalTitle = `Plan garden ${Date.now()}`;
  const splitTitle = `Measure the garden bed ${Date.now()}`;
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: originalTitle, note: "Keep the overall plan", size: "1h", source: "web" },
  });

  await page.goto(`/items/${item.id}`);
  await page.getByRole("button", { name: "Split", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("The original item will stay as-is");
  await dialog.getByRole("button", { name: "Add another" }).click();
  await dialog.locator(".draft-row-title").fill(splitTitle);
  await dialog.getByRole("button", { name: "Split off 1 item" }).click();

  await expect(page.locator(".item-card", { hasText: originalTitle })).toBeVisible();
  await expect(page.locator(".item-card", { hasText: splitTitle })).toBeVisible();
  const original = await api<Item>(request, `/items/${item.id}`);
  expect(original).toMatchObject({ state: "backlog", note: "Keep the overall plan", size: "1h" });
});

test("a dropped item can be restored from its detail page", async ({ page, request }) => {
  const title = `Restore me ${Date.now()}`;
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, note: "Do not lose this", size: "15m", source: "web" },
  });
  await api(request, `/items/${item.id}/drop`, { method: "POST", data: { reason: "Mistake" } });

  await page.goto(`/items/${item.id}`);
  await page.getByRole("button", { name: "Restore to backlog" }).click();
  await expect(page.getByText("In the backlog", { exact: true })).toBeVisible();

  const restored = await api<Item>(request, `/items/${item.id}`);
  expect(restored).toMatchObject({ state: "backlog", note: "Do not lose this", size: "15m" });
});

test("the row actions open with the keyboard and close on Escape", async ({ page, request }) => {
  const title = `Row actions ${Date.now()}`;
  await api(request, "/items", {
    method: "POST",
    data: { title, source: "web" },
  });

  await page.goto("/backlog");
  const card = page.locator(".item-card", { hasText: title });
  const more = card.getByRole("button", { name: `More actions for ${title}` });
  await more.press("Enter");
  const actions = card.getByRole("group", { name: "Item actions" });
  await expect(actions.getByRole("button", { name: "Drop", exact: true })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Add to Now", exact: true })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(actions).toHaveCount(0);
  await expect(more).toBeFocused();
});

for (const intent of ["task", "idea"] as const) {
  test(`complete an unsized ${intent} from the backlog without promoting it`, async ({
    page,
    request,
  }) => {
    const item = await api<Item>(request, "/items", {
      method: "POST",
      data: { title: `Already done ${intent} ${Date.now()}`, intent },
    });
    await page.goto("/backlog");
    const card = page.locator(".item-card", { hasText: item.title });
    await card.getByRole("button", { name: `More actions for ${item.title}` }).click();
    await card.getByRole("button", { name: "Complete", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(item.title);
    await dialog.getByRole("button", { name: "Complete", exact: true }).click();

    await expect(card).toHaveCount(0);
    const done = await api<ItemDetailResponse>(request, `/items/${item.id}`);
    expect(done).toMatchObject({ state: "done", intent, size: null, promoted_at: null });
    expect(done.events.map((event) => event.type).sort()).toEqual(["completed", "created"]);
  });
}

test("completing a backlog Look from detail records findings and creates follow-ups", async ({
  page,
  request,
}) => {
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Check the tap ${Date.now()}`, is_look: true },
  });
  const followUp = `Buy a washer ${item.id}`;
  await page.goto(`/items/${item.id}`);
  await page.getByRole("button", { name: "Complete", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("What did you find").fill("Worn washer");
  await dialog.getByRole("button", { name: "Add another" }).click();
  await dialog.getByPlaceholder("Title").fill(followUp);
  await dialog.getByRole("button", { name: "Complete", exact: true }).click();
  await expect(page.locator(".detail-summary")).toContainText("Done");
  await expect(page.locator(".detail-summary")).toContainText("Worn washer");
  const { items } = await api<ItemsResponse>(request, "/items?view=backlog");
  expect(items.find((i) => i.spawned_from === item.id)?.title).toBe(followUp);
});

test("the item page can move an item without going back to a list", async ({ page, request }) => {
  await clearNow(request);
  const title = `Act here ${Date.now()}`;
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, size: "1h", source: "web" },
  });

  await page.goto(`/items/${item.id}`);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Add to Now" }).click();

  await expect(page.locator(".detail-summary")).toContainText("In Now");
  await expect(page.getByRole("button", { name: "Complete" })).toBeVisible();
});

test("picking an unsized idea adds it to Now as a task without starting it", async ({
  page,
  request,
}) => {
  await clearNow(request);
  const idea = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Pick idea ${Date.now()}`, intent: "idea" },
  });
  // Isolate the draw, but size and promote against the real Worker.
  await page.route("**/api/v1/items?view=backlog*", (route) =>
    route.fulfill({ json: { items: [idea] } }),
  );
  await page.goto("/pick");
  await page.getByRole("button", { name: new RegExp(idea.title) }).click();
  await page.getByRole("button", { name: "Add to Now" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "1 hour", exact: true }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("link", { name: idea.title })).toBeVisible();
  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  expect(items.find((item) => item.id === idea.id)).toMatchObject({
    intent: "task",
    size: "1h",
    started_at: null,
  });
});

test("the backlog sort reorders the list and survives a reload", async ({ page, request }) => {
  const stamp = Date.now();
  const older = `Sort older ${stamp}`;
  const newer = `Sort newer ${stamp}`;
  await api(request, "/items", { method: "POST", data: { title: older, source: "web" } });
  await api(request, "/items", { method: "POST", data: { title: newer, source: "web" } });

  const sort = page.getByLabel("Sort the backlog");
  const titles = page.getByText(new RegExp(`^Sort (older|newer) ${stamp}$`));

  await page.goto("/backlog");
  await expect(titles).toHaveText([older, newer]);

  await sort.selectOption("newest");
  await expect(titles).toHaveText([newer, older]);

  // The choice is a pref on the user, not screen state.
  await page.reload();
  await expect(sort).toHaveValue("newest");
  await expect(titles).toHaveText([newer, older]);

  await sort.selectOption("oldest");
  await expect(titles).toHaveText([older, newer]);
});

test.describe("wide screens", () => {
  test.use({ viewport: { width: 1440, height: 950 } });

  test("completing an idea from detail refreshes the adjacent backlog", async ({
    page,
    request,
  }) => {
    const idea = await api<Item>(request, "/items", {
      method: "POST",
      data: { title: `Finished idea ${Date.now()}`, intent: "idea" },
    });
    await page.goto(`/items/${idea.id}`);
    const card = page.locator(".item-card", { hasText: idea.title });
    await expect(card).toBeVisible();
    await page.getByRole("button", { name: "Complete", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Complete", exact: true }).click();
    await expect(page).toHaveURL("/backlog");
    await expect(card).toHaveCount(0);
    expect(await api<Item>(request, `/items/${idea.id}`)).toMatchObject({
      state: "done",
      intent: "idea",
    });
  });

  test("opening an item keeps its list beside it", async ({ page, request }) => {
    const title = `Two pane ${Date.now()}`;
    await api(request, "/items", {
      method: "POST",
      data: { title, intent: "idea", size: "15m", source: "web" },
    });

    await page.goto("/backlog");
    // The pane remounts the list beside the item, so its filter has to survive.
    const ideasChip = page.getByRole("button", { name: "Ideas", exact: true });
    await ideasChip.click();
    const card = page.locator(".item-card", { hasText: title });
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: title }).click();

    await expect(page.getByRole("heading", { name: "Backlog", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
    await expect(page.locator(".item-card.selected")).toContainText(title);
    await expect(ideasChip).toHaveAttribute("aria-pressed", "true");
  });

  test("clicking the list closes the item, unless it has unsaved edits", async ({
    page,
    request,
  }) => {
    const title = `Pane close ${Date.now()}`;
    const item = await api<Item>(request, "/items", {
      method: "POST",
      data: { title, source: "web" },
    });

    await page.goto(`/items/${item.id}`);
    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();

    // A half-typed note holds the item open, so the click cannot lose it.
    await page.getByLabel("Note").fill("half typed");
    await page.locator(".two-pane-list").click({ position: { x: 6, y: 400 } });
    await expect(page).toHaveURL(`/items/${item.id}`);

    await page.getByLabel("Note").fill("");
    await page.locator(".two-pane-list").click({ position: { x: 6, y: 400 } });
    await expect(page).toHaveURL("/backlog");
  });

  test("the list pane is clickable below a short list", async ({ page, request }) => {
    await clearNow(request);
    const title = `Short list ${Date.now()}`;
    const item = await api<Item>(request, "/items", {
      method: "POST",
      data: { title, size: "15m", source: "web" },
    });
    await api(request, `/items/${item.id}/promote`, { method: "POST" });

    // Now holds a handful of items at most, so its pane stops well short of
    // the column: the empty space below it used to click on nothing.
    await page.goto("/");
    const card = page.locator(".item-card", { hasText: title });
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: title }).click();

    await expect(page.getByRole("heading", { name: "Now", level: 1 })).toBeVisible();

    // Past the end of the rows, which is where someone reaches to put the
    // item away: the pane has to reach down there even when the list does not.
    const pane = await page.locator(".two-pane-list").boundingBox();
    const lastCard = await page.locator(".two-pane-list .item-card").last().boundingBox();
    if (!pane || !lastCard) throw new Error("the list pane is not on screen");
    const y = lastCard.y + lastCard.height + 40;
    expect(y).toBeLessThan(pane.y + pane.height);
    await page.mouse.click(pane.x + pane.width / 2, y);

    await expect(page).toHaveURL("/");
  });

  test("the empty page beside the column closes the item", async ({ page, request }) => {
    const title = `Gutter ${Date.now()}`;
    const item = await api<Item>(request, "/items", {
      method: "POST",
      data: { title, source: "web" },
    });

    await page.goto(`/items/${item.id}`);
    await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();

    // The column is narrower than the window, so most of what looks like
    // "beside the item" is the margin around it, not either pane.
    const column = await page.locator(".two-pane").boundingBox();
    if (!column) throw new Error("the two-pane column is not on screen");
    expect(column.x).toBeGreaterThan(40);
    await page.mouse.click(20, 500);

    await expect(page).toHaveURL("/backlog");
  });

  test("saving closes the item back onto its list", async ({ page, request }) => {
    const title = `Save closes ${Date.now()}`;
    const item = await api<Item>(request, "/items", {
      method: "POST",
      data: { title, source: "web" },
    });

    await page.goto(`/items/${item.id}`);
    await page.getByLabel("Note").fill("saved from the pane");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page).toHaveURL("/backlog");
    const saved = await api<ItemDetailResponse>(request, `/items/${item.id}`);
    expect(saved.note).toBe("saved from the pane");
  });
});
