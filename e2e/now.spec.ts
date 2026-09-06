import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemDetailResponse, ItemsResponse, Me } from "../src/shared/api";
import { NOW_STALE_DAYS_PREF } from "../src/shared/api";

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
  // The local dev worker has no calendar; the item is saved regardless.
  if (!res.ok() && parsed?.error === "calendar_failed" && parsed.item) return parsed.item as T;
  if (!res.ok()) throw new Error(`${init?.method ?? "GET"} ${path} -> ${res.status()} ${body}`);
  return parsed as T;
}

/** Now is per-person and capped, so a promote needs the room first. */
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
  await expect.poll(async () => (await api<Me>(request, "/me")).prefs.focus_item).toBeNull();
  await expect(page.getByRole("button", { name: "Capture", exact: true })).toBeVisible();

  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: before.now_cap, prefs: before.prefs },
  });
});

test("starting a look in Now shows a live countdown and sets started_at", async ({
  page,
  request,
}) => {
  await clearNow(request);
  const before = await api<Me>(request, "/me");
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

  await api(request, "/me", { method: "PATCH", data: { prefs: before.prefs } });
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
  expect((await api<Me>(request, "/me")).prefs.focus_item).toBeNull();

  await page.unroute("**/api/v1/me");
  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: before.now_cap, prefs: before.prefs },
  });
});

test("capturing from Now leaves the focused item in place", async ({ page, request }) => {
  await clearNow(request);
  const before = await api<Me>(request, "/me");
  const focusTitle = `Focused while capturing ${Date.now()}`;
  const capturedTitle = `Captured from Now ${Date.now()}`;
  const focused = await api<Item>(request, "/items", {
    method: "POST",
    data: { title: focusTitle, size: "15m", source: "web" },
  });
  await api(request, `/items/${focused.id}/promote`, { method: "POST" });
  await api(request, "/me", {
    method: "PATCH",
    data: { prefs: { ...before.prefs, focus_item: focused.id } },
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

  await api(request, "/me", {
    method: "PATCH",
    data: { prefs: before.prefs },
  });
});

test("the Now settings dialog changes now_stale_days", async ({ page, request }) => {
  const before = await api<Me>(request, "/me");

  await page.goto("/");
  await page.getByRole("button", { name: "Now settings" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Days before a Now item is ready for a check-in").fill("2");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  const after = await api<Me>(request, "/me");
  expect(after.prefs[NOW_STALE_DAYS_PREF]).toBe(2);

  // Restore, so other specs relying on the previous prefs are unaffected.
  await api(request, "/me", {
    method: "PATCH",
    data: { now_cap: before.now_cap, prefs: before.prefs },
  });
  const restored = await api<Me>(request, "/me");
  expect(restored.prefs[NOW_STALE_DAYS_PREF]).toBe(before.prefs[NOW_STALE_DAYS_PREF]);
});
