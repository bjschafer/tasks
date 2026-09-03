/**
 * Open a screen of the local app, poke at it, and write a screenshot.
 *
 * Meant for eyeballing a change without a phone in hand, and for agents that
 * cannot see the browser any other way. Anything with more than a couple of
 * steps belongs in an e2e spec instead.
 *
 *   bun scripts/drive.ts /backlog
 *   bun scripts/drive.ts / --click "Promote" --out promoted
 *   bun scripts/drive.ts /review --desktop --headed
 */
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { devices, chromium } from "@playwright/test";

const BASE = "http://localhost:5173";
const SHOT_DIR = ".screenshots";

interface Options {
  path: string;
  desktop: boolean;
  headed: boolean;
  clicks: string[];
  out: string;
  settleMs: number;
  fullPage: boolean;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    path: "/",
    desktop: false,
    headed: false,
    clicks: [],
    out: "",
    settleMs: 400,
    fullPage: true,
  };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--desktop":
        opts.desktop = true;
        break;
      case "--headed":
        opts.headed = true;
        break;
      case "--viewport-only":
        opts.fullPage = false;
        break;
      case "--click":
        opts.clicks.push(argv[++i] ?? "");
        break;
      case "--out":
        opts.out = argv[++i] ?? "";
        break;
      case "--wait":
        opts.settleMs = Number(argv[++i] ?? "400");
        break;
      default:
        if (arg !== undefined) rest.push(arg);
    }
  }
  if (rest[0]) opts.path = rest[0].startsWith("/") ? rest[0] : `/${rest[0]}`;
  if (!opts.out) {
    const slug = opts.path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "now";
    opts.out = `${slug}-${opts.desktop ? "desktop" : "mobile"}`;
  }
  return opts;
}

async function serverIsUp(): Promise<boolean> {
  try {
    await fetch(BASE, { signal: AbortSignal.timeout(1500) });
    return true;
  } catch {
    return false;
  }
}

/** Start `bun run dev` only if nothing is listening, and own it if we did. */
async function ensureServer(): Promise<() => void> {
  if (await serverIsUp()) return () => {};
  console.log("starting the dev server...");
  const child = spawn("bun", ["run", "dev"], { stdio: "ignore", detached: true });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    if (await serverIsUp()) return () => child.kill("SIGTERM");
  }
  child.kill("SIGTERM");
  throw new Error("the dev server never came up on :5173");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const stopServer = await ensureServer();
  await mkdir(SHOT_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: !opts.headed });
  const context = await browser.newContext(
    opts.desktop ? devices["Desktop Chrome"] : devices["iPhone 14"],
  );
  const page = await context.newPage();

  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => {
    problems.push(`request failed: ${req.method()} ${req.url()}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });

  await page.goto(`${BASE}${opts.path}`, { waitUntil: "networkidle" });

  for (const name of opts.clicks) {
    // Accessible name first, since that is how the specs address things too;
    // fall back to a raw selector so debugging is not blocked on a11y gaps.
    const byName = page.getByRole("button", { name }).or(page.getByRole("link", { name })).first();
    const target = (await byName.count()) > 0 ? byName : page.locator(name).first();
    await target.click({ timeout: 5000 });
    await page.waitForTimeout(opts.settleMs);
  }

  await page.waitForTimeout(opts.settleMs);
  const shot = `${SHOT_DIR}/${opts.out}.png`;
  await page.screenshot({ path: shot, fullPage: opts.fullPage });

  const heading = await page.getByRole("heading", { level: 1 }).first().textContent();
  console.log(`url:      ${page.url()}`);
  console.log(`heading:  ${heading?.trim() ?? "(none)"}`);
  console.log(`shot:     ${shot}`);
  if (problems.length) {
    console.log("problems:");
    for (const p of new Set(problems)) console.log(`  ${p}`);
  }

  await browser.close();
  stopServer();
}

await main();
