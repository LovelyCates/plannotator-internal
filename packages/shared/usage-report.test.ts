/** Exercise release defaults with a synthetic history and an injected, offline transport. */
import { describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseUsageReport } from "@plannotator/core/usage-metrics";
import {
  acquireUsageLock,
  buildUsageReport,
  clearUsageCounts,
  checkUsageReport,
  countToolUsage,
  countUsage,
  flushUsage,
  noteUsageGroup,
  readUsageDay,
  releaseUsageLock,
  scheduleUsageReport,
  USAGE_DAY_CAP,
  USAGE_DAY_FILE_MAX_BYTES,
  USAGE_SEND_DELAY_MAX_MS,
  USAGE_SEND_DELAY_MIN_MS,
  usageMetricsOff,
  usageOff,
  usageReportEndpoint,
  usageSendDelay,
} from "./usage-report";

const NOW = Date.parse("2026-11-30T15:00:00Z");
const DAY = 86_400_000;
const TOMORROW = NOW + DAY;
const SANDBOX = { PLANNOTATOR_TEST_SANDBOX: "1", PLANNOTATOR_TELEMETRY_URL: "http://127.0.0.1:9" } as NodeJS.ProcessEnv;
const VERSION = "0.29.0";

function dir() {
  return mkdtempSync(join(tmpdir(), "usage-report-"));
}

