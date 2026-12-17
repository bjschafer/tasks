import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { Item, ItemsResponse } from "../src/shared/api";

const API = "/api/v1";

test.use({ serviceWorkers: "block" });

async function backlog(request: APIRequestContext): Promise<Item[]> {
  const response = await request.get(`${API}/items?view=backlog`);
  if (!response.ok()) throw new Error(`GET items -> ${response.status()}`);
  const { items } = (await response.json()) as ItemsResponse;
  return items;
}

async function backlogItem(request: APIRequestContext, title: string) {
  return (await backlog(request)).find((item) => item.title === title);
}

// Both projects share one local D1, so titles carry the project name; every
// item a test saves is dropped afterwards so the backlog is left as found.
const created = new Set<string>();

function uniqueTitle(label: string, project: string): string {
  const title = `Synthetic ${label} ${project} ${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  created.add(title);
  return title;
}

test.afterEach(async ({ request }) => {
  const items = (await backlog(request)).filter((item) => created.has(item.title));
  created.clear();
  await Promise.all(
    items.map((item) => request.post(`${API}/items/${item.id}/drop`, { data: { reason: "e2e" } })),
  );
});

test.beforeEach(async ({ page }) => {
  await page.goto("/add");
});

test("expanded capture saves an idea with household visibility and the default stays a task", async ({
  page,
  request,
}, testInfo) => {
  const idea = uniqueTitle("idea", testInfo.project.name);
  const task = uniqueTitle("task", testInfo.project.name);
  const thought = page.getByLabel("Thought");
  const save = page.getByRole("button", { name: "Save", exact: true });

  await thought.fill(idea);
  await page.getByText("Details", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Just an idea" }).check();
  await expect(page.getByText("Visible to household members.")).toBeVisible();
  await expect(page.getByLabel("Due date")).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Share with Tony" })).not.toBeChecked();
  await save.click();
  await expect(page.getByText("Saved to the backlog.")).toBeVisible();

  await expect
    .poll(() => backlogItem(request, idea))
    .toMatchObject({ intent: "idea", state: "backlog", scope: "household", due_at: null });

  // The idea choice does not stick: the next plain capture is an ordinary task.
  await expect(thought).toHaveValue("");
  await thought.fill(task);
  await save.click();
  await expect(page.getByText("Saved to the backlog.")).toBeVisible();
  await expect
    .poll(() => backlogItem(request, task))
    .toMatchObject({ state: "backlog", scope: "household", intent: "task" });
});

test("an idea keeps the rest of the thought as its note", async ({ page, request }, testInfo) => {
  const title = uniqueTitle("idea note", testInfo.project.name);

  await page.getByLabel("Thought").fill(`${title}\n\nSomething to remember.`);
  await page.getByText("Details", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Just an idea" }).check();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Just an idea" })).toBeChecked();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved to the backlog.")).toBeVisible();

  await expect
    .poll(() => backlogItem(request, title))
    .toMatchObject({ intent: "idea", note: "Something to remember." });
});

test("an idea stays searchable after reload and converts both ways", async ({
  page,
  request,
}, testInfo) => {
  const idea = uniqueTitle("filter idea", testInfo.project.name);
  const task = uniqueTitle("filter task", testInfo.project.name);
  await request.post(`${API}/items`, {
    data: { title: idea, intent: "idea" },
    failOnStatusCode: true,
  });
  await request.post(`${API}/items`, { data: { title: task }, failOnStatusCode: true });

  const card = (title: string) => page.locator(".item-card", { hasText: title });
  const ideasChip = page.getByRole("button", { name: "Ideas", exact: true });

  await page.goto("/backlog");
  await expect(card(task)).toBeVisible();
  await expect(card(idea).getByText("Idea", { exact: true })).toBeVisible();
  await expect(card(task).getByText("Idea", { exact: true })).toHaveCount(0);

  await ideasChip.click();
  await expect(ideasChip).toHaveAttribute("aria-pressed", "true");
  await expect(card(idea)).toBeVisible();
  await expect(card(task)).toHaveCount(0);
  const more = card(idea).getByRole("button", { name: /More actions/ });
  await more.click();
  await expect(card(idea).getByRole("button", { name: "Add to Now", exact: true })).toBeVisible();
  await more.click();

  // Still there after a reload, with no cue to act on it.
  await page.reload();
  await ideasChip.click();
  await expect(card(idea)).toBeVisible();
  await expect(card(task)).toHaveCount(0);

  // Search narrows within the filter.
  const search = page.getByRole("searchbox", { name: "Search backlog" });
  await search.fill(task);
  await expect(card(idea)).toHaveCount(0);
  await search.fill(idea);
  await expect(card(idea)).toBeVisible();
  await search.fill("");
  await expect(card(idea)).toBeVisible();
  await expect(card(task)).toHaveCount(0);

  await card(idea).getByRole("link", { name: idea }).click();
  await page.getByRole("button", { name: "Make it a task" }).click();
  await expect(page.getByRole("button", { name: "Keep as an idea" })).toBeVisible();
  await expect.poll(async () => (await backlogItem(request, idea))?.intent).toBe("task");

  await page.getByRole("button", { name: "Keep as an idea" }).click();
  await expect(page.getByRole("button", { name: "Make it a task" })).toBeVisible();
  await expect.poll(async () => (await backlogItem(request, idea))?.intent).toBe("idea");
});
