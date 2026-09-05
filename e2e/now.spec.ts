import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemsResponse, Me } from "../src/shared/api";
import { NOW_STALE_DAYS_PREF } from "../src/shared/api";

/**
 * Now-screen flows that live in the frontend's orchestration, not any one
 * endpoint: the look timer's Start button and live countdown, and the Now
 * settings dialog.
 *
 * Each test seeds through the API and clears Now first, so it does not care
 * what the local D1 happened to hold. Only one project runs this file (see
 * playwright.config.ts), same as flows.spec.ts, since both write to the one
 * shared local D1 and the one dev user.
 */

const API = "/api/v1";

test.describe.configure({ mode: "serial" });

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
  await card.getByRole("button", { name: "Start 15 minutes" }).click();

  await expect(card.locator(".look-timer-countdown")).toHaveText(/^\d+:\d{2} left$/);

  const { items } = await api<ItemsResponse>(request, "/items?view=now");
  const started = items.find((i) => i.id === item.id);
  expect(started?.started_at).toBeTruthy();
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

  await dialog.getByLabel("Days before an untouched item is stale").fill("2");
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
