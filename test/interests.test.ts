import { afterEach, expect, it } from "vitest";
import type { Item } from "../src/shared/api";
import { setModelRunner } from "../src/worker/ai";
import { api, as, OWNER, serviceHeaders } from "./helpers";

const path = "/ai/interests";
const headers = await as(OWNER);
const ask = (ids: unknown) => api("POST", path, { ids }, headers);
async function create(title: string) {
  return (await (await api("POST", "/items", { title }, headers)).json()) as Item;
}
const reply = (data: unknown) => ({ choices: [{ message: { content: JSON.stringify(data) } }] });
afterEach(() => setModelRunner(null));

it("only asks about available picks in the hand, keeps chores quiet and writes nothing", async () => {
  const blog = await create("Write the post");
  const mop = await create("Mop");
  const later = await create("Plan a trip");
  await create("Not drawn");
  await api(
    "POST",
    `/items/${later.id}/resurface`,
    { date: "2099-02-10", time_zone: "UTC" },
    headers,
  );
  const history = () => api("GET", "/events", undefined, headers).then((r) => r.json());
  const before = await history();
  const question = "Which angle would you take?";
  const seen: string[] = [];
  setModelRunner(async (_, input) => {
    if (!("messages" in input)) throw new Error();
    const data: Record<string, { title: string }> = JSON.parse(input.messages[1]!.content);
    const entries = Object.entries(data).map(([key, { title }]) => {
      seen.push(title);
      return [key, { interesting: title === blog.title, question }];
    });
    return reply({ ...Object.fromEntries(entries), invented: { interesting: true, question } });
  });
  expect(await (await ask([later.id, mop.id, blog.id])).json()).toEqual({
    bits: { [blog.id]: question },
  });
  expect(seen.sort()).toEqual([mop.title, blog.title]);
  expect(await history()).toEqual(before);
});

it("never asks about items that left the backlog", async () => {
  const item = await create("Build a shelf");
  await api("POST", `/items/${item.id}/promote`, {}, headers);
  setModelRunner(async () => {
    throw new Error("unexpected request");
  });
  expect(await (await ask([item.id])).json()).toEqual({ bits: {} });
});

it.each([undefined, { interesting: true, question: " " }, { interesting: "no" }])(
  "rejects broken answer %# rather than claiming there's nothing interesting",
  async (entry) => {
    const item = await create("Build a shelf");
    setModelRunner(async () => reply({ item0: entry }));
    expect((await ask([item.id])).status).toBe(502);
  },
);

it.each([null, [], [""], [4], ["a", "a"], ["a", "b", "c", "d"]].map((ids) => ({ ids })))(
  "rejects invalid hand %#",
  async ({ ids }) => {
    expect((await ask(ids)).status).toBe(400);
  },
);

it("rejects capture-only tokens", async () => {
  expect((await api("POST", path, { ids: ["a"] }, await serviceHeaders())).status).toBe(403);
});
