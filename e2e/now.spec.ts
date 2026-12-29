import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemDetailResponse, ItemsResponse, Me } from "../src/shared/api";

/**
 * Now-screen flows that live in the frontend's orchestration, not any one
 * endpoint: ordinary and Look starts, persisted/collapsed focus, capture,
 * failure handling, and the Now settings dialog.
 *
 * Each test seeds through the API and clears Now first, so it does not care
 * what the local D1 happened to hold. Only one project runs this file (see
 * playwright.config.ts), same as flows.spec.ts, since both write to the one
 * shared local D1 and the one dev user.
 */

const API = "/api/v1";

test.describe.configure({ mode: "serial" });
// Network-failure assertions must see the page request rather than letting the
// app's network-only service worker forward it outside Playwright routing.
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

/** Now is capped, so a promote needs the room first. */
async function clearNow(request: APIRequestContext) {
  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  await Promise.all(
    items.map((item) =>
      api(request, `/items/${item.id}/demote`, { method: "POST", data: { reason: "not_today" } }),
    ),
  );
}

async function startedEventCount(request: APIRequestContext, id: string) {
  const detail = await api<ItemDetailResponse>(request, `/items/${id}`);
  return detail.events.filter((event) => event.type === "started").length;
}

test("working on ordinary tasks focuses one and collapses the rest", async ({ page, request }) => {
  await clearNow(request);
  const before = await api<Me>(request, "/me");
  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: Math.max(before.now_cap, 2), prefs: { ...before.prefs, focus_item: null } },
  });

  const first = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Ordinary first ${Date.now()}`, size: "15m", source: "web" },
  });
  const second = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Ordinary second ${Date.now()}`, size: "1h", source: "web" },
  });
  await api(request, `/items/${first.id}/promote`, { method: "POST" });
  await api(request, `/items/${second.id}/promote`, { method: "POST" });

  await page.goto("/");
  await page
    .locator(".item-card", { hasText: first.title })
    .getByRole("button", { name: "Work on this" })
    .click();

  const doing = page.getByRole("heading", { name: "Doing" }).locator("+ .item-list");
  await expect(doing.locator(".item-card", { hasText: first.title })).toBeVisible();
  const others = page.getByRole("button", { name: /Show other Now items/ });
  await expect(others).toContainText("1");
  await expect(page.locator("#other-now-items")).toBeHidden();

  // The native button is operable from the keyboard as well as by touch.
  await others.focus();
  await page.keyboard.press("Enter");
  const secondCard = page.locator("#other-now-items .item-card", { hasText: second.title });
  await expect(secondCard).toBeVisible();
  await secondCard.getByRole("button", { name: "Work on this" }).click();

  await expect(doing.locator(".item-card", { hasText: second.title })).toBeVisible();
  await expect(page.locator("#other-now-items")).toBeHidden();
  expect((await api<ItemsResponse>(request, "/items?view=now")).items).toHaveLength(2);

  await page.reload();
  await expect(doing.locator(".item-card", { hasText: second.title })).toBeVisible();
  await page.getByRole("button", { name: /Show other Now items/ }).click();
  const firstCard = page.locator("#other-now-items .item-card", { hasText: first.title });
  await expect(firstCard.getByRole("button", { name: "Return to this" })).toBeVisible();
  await firstCard.getByRole("button", { name: "Return to this" }).click();
  await expect(doing.locator(".item-card", { hasText: first.title })).toBeVisible();
  expect(await startedEventCount(request, first.id)).toBe(1);

  await doing.getByRole("button", { name: "Leave focus" }).click();
  await expect(page.getByRole("heading", { name: "Doing" })).toHaveCount(0);
  await expect.poll(async () => (await api<Me>(request, "/me")).prefs.focus_item).toBeUndefined();
  await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeVisible();

  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: before.now_cap },
  });
});

