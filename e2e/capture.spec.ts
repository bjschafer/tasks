import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemsResponse } from "../src/shared/api";

const API = "/api/v1";

// Request-failure tests need fetches to reach Playwright instead of the PWA's
// network-only service worker.
test.use({ serviceWorkers: "block" });

async function api<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(API + path);
  if (!response.ok())
    throw new Error(`GET ${path} -> ${response.status()} ${await response.text()}`);
  return (await response.json()) as T;
}

async function backlogItem(request: APIRequestContext, title: string): Promise<Item | undefined> {
  const { items } = await api<ItemsResponse>(request, "/items?view=backlog");
  return items.find((item) => item.title === title);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/add");
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
});

test("captures paragraphs and stays ready for another thought", async ({ page, request }) => {
  const stamp = Date.now();
  const first = `Paragraph capture ${stamp}`;
  const second = `Next capture ${stamp}`;
  const thought = page.getByLabel("Thought");

  await thought.fill(`${first}\n\nFirst paragraph.\n\nSecond paragraph.`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved to the backlog.")).toBeVisible();
  await expect(thought).toHaveValue("");

  await thought.fill(second);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(thought).toHaveValue("");

  await expect
    .poll(() => backlogItem(request, first))
    .toMatchObject({
      title: first,
      note: "First paragraph.\n\nSecond paragraph.",
      state: "backlog",
      assignee: "braxton@cmdcentral.xyz",
      scope: "household",
    });
  await expect.poll(() => backlogItem(request, second)).toMatchObject({ title: second, note: "" });
});

test("restores a draft after navigation and reload until it is discarded", async ({ page }) => {
  await page.evaluate(() => {
    window.localStorage.setItem(
      "tasks:capture-draft:v1:someone-else%40example.com",
      JSON.stringify({ text: "Another person's draft" }),
    );
  });
  await page.reload();
  await expect(page.getByLabel("Thought")).toHaveValue("");

  const draft = `Unfinished ${Date.now()}\n\nKeep this paragraph.`;
  await page.getByLabel("Thought").fill(draft);
  await page.getByText("Details", { exact: true }).click();
  await page.getByLabel("Additional note").fill("And this detail.");

  await page.getByRole("link", { name: "Now", exact: true }).click();
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue(draft);
  await expect(page.getByLabel("Additional note")).toHaveValue("And this detail.");

  await page.reload();
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue(draft);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "Capture", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Thought", exact: true })).toHaveValue("");
});

test("keeps a failed capture draft and clears a calendar partial success", async ({
  page,
  request,
}) => {
  const failed = `Failed capture ${Date.now()}`;
  let failOnce = true;
  await page.route("**/api/v1/items", async (route) => {
    if (route.request().method() === "POST" && failOnce) {
      failOnce = false;
      await route.fulfill({ status: 500, json: { error: "internal", message: "Test failure" } });
      return;
    }
    await route.continue();
  });

  await page.getByLabel("Thought").fill(failed);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Test failure")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Thought")).toHaveValue(failed);
  await page.getByRole("button", { name: "Discard", exact: true }).click();

  const partial = `Partial calendar ${Date.now()}`;
  let createCalls = 0;
  await page.unroute("**/api/v1/items");
  await page.route("**/api/v1/items", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    createCalls += 1;
    const response = await route.fetch();
    const item = (await response.json()) as Item;
    await route.fulfill({
      status: 409,
      json: { error: "calendar_failed", message: "Test calendar failure", item },
    });
  });

  await page.getByLabel("Thought").fill(partial);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Saved, but the calendar update failed/)).toBeVisible();
  await expect(page.getByLabel("Thought")).toHaveValue("");
  await page.reload();
  await expect(page.getByLabel("Thought")).toHaveValue("");
  expect(createCalls).toBe(1);
  await expect.poll(() => backlogItem(request, partial)).toMatchObject({ title: partial });
});

test("preserves share fields and asks before replacing a stored draft", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const title = `Shared article ${stamp}`;
  const url = `https://example.com/read/${stamp}`;
  await page.goto(
    `/add?title=${encodeURIComponent(title)}&text=${encodeURIComponent(`${title}\nA useful summary`)}&url=${encodeURIComponent(url)}`,
  );
  await expect(page.getByLabel("Thought")).toHaveValue(`${title}\n\nA useful summary\n\n${url}`);
  await expect(page).toHaveURL("/add");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(() => backlogItem(request, title))
    .toMatchObject({
      note: `A useful summary\n\n${url}`,
    });

  const draft = `Existing draft ${stamp}`;
  await page.getByLabel("Thought").fill(draft);
  await page.goto(`/add?text=${encodeURIComponent("Incoming thought\nIncoming note")}`);
  await expect(page.getByLabel("Shared content needs a choice")).toBeVisible();
  await expect(page.getByLabel("Thought")).toHaveValue(draft);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Add to draft" }).click();
  await expect(page).toHaveURL("/add");
  await expect(page.getByLabel("Thought")).toHaveValue(
    `${draft}\n\nIncoming thought\nIncoming note`,
  );
  await page.getByRole("button", { name: "Discard", exact: true }).click();
});
