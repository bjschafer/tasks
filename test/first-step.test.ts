import { afterEach, expect, it } from "vitest";
import type { Item } from "../src/shared/api";
import { setModelRunner } from "../src/worker/ai";
import type { FirstStepInput } from "../src/worker/first-step";
import { api, as, OWNER, serviceHeaders } from "./helpers";

const path = "/ai/first-step";
const headers = await as(OWNER);

async function create(title: string, note = "") {
  return (await (await api("POST", "/items", { title, note }, headers)).json()) as Item;
}

const answer = (content: unknown) => ({ choices: [{ message: { content } }] });
const reply = (step: string) => answer(JSON.stringify({ step }));

afterEach(() => setModelRunner(null));

it("suggests a step from the item's title and note without recording anything", async () => {
  const item = await create("Adjust the shelf", "Left bracket goes up 4mm");
  const history = async () => (await api("GET", "/events", undefined, headers)).json();
  const before = await history();
  let sent: FirstStepInput | undefined;
  setModelRunner(async (_, input) => {
    sent = input as FirstStepInput;
    return reply(" Clear the shelf \u2014 then look at the left bracket. ");
  });
  const res = await api("POST", path, { item_id: item.id }, headers);
  expect(await res.json()).toEqual({
    step: "Clear the shelf, then look at the left bracket.",
  });
  expect(JSON.parse(sent!.messages[1]!.content)).toEqual({
    title: item.title,
    note: item.note,
  });
  expect(await history()).toEqual(before);
});

it("says so when there is nothing to add, unless another was asked for", async () => {
  const item = await create("Mop");
  setModelRunner(async () => reply(""));
  const first = await api("POST", path, { item_id: item.id }, headers);
  expect(await first.json()).toEqual({ step: null });
  const again = await api("POST", path, { item_id: item.id, avoid: [] }, headers);
  expect(again.status).toBe(502);
});

it("trusts the decision that an item is simple over a step written anyway", async () => {
  const item = await create("Play bass");
  const step = "Pick up the bass and sound the open string.";
  setModelRunner(async () => answer(JSON.stringify({ simple: true, step })));
  const res = await api("POST", path, { item_id: item.id }, headers);
  expect(await res.json()).toEqual({ step: null });
});

it("passes along the steps already seen", async () => {
  const item = await create("Organize filament");
  const avoid = ["Pick up one spool."];
  setModelRunner(async (_, input) => {
    const { already_suggested } = JSON.parse((input as FirstStepInput).messages[1]!.content);
    return reply(`Not ${already_suggested}`);
  });
  const res = await api("POST", path, { item_id: item.id, avoid }, headers);
  expect(await res.json()).toEqual({ step: "Not Pick up one spool." });
});

it.each([{}, { item_id: 4 }, { avoid: "x" }, { avoid: [4] }, { avoid: Array(21).fill("x") }])(
  "rejects invalid input %#",
  async (body) => {
    const item = await create("Mop");
    const input = "avoid" in body ? { item_id: item.id, ...body } : body;
    expect((await api("POST", path, input, headers)).status).toBe(400);
  },
);

it("404s on an unknown item, and refuses capture-only tokens", async () => {
  expect((await api("POST", path, { item_id: "nope" }, headers)).status).toBe(404);
  const item = await create("Mop");
  const res = await api("POST", path, { item_id: item.id }, await serviceHeaders());
  expect(res.status).toBe(403);
});

it.each([null, answer(null), answer('{"step":'), answer("{}"), reply("x".repeat(301))])(
  "reports an unusable answer %#",
  async (raw) => {
    const item = await create("Mop");
    setModelRunner(async () => raw);
    const res = await api("POST", path, { item_id: item.id }, headers);
    expect(await res.json()).toMatchObject({ error: "ai_failed" });
  },
);