test("starting a look in Now shows a live countdown and sets started_at", async ({
  page,
  request,
}) => {
  await clearNow(request);
  const title = `Look start ${Date.now()}`;
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: { title, is_look: true, source: "web" },
  });
  await api(request, `/items/${item.id}/promote`, { method: "POST" });

  await page.goto("/");
  const card = page.locator(".item-card", { hasText: title });
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Work on this" })).toHaveCount(0);
  await card.getByRole("button", { name: "Start 15 minutes" }).click();

  const doing = page.getByRole("heading", { name: "Doing" }).locator("+ .item-list");
  await expect(doing.locator(".item-card", { hasText: title })).toBeVisible();
  await expect(doing.locator(".look-timer-countdown")).toHaveText(/^\d+:\d{2} left$/);

  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  const started = items.find((i) => i.id === item.id);
  expect(started?.started_at).toBeTruthy();
  await expect.poll(async () => (await api<Me>(request, "/me")).prefs.focus_item).toBe(item.id);

  await page.reload();
  await expect(doing.locator(".look-timer-countdown")).toHaveText(/^\d+:\d{2} left$/);
  expect(await startedEventCount(request, item.id)).toBe(1);
});

test("failed start and focus writes are surfaced without pretending they persisted", async ({
  page,
  request,
}) => {
  await clearNow(request);
  const before = await api<Me>(request, "/me");
  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: Math.max(before.now_cap, 2), prefs: { ...before.prefs, focus_item: null } },
  });
  const startFails = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Start fails ${Date.now()}`, size: "15m", source: "web" },
  });
  const focusFails = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Focus fails ${Date.now()}`, size: "15m", source: "web" },
  });
  await api(request, `/items/${startFails.id}/promote`, { method: "POST" });
  await api(request, `/items/${focusFails.id}/promote`, { method: "POST" });

  await page.route(`**/api/v1/items/${startFails.id}/start`, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "internal", message: "start unavailable" }),
    }),
  );
  await page.goto("/");
  await page
    .locator(".item-card", { hasText: startFails.title })
    .getByRole("button", { name: "Work on this" })
    .click();
  await expect(page.getByText("start unavailable", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Doing" })).toHaveCount(0);
  expect(await startedEventCount(request, startFails.id)).toBe(0);

  await page.route("**/api/v1/me", (route) => {
    if (route.request().method() === "PATCH") {
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: "internal", message: "focus unavailable" }),
      });
    }
    return route.continue();
  });
  await page
    .locator(".item-card", { hasText: focusFails.title })
    .getByRole("button", { name: "Work on this" })
    .click();
  await expect(page.getByText("focus unavailable", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Doing" })).toHaveCount(0);
  expect(await startedEventCount(request, focusFails.id)).toBe(1);
  expect((await api<Me>(request, "/me")).prefs.focus_item).toBeUndefined();

  await page.unroute("**/api/v1/me");
  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: before.now_cap },
  });
});

test("stopping for now keeps a line to pick up from, through a failed save", async ({
  page,
  request,
}) => {
  await clearNow(request);
  const item = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: `Enough for now ${Date.now()}`, note: "Original note", source: "web" },
  });
  await api(request, `/items/${item.id}/promote`, { method: "POST" });

  await page.goto("/");
  const card = page.locator(".item-card", { hasText: item.title });
  await card.getByRole("button", { name: "Work on this" }).click();
  const stop = card.getByRole("button", { name: "That’s enough for now" });
  await expect(stop).toBeVisible();
  const before = await api<ItemDetailResponse>(request, `/items/${item.id}`);

  await page.route("**/api/v1/me", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "internal", message: "unavailable" }),
        })
      : route.continue(),
  );
  await stop.click();
  const dialog = page.getByRole("dialog", { name: "That’s enough for now" });
  const input = dialog.getByLabel("Where I left off (optional)");
  await input.fill("Second bracket is loose");
  await dialog.getByRole("button", { name: "Stop here" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(input).toHaveValue("Second bracket is loose");

  await page.unroute("**/api/v1/me");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Doing" })).toHaveCount(0);

  await page.reload();
  await expect(card).toContainText("Where I left off: Second bracket is loose");
  await card.getByRole("button", { name: "Return to this" }).click();
  await expect(card).toContainText("Second bracket is loose");

  await stop.click();
  await expect(input).toHaveValue("Second bracket is loose");
  await input.fill("");
  await dialog.getByRole("button", { name: "Stop here" }).click();
  await expect(card.getByRole("button", { name: "Return to this" })).toBeVisible();
  await expect(card).not.toContainText("Where I left off");

  const after = await api<ItemDetailResponse>(request, `/items/${item.id}`);
  expect(after).toEqual(before);
});