/** A fetch that records bodies and answers `answer(body, i)` (a status, or throws / hangs until aborted). */
function recorder(answer: number | "throw" | "hang" | ((body: string, i: number) => number | Promise<number>) = 204) {
  const bodies: string[] = [];
  const urls: string[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    urls.push(String(url));
    const body = String(init.body);
    bodies.push(body);
    if (answer === "throw") throw new TypeError("getaddrinfo ENOTFOUND ping.plannotator.ai");
    if (answer === "hang") {
      await new Promise((resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError"))));
    }
    const status = typeof answer === "function" ? await answer(body, bodies.length - 1) : (answer as number);
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fetch, bodies, urls };
}

const base = (dataDir: string, extra: Record<string, unknown> = {}) => ({
  version: VERSION, env: {}, release: true, config: () => ({}), dataDir, now: NOW, ...extra,
});

function seed() {
  const root = dir();
  const folder = join(root, "usage");
  mkdirSync(folder);
  for (const day of ["2026-11-29", "2026-11-30"]) {
    writeFileSync(join(folder, day + ".txt"), "@plan\n@review\n@inbox\nplan.comment 3\nreview.ask_ai 7\n");
  }
  writeFileSync(join(folder, "state.json"), '{"tried":{},"sent":{}}');
  return root;
}

function snapshot(root: string) {
  return readdirSync(root, { recursive: true }).sort().map((name) => {
    const path = join(root, name);
    const stat = statSync(path);
    return [name, stat.mtimeMs, stat.isFile() ? readFileSync(path, "hex") : "directory"];
  });
}

async function countDay(dataDir: string, now = NOW) {
  noteUsageGroup("plan", base(dataDir, { now }));
  countUsage("plan.comment", 3, base(dataDir, { now }));
  countUsage("plan.thumbs_up", 1, base(dataDir, { now }));
  noteUsageGroup("review", base(dataDir, { now }));
  countUsage("review.ask_ai", 7, base(dataDir, { now }));
  await flushUsage(dataDir);
}

describe("the off switches", () => {
  test("DO_NOT_TRACK: any value but empty, 0, false, no or off", () => {
    for (const v of ["1", "true", "yes", "on", "anything", " 1 "]) expect({ v, off: usageMetricsOff({ DO_NOT_TRACK: v }, {}) }).toEqual({ v, off: "DO_NOT_TRACK" });
    for (const v of ["", "0", "false", "no", "off", "FALSE", " No "]) expect({ v, off: usageMetricsOff({ DO_NOT_TRACK: v }, {}) }).toEqual({ v, off: null });
  });

  test("DO_NOT_TRACK, NO_ANON_PING, CI and the setting each turn usage totals off; nothing turns them on", () => {
    expect(usageMetricsOff({}, {})).toBeNull();
    expect(usageMetricsOff({ DO_NOT_TRACK: "1" }, {})).toBe("DO_NOT_TRACK");
    expect(usageMetricsOff({ NO_ANON_PING: "1" }, {})).toBe("NO_ANON_PING");
    expect(usageMetricsOff({ NO_ANON_PING: "0" }, {})).toBeNull();
    expect(usageMetricsOff({ GITHUB_ACTIONS: "true" }, {})).toBe("CI");
    expect(usageMetricsOff({}, { usageMetrics: false })).toBe("setting");
    expect(usageMetricsOff({ DO_NOT_TRACK: "0" }, { usageMetrics: true })).toBeNull();
  });

  test("U01 even marked releases and sandbox loopback URLs have no endpoint", () => {
    for (const env of [{}, SANDBOX, { PLANNOTATOR_TELEMETRY_URL: "https://example.invalid" }]) {
      for (const release of [false, true]) {
        expect(usageReportEndpoint(VERSION, env, release)).toBeNull();
        expect(usageOff({ version: VERSION, env, release, config: () => ({ usageMetrics: true }) })).toBe("dev");
      }
    }
  });

  test("U02 neither explicit enablement nor disablement writes, sends or removes legacy data", async () => {
    for (const vars of [{}, { DO_NOT_TRACK: "1" }, { NO_ANON_PING: "1" }, { CI: "true" }, SANDBOX]) {
      for (const value of [true, false, undefined]) {
        const root = seed();
        const before = snapshot(root);
        const { fetch, urls } = recorder();
        const options = base(root, { env: vars, config: () => ({ usageMetrics: value }) });
        noteUsageGroup("plan", options);
        countUsage("plan.comment", 3, options);
        await flushUsage(root);
        await checkUsageReport({ ...options, now: TOMORROW, fetch });
        expect(urls).toEqual([]);
        expect(snapshot(root)).toEqual(before);
      }
    }
  });
});

describe("history, retries and concurrency", () => {
  test("U03 a valid multi-day, multi-group backlog never enters the transport", async () => {
    const root = seed();
    const before = snapshot(root);
    const { fetch, bodies } = recorder();
    const day = await readUsageDay(root, "2026-11-30");
    expect([...day.groups]).toEqual(["plan", "review", "inbox"]);
    for (const group of ["plan", "review"] as const) {
      const report = buildUsageReport("2026-11-30", [group], day.counts, null);
      expect(parseUsageReport(JSON.stringify(report), "2026-12-01")?.groups).toEqual([group]);
    }
    await countDay(root);
    await checkUsageReport({ ...base(root), now: TOMORROW, fetch });
    expect(bodies).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  test("U04 neither the Inbox nor a tool reads facts or sends another group's history", async () => {
    const root = seed();
    const before = snapshot(root);
    let facts = 0;
    const { fetch, urls } = recorder();
    for (const inboxFacts of [undefined, () => { facts++; return {}; }]) {
      await checkUsageReport({ ...base(root), now: TOMORROW, fetch, inboxFacts });
    }
    expect({ facts, urls }).toEqual({ facts: 0, urls: [] });
    expect(snapshot(root)).toEqual(before);
  });

  test("U05 a partial sent ledger survives repeated starts without marking the remaining groups", async () => {
    const root = seed();
    writeFileSync(join(root, "usage", "state.json"), '{"tried":{},"sent":{"2026-11-30":["plan"]}}');
    const before = snapshot(root);
    const { fetch, bodies } = recorder(204);
    for (let i = 0; i < 3; i++) await checkUsageReport({ ...base(root), now: TOMORROW, fetch });
    expect(bodies).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  for (const [name, statuses, days] of [
    ["U06 permanent rejection and rate limits", [413, 404, 429], 2],
    ["U07 no schema fallback or retry on 400", [400], 2],
    ["U08 no retry or pruning after the seven-day window", [400], 9],
    ["U10 missing, offline, timeout or broken receiver", [404, 500, "throw", "hang"], 2],
  ] as const) {
    test(name, async () => {
      for (const status of statuses) {
        const root = seed();
        const before = snapshot(root);
        const { fetch, urls } = recorder(status);
        for (let day = 0; day < days; day++) {
          const opts = { ...base(root), now: TOMORROW + day * DAY, fetch };
          await checkUsageReport(opts);
          await checkUsageReport(opts);
        }
        expect(urls).toEqual([]);
        expect(snapshot(root)).toEqual(before);
      }
    });
  }

  test("U09 racing checks do not contend for a send lock", async () => {
    const root = seed();
    const before = snapshot(root);
    const { fetch, urls } = recorder();
    const options = { ...base(root), now: TOMORROW, fetch };
    expect(await Promise.all([checkUsageReport(options), checkUsageReport(options)])).toEqual(["dev", "dev"]);
    expect(urls).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  test("U11 expired daily files remain byte-identical", async () => {
    const root = seed();
    const before = snapshot(root);
    const { fetch, urls } = recorder();
    await checkUsageReport({ ...base(root), now: NOW + 10 * DAY, fetch });
    expect(urls).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  test("U12 a throwing facts provider is never entered", async () => {
    const root = seed();
    const { fetch, urls } = recorder();
    let calls = 0;
    await checkUsageReport({ ...base(root), now: TOMORROW, fetch, inboxFacts: () => { calls++; throw Error("unexpected"); } });
    expect({ urls, calls }).toEqual({ urls: [], calls: 0 });
  });

  test("delay bounds remain compatible but even zero delay cannot arm a timer", async () => {
    expect(usageSendDelay(() => 0)).toBe(USAGE_SEND_DELAY_MIN_MS);
    expect(usageSendDelay(() => 0.999999)).toBeLessThan(USAGE_SEND_DELAY_MAX_MS);
    expect(USAGE_SEND_DELAY_MIN_MS).toBe(5 * 60_000);
    expect(USAGE_SEND_DELAY_MAX_MS).toBe(55 * 60_000);
    const seen = new Set(Array.from({ length: 20 }, () => usageSendDelay()));
    expect(seen.size).toBeGreaterThan(1);
    const root = seed();
    const before = snapshot(root);
    const { fetch, urls } = recorder();
    const timer = spyOn(globalThis, "setTimeout");
    try {
      const opts = { ...base(root), now: TOMORROW, fetch };
      scheduleUsageReport({ ...opts, delayMs: 0 });
      scheduleUsageReport(opts);
      noteUsageGroup("plan", opts);
      countUsage("plan.comment", 1, opts);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      timer.mockRestore();
    }
    await Bun.sleep(50);
    expect(urls).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });
});

describe("the day files and the locks", () => {
  test("U13 burst writes stay inert and the legacy reader still caps old counts", async () => {
    const dataDir = dir();
    noteUsageGroup("plan", base(dataDir));
    for (let i = 0; i < 300; i++) {
      countUsage("plan.comment", 1, base(dataDir));
      if (i % 3 === 0) countUsage("plan.copy", 1, base(dataDir));
      await flushUsage(dataDir);
    }
    for (let i = 0; i < USAGE_DAY_CAP / 100; i++) {
      countUsage("plan.comment", 100, base(dataDir));
      countUsage("plan.copy", 100, base(dataDir));
      await flushUsage(dataDir);
    }
    expect(snapshot(dataDir)).toEqual([]);
    mkdirSync(join(dataDir, "usage"));
    writeFileSync(join(dataDir, "usage", "2026-11-30.txt"), "@plan\nplan.comment 9999\nplan.copy 9999\n");
    const capped = await readUsageDay(dataDir, "2026-11-30");
    expect([capped.counts.get("plan.comment"), capped.counts.get("plan.copy")]).toEqual([USAGE_DAY_CAP, USAGE_DAY_CAP]);
    const report = buildUsageReport("2026-11-30", ["plan"], capped.counts, null);
    expect(Object.fromEntries(parseUsageReport(JSON.stringify(report), "2026-12-01")!.facts)["plan.comment"]).toBe("21+");
  });

  test("a lock is released only by its holder; a stale one is taken over, and its old holder cannot remove the new one", async () => {
    const d = dir();
    const path = join(d, "send.lock");
    const a = await acquireUsageLock(path, 60_000);
    expect(a).not.toBeNull();
    expect(await acquireUsageLock(path, 60_000)).toBeNull();
    // A slow holder: its lock is not stale yet, so nobody removes it.
    expect(existsSync(path)).toBe(true);
    // Once stale (not refreshed for longer than the timeout), another takes it over.
    utimesSync(path, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
    const b = await acquireUsageLock(path, 60_000);
    expect(b).not.toBeNull();
    // The old holder wakes up and releases: the new holder's lock stays.
    await releaseUsageLock(a!);
    expect(readFileSync(path, "utf-8")).toBe(b!.token);
    await releaseUsageLock(b!);
    expect(existsSync(path)).toBe(false);
  });
});

describe("history is retained", () => {
  test("U14 stale and fresh temporary files are not removed", async () => {
    const root = seed();
    for (const age of [0, DAY]) {
      const file = join(root, "usage", age + ".tmp");
      writeFileSync(file, "partial");
      utimesSync(file, new Date(NOW - age), new Date(NOW - age));
    }
    const before = snapshot(root);
    const { fetch, urls } = recorder();
    await checkUsageReport({ ...base(root), fetch });
    expect(urls).toEqual([]);
    expect(snapshot(root)).toEqual(before);
  });

  test("U15 startup does not prune old days", async () => {
    const root = seed();
    const before = snapshot(root);
    noteUsageGroup("review", base(root, { now: NOW + 14 * DAY }));
    await flushUsage(root);
    expect(snapshot(root)).toEqual(before);
  });

  test("U16 off switches and explicit cleanup leave legacy data alone", async () => {
    const root = seed();
    const before = snapshot(root);
    for (const extra of [{ env: { CI: "true" } }, { config: () => ({ usageMetrics: false }) }]) {
      noteUsageGroup("plan", base(root, extra));
      await clearUsageCounts(root);
      expect(snapshot(root)).toEqual(before);
    }
  });

  test("counts still in memory when usage totals are turned off are dropped, not written", async () => {
    const dataDir = dir();
    const config: { usageMetrics?: boolean } = {};
    countUsage("plan.comment", 2, base(dataDir, { config: () => config }));
    noteUsageGroup("plan", base(dataDir, { config: () => config }));
    config.usageMetrics = false;
    await flushUsage(dataDir);
    expect(existsSync(join(dataDir, "usage", "2026-11-30.txt"))).toBe(false);
  });
});

describe("a hostile or broken data folder", () => {
  test("U17 an unwritable data folder: counting, flushing and checking throw nothing", async () => {
    const parent = dir();
    const file = join(parent, "not-a-folder");
    writeFileSync(file, "x");
    countUsage("plan.comment", 1, base(file));
    noteUsageGroup("plan", base(file));
    await flushUsage(file);
    const { fetch, bodies } = recorder();
    expect(await checkUsageReport(base(file, { now: TOMORROW, fetch }))).toBe("dev");
    expect(bodies).toEqual([]);
    // A read-only folder.
    const ro = dir();
    mkdirSync(join(ro, "usage"));
    chmodSync(join(ro, "usage"), 0o500);
    countUsage("plan.comment", 1, base(ro));
    await flushUsage(ro);
    expect(await checkUsageReport(base(ro, { now: TOMORROW, fetch }))).toBe("dev");
    expect(bodies).toEqual([]);
    chmodSync(join(ro, "usage"), 0o700);
  });

  test("U18 corrupt and oversized files are ignored without throwing; a corrupt state remains untouched", async () => {
    const dataDir = dir();
    mkdirSync(join(dataDir, "usage"));
    writeFileSync(join(dataDir, "usage", "state.json"), "{not json");
    writeFileSync(join(dataDir, "usage", "2026-11-30.txt"), "@plan\nplan.comment 2\nplan.comment x\nplan.comment -4\nplan.comment 9999999999\n\u0000\u0001garbage\nplan.comment 1 extra\n");
    writeFileSync(join(dataDir, "usage", "2026-11-29.txt"), `@plan\n${"plan.comment 1\n".repeat(USAGE_DAY_FILE_MAX_BYTES / 10)}`);
    const day = await readUsageDay(dataDir, "2026-11-30");
    expect([...day.counts]).toEqual([["plan.comment", 2]]);
    expect((await readUsageDay(dataDir, "2026-11-29")).counts.size).toBe(0);
    const { fetch, bodies } = recorder();
    const before = snapshot(dataDir);
    await checkUsageReport({ ...base(dataDir), now: TOMORROW, fetch });
    expect(bodies).toEqual([]);
    expect(snapshot(dataDir)).toEqual(before);
  });

  test("U19 text that is not a listed fact never reaches a body or the state", async () => {
    const dataDir = dir();
    const secrets = ["harbor", "Charlie Dunn", "/Users/someone/secret-repo", "fix the login bug", "release-tag", "sk-live-123"];
    noteUsageGroup("plan", base(dataDir));
    noteUsageGroup("inbox", base(dataDir));
    for (const s of secrets) {
      countUsage(`plan.${s}`, 1, base(dataDir));
      countUsage(`inbox.tags.${s}`, 1, base(dataDir));
      countUsage(s, 1, base(dataDir));
      countUsage(`plan.comment ${s}`, 1, base(dataDir));
    }
    expect(snapshot(dataDir)).toEqual([]);
    mkdirSync(join(dataDir, "usage"));
    await flushUsage(dataDir);
    writeFileSync(join(dataDir, "usage", "2026-11-30.txt"), secrets.map((s) => `plan.comment 1 ${s}\n@${s}\n${s} 3\nplan.${s} 2\n`).join(""), { flag: "a" });
    const inboxFacts = () => Object.fromEntries([...secrets.map((s) => [`inbox.tags.${s}`, 9]), ["inbox.tags.defined", 3], ["__proto__", 1]]);
    const { fetch, bodies } = recorder();
    await checkUsageReport(base(dataDir, { now: TOMORROW, fetch, inboxFacts }));
    expect(bodies).toEqual([]);
    expect(existsSync(join(dataDir, "usage", "state.json"))).toBe(false);
    expect((await readUsageDay(dataDir, "2026-11-30")).counts.size).toBe(0);
  });
});

describe("the review tools' toolbar counts", () => {
  test("U20 valid, invalid and oversized toolbar counts all stay out of storage", async () => {
    const dataDir = dir();
    countToolUsage("plan", { counts: { comment: 2, thumbs_up: 1, suggestion: 4, harbor: 3, delete: "1", ask_ai: -1, copy: 1e9 } }, base(dataDir));
    countToolUsage("review", { counts: { comment: 1, thumbs_up: 5, suggestion: 1, "review.comment": 9 } }, base(dataDir));
    countToolUsage("annotate", "not an object" as unknown, base(dataDir));
    countToolUsage("annotate", { counts: ["comment"] }, base(dataDir));
    await flushUsage(dataDir);
    const day = await readUsageDay(dataDir, "2026-11-30");
    expect(Object.fromEntries(day.counts)).toEqual({});
    expect(snapshot(dataDir)).toEqual([]);
  });
});

describe("legacy sent reports", () => {
  test("U21 the previous release’s stored body is neither replayed nor removed", async () => {
    const dataDir = dir();
    mkdirSync(join(dataDir, "usage"), { recursive: true });
    writeFileSync(join(dataDir, "usage", "state.json"), JSON.stringify({ tried: {}, sent: {}, last: { plan: { day: "2026-11-20", body: '{"v":1}' } } }));
    const { fetch, bodies } = recorder();
    const before = snapshot(dataDir);
    await countDay(dataDir);
    await checkUsageReport({ ...base(dataDir), now: TOMORROW, fetch, inboxFacts: () => ({ "inbox.caps.board": 1 }) });
    expect(bodies).toEqual([]);
    expect(snapshot(dataDir)).toEqual(before);
  });
});
