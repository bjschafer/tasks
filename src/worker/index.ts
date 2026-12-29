import { Hono } from "hono";
import { draftItems } from "./ai";
import { approach } from "./approach";
import { getAttention } from "./attention";
import { authMiddleware } from "./auth";
import type { AuthVars } from "./db";
import { getDigest, runDigest } from "./digest";
import { ApiError } from "./errors";
import { listEvents } from "./events";
import { firstStep } from "./first-step";
import { interests } from "./interests";
import { createItem, getItem, listItems, patchItem } from "./items";
import { getPushKey, subscribe, unsubscribe } from "./push";
import { cancelResurface, scheduleResurface } from "./resurfacing";
import { matchSituation } from "./situation";
import { getStats } from "./stats";
import {
  complete,
  demote,
  drop,
  markLook,
  promote,
  restore,
  split,
  start,
  unmarkLook,
} from "./transitions";
import { getMe, patchMe } from "./users";

const api = new Hono<{ Bindings: Env; Variables: AuthVars }>();

// Public, no auth: keep first so authMiddleware (registered with app.use
// below) never runs for it.
api.get("/health", (c) => c.json({ ok: true }));

api.use("*", authMiddleware);

api.get("/me", getMe);
api.patch("/me", patchMe);

api.post("/items", createItem);
api.get("/items", listItems);
api.get("/items/:id", getItem);
api.patch("/items/:id", patchItem);

api.post("/items/:id/mark-look", markLook);
api.post("/items/:id/unmark-look", unmarkLook);
api.post("/items/:id/promote", promote);
api.post("/items/:id/demote", demote);
api.post("/items/:id/start", start);
api.post("/items/:id/resurface", scheduleResurface);
api.delete("/items/:id/resurface", cancelResurface);
api.post("/items/:id/complete", complete);
api.post("/items/:id/drop", drop);
api.post("/items/:id/restore", restore);
api.post("/items/:id/split", split);

api.get("/digest", getDigest);
api.get("/events", listEvents);
api.get("/attention", getAttention);
api.get("/stats", getStats);

api.get("/push/key", getPushKey);
api.post("/push/subscriptions", subscribe);
api.delete("/push/subscriptions", unsubscribe);

api.post("/ai/draft-items", draftItems);
api.post("/ai/match-situation", matchSituation);
api.post("/ai/first-step", firstStep);
api.post("/ai/interests", interests);
api.post("/ai/approach", approach);

const app = new Hono<{ Bindings: Env; Variables: AuthVars }>();
app.route("/api/v1", api);

app.notFound((c) => c.json({ error: "not_found", message: "not found" }, 404));

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json(err.toJSON(), err.status as 400 | 401 | 403 | 404 | 409 | 502);
  }
  console.error(err);
  return c.json({ error: "internal", message: "internal server error" }, 500);
});

const handler: ExportedHandler<Env> = {
  fetch: app.fetch,
  scheduled(event, env, ctx) {
    ctx.waitUntil(runDigest(env, ctx, new Date(event.scheduledTime)));
  },
};

export default handler;