test("capturing from Now leaves the focused item in place", async ({ page, request }) => {
  await clearNow(request);
  const focusTitle = `Focused while capturing ${Date.now()}`;
  const capturedTitle = `Captured from Now ${Date.now()}`;
  const focused = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: focusTitle, size: "15m", source: "web" },
  });
  await api(request, `/items/${focused.id}/promote`, { method: "POST" });
  await api(request, "/me", {
    method: "PATCH",
    data: { prefs: { focus_item: focused.id } },
  });

  await page.goto("/");
  const doing = page.getByRole("heading", { name: "Doing" }).locator("+ .item-list");
  await expect(doing.locator(".item-card", { hasText: focusTitle })).toBeVisible();

  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await page.getByRole("textbox", { name: "Thought", exact: true }).fill(capturedTitle);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved to the backlog.")).toBeVisible();
  await expect(doing.locator(".item-card", { hasText: focusTitle })).toBeVisible();

  const after = await api<Me>(request, "/me");
  expect(after.prefs.focus_item).toBe(focused.id);
});

test("the Now settings dialog changes how many items fit and nothing else", async ({
  page,
  request,
}) => {
  const before = await api<Me>(request, "/me");

  await page.goto("/");
  await page.getByRole("button", { name: "Now settings" }).click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByLabel("Items that fit in Now").fill("7");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  const after = await api<Me>(request, "/me");
  expect(after.now_cap).toBe(7);
  expect(after.prefs).toEqual(before.prefs);
  await api(request, "/me", { method: "PATCH", data: { now_cap: before.now_cap } });
});

test("an item that comes back can be put off or left alone from Now", async ({ page, request }) => {
  const today = await page.evaluate(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  });
  // A pinned item would fold the dates away.
  await clearNow(request);
  const title = `Back today ${Date.now()}`;
  const item = await api<Item>(request, "/items", { method: "POST", data: { title } });
  await api(request, `/items/${item.id}/resurface`, { method: "POST", data: today });

  await page.goto("/");
  const dates = page.getByRole("region", { name: "Dates" });
  const showAll = dates.getByRole("button", { name: "Show all" });
  const row = dates.getByRole("listitem").filter({ hasText: title });
  await expect(dates.getByText("You asked to see this again.")).toBeVisible();
  if (await showAll.isVisible()) await showAll.click();
  await row.getByRole("button", { name: `More actions for ${title}` }).click();
  await row.getByRole("button", { name: "Another day…" }).click();

  // The day that just arrived is no use as the next one.
  const dialog = page.getByRole("dialog");
  expect(await dialog.getByLabel("Date").inputValue()).not.toBe(today.date);
  await dialog.getByRole("button", { name: "Reschedule" }).click();
  await expect(row).toHaveCount(0);

  await api(request, `/items/${item.id}/resurface`, { method: "POST", data: today });
  await page.reload();
  await expect(dates.getByText("You asked to see this again.")).toBeVisible();
  if (await showAll.isVisible()) await showAll.click();
  await row.getByRole("button", { name: `More actions for ${title}` }).click();
  await row.getByRole("button", { name: "Leave in Backlog" }).click();
  await expect(row).toHaveCount(0);
  const detail = await api<ItemDetailResponse>(request, `/items/${item.id}`);
  expect(detail).toMatchObject({ state: "backlog", resurface: null });
});
