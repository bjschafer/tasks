import { applyD1Migrations, env } from "cloudflare:test";
import { beforeEach } from "vitest";
import { installFetchMock, resetCalendarMock } from "./helpers";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
installFetchMock();

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM item_events"),
    env.DB.prepare("DELETE FROM idempotency"),
    env.DB.prepare("DELETE FROM items"),
    // Before users: push_subscriptions.email references it.
    env.DB.prepare("DELETE FROM push_subscriptions"),
    env.DB.prepare("DELETE FROM users"),
  ]);
  resetCalendarMock();
});
