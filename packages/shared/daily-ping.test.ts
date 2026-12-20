/** Release-mode regression tests. A local receiver and an injected transport keep failures offline. */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { doNotTrackSet, parseTelemetryEnvOff, TELEMETRY_CI_VARS } from "./config";
import {
  checkDailyPing, cliDailyPingTool, dailyPingAge, dailyPingBody, dailyPingEndpoint,
  dailyPingOff, type DailyPingTool, firstUseWeek, readDailyPingState, scheduleDailyPing,
} from "./daily-ping";

const VERSION = "0.28.46";
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-04T10:00:00Z"); // a Wednesday
const TODAY = "2026-11-04";

interface Received {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: string;
}

let dataDir: string;
let savedDataDir: string | undefined;
let server: ReturnType<typeof Bun.serve>;
let received: Received[];
let answer: () => number | Promise<number>;

function env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { PLANNOTATOR_TEST_SANDBOX: "1", PLANNOTATOR_TELEMETRY_URL: `http://127.0.0.1:${server.port}`, ...extra };
}

function check(tool: DailyPingTool, now = NOW, extra: Record<string, string> = {}, version: { v: string | undefined } = { v: VERSION }) {
  return checkDailyPing({ version: version.v, tool, release: true, env: env(extra), now, dataDir });
}

function writeState(state: Record<string, unknown>): void {
  writeFileSync(join(dataDir, "ping.json"), JSON.stringify(state));
}
beforeEach(() => {
  savedDataDir = process.env.PLANNOTATOR_DATA_DIR;
  dataDir = mkdtempSync(join(tmpdir(), "plannotator-daily-ping-"));
  process.env.PLANNOTATOR_DATA_DIR = dataDir;
  received = [];
  answer = () => 204;
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      received.push({ method: req.method, path: new URL(req.url).pathname, headers: Object.fromEntries(req.headers), body: await req.text() });
      return new Response(null, { status: await answer() });
    },
  });
});

afterEach(() => {
  server.stop(true);
  if (savedDataDir === undefined) delete process.env.PLANNOTATOR_DATA_DIR;
  else process.env.PLANNOTATOR_DATA_DIR = savedDataDir;
  rmSync(dataDir, { recursive: true, force: true });
});

function snapshot() {
  return readdirSync(dataDir).sort().map((name) => {
    const file = join(dataDir, name);
    return [name, readFileSync(file, "hex"), statSync(file).mtimeMs];
  });
}

describe("no daily ping in release builds", () => {
  test("P01 release entry points neither send nor schedule, even with an explicit version", async () => {
    const urls: string[] = [];
    const fetch = (async (url: string) => {
      urls.push(url);
      return new Response(null, { status: 204 });
    }) as unknown as typeof globalThis.fetch;
    const options = { version: "0.29.47", release: true, env: {}, tool: "plan" as const, dataDir, fetch };
    const timer = spyOn(globalThis, "setTimeout");
    try {
      scheduleDailyPing(options);
      expect(timer).not.toHaveBeenCalled();
    } finally {
      timer.mockRestore();
    }
    await checkDailyPing(options);
    await checkDailyPing(options);
    expect(urls).toEqual([]);
    expect(snapshot()).toEqual([]);
    expect(dailyPingOff(options)).toBe("dev");
    expect(dailyPingBody(VERSION, 2, "plan", true)).toBe('{"version":"0.28.46","age_week":2,"tool":"plan","first":1}');
  });

  test("P02 every tool stays silent on first use, repeats and a new UTC day", async () => {
    for (const tool of ["plan", "review", "inbox", "annotate", "last"] as const) {
      for (const time of [NOW, NOW, NOW + DAY]) expect(await check(tool, time)).toBe("dev");
    }
    expect(received).toEqual([]);
    expect(snapshot()).toEqual([]);
  });

  test("a CLI session counts as its tool: every annotate-last command is last; archive and goal setup count as nothing", () => {
    expect(cliDailyPingTool("plan", undefined)).toBe("plan");
    expect(cliDailyPingTool("plan", "copilot-plan")).toBe("plan");
    expect(cliDailyPingTool("review", "review")).toBe("review");
    expect(cliDailyPingTool("annotate", "annotate")).toBe("annotate");
    for (const command of ["annotate-last", "last", "opencode-annotate-last", "copilot-last"]) expect(cliDailyPingTool("annotate", command)).toBe("last");
    expect(cliDailyPingTool("archive", "archive")).toBeNull();
    expect(cliDailyPingTool("goal-setup", "setup-goal")).toBeNull();
  });

  test("the age bucket is Fedora countme's: first week, weeks 2-4, 5-24, older", () => {
    const monday = "2026-11-02";
    expect(dailyPingAge(monday, "2026-11-08")).toBe(1);
    expect(dailyPingAge(monday, "2026-11-09")).toBe(2);
    expect(dailyPingAge(monday, "2026-11-29")).toBe(2);
    expect(dailyPingAge(monday, "2026-11-30")).toBe(3);
    expect(dailyPingAge(monday, "2027-04-18")).toBe(3);
    expect(dailyPingAge(monday, "2027-04-19")).toBe(4);
  });

  test("P03 legacy favicon preferences never leave the machine or change", async () => {
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ favicon: "glass" }));
    const before = snapshot();
    await check("plan");
    expect(received).toEqual([]);
    expect(snapshot()).toEqual(before);
  });

  test("P04 first launch creates neither first-use state nor lock", async () => {
    await check("review");
    expect(snapshot()).toEqual([]);
    expect(received).toEqual([]);
  });

  test("P05 legacy age reads remain available without recording a new week", async () => {
    const path = join(dataDir, "legacy");
    writeFileSync(path, "fixture");
    utimesSync(path, new Date("2026-01-06"), new Date("2026-01-06"));
    const before = snapshot();
    expect(firstUseWeek(dataDir, TODAY)).toBe("2026-01-05");
    await check("inbox");
    expect(readDailyPingState(dataDir)).toEqual({});
    expect(snapshot()).toEqual(before);
    expect(received).toEqual([]);
  });
});

describe("off means no request", () => {
  const cases: [string, Record<string, string>, string][] = [
    ["NO_ANON_PING=1", { NO_ANON_PING: "1" }, "NO_ANON_PING"],
    ["NO_ANON_PING=yes (any non-empty value but 0)", { NO_ANON_PING: "yes" }, "NO_ANON_PING"],
    ["NO_ANON_PING=false (still non-empty, not 0)", { NO_ANON_PING: "false" }, "NO_ANON_PING"],
    ...TELEMETRY_CI_VARS.map((name): [string, Record<string, string>, string] => [`${name} set`, { [name]: name === "CI" ? "true" : "1" }, "CI"]),
  ];
  for (const [name, extra, reason] of cases) {
    test("P06 " + name, async () => {
      expect(parseTelemetryEnvOff(extra)).toBe(reason);
      expect(await check("plan", NOW, extra)).toBe("dev");
      expect(snapshot()).toEqual([]);
      expect(received).toEqual([]);
    });
  }

  test("P07 false or empty environment switches cannot enable a release", async () => {
    for (const extra of [{ NO_ANON_PING: "0" }, { NO_ANON_PING: "" }, { DO_NOT_TRACK: "0" }, { CI: "false" }]) {
      expect(parseTelemetryEnvOff(extra)).toBeUndefined();
      expect(await check("plan", NOW, extra)).toBe("dev");
    }
    expect(received).toEqual([]);
    expect(snapshot()).toEqual([]);
  });

  test("P08 DO_NOT_TRACK alone is not required by the release policy", async () => {
    expect(parseTelemetryEnvOff({ DO_NOT_TRACK: "1" })).toBeUndefined();
    await check("inbox", NOW, { DO_NOT_TRACK: "1" });
    expect(received).toEqual([]);
    expect(snapshot()).toEqual([]);
  });

  test("P09 combined switches keep parser precedence without changing the release gate", async () => {
    for (const [key, reason] of [["NO_ANON_PING", "NO_ANON_PING"], ["CI", "CI"]] as const) {
      const extra = { DO_NOT_TRACK: "1", [key]: "1" };
      expect(parseTelemetryEnvOff(extra)).toBe(reason);
      expect(await check("review", NOW, extra)).toBe("dev");
    }
    expect(received).toEqual([]);
    expect(snapshot()).toEqual([]);
  });

  test("a dev or source build, whatever the endpoint", async () => {
    for (const version of [undefined, "dev", "0.0.0-dev", "0.28.46-rc.1", "0.28"]) {
      expect(await check("plan", NOW, {}, { v: version })).toBe("dev");
    }
    expect(received).toEqual([]);
  });

  test("a test sandbox cannot select a remote destination", () => {
    expect(dailyPingEndpoint(VERSION, { PLANNOTATOR_TEST_SANDBOX: "1" })).toBeNull();
    expect(dailyPingEndpoint(VERSION, { NODE_ENV: "test" })).toBeNull();
    expect(dailyPingEndpoint(VERSION, { PLANNOTATOR_TEST_SANDBOX: "1", PLANNOTATOR_TELEMETRY_URL: "https://ping.plannotator.ai" })).toBeNull();
    expect(dailyPingEndpoint(VERSION, { PLANNOTATOR_TEST_SANDBOX: "1", PLANNOTATOR_TELEMETRY_URL: "http://example.com" })).toBeNull();
  });

  test("P10 marked releases reject default, remote and local destinations", () => {
    for (const vars of [{}, env(), { PLANNOTATOR_TELEMETRY_URL: "https://example.invalid" }]) {
      expect(dailyPingEndpoint(VERSION, vars, true)).toBeNull();
      expect(dailyPingEndpoint(VERSION, vars, false)).toBeNull();
    }
  });
});

describe("doNotTrackSet (usage metrics only; the ping ignores it)", () => {
  test("any value but empty, 0, false, no or off means set", () => {
    for (const v of ["1", "true", "yes", "TRUE", " 1 ", "anything"]) expect(doNotTrackSet({ DO_NOT_TRACK: v })).toBe(true);
    for (const v of ["", " ", "0", "false", "FALSE", "no", "off", " Off "]) expect(doNotTrackSet({ DO_NOT_TRACK: v })).toBe(false);
    expect(doNotTrackSet({})).toBe(false);
    expect(doNotTrackSet({ NO_ANON_PING: "1" })).toBe(false);
  });
});

describe("no retry or lock mutation", () => {
  test("P11 receiver failures cannot start a send or a retry", async () => {
    answer = () => 503;
    await check("annotate");
    answer = () => 204;
    await check("annotate", NOW + DAY);
    expect(received).toEqual([]);
    expect(snapshot()).toEqual([]);
  });

  test("P12 an offline transport is never called on repeated attempts", async () => {
    let calls = 0;
    const fetch = (async () => { calls++; throw new Error("offline"); }) as unknown as typeof globalThis.fetch;
    for (let n = 0; n < 2; n++) {
      await checkDailyPing({ version: VERSION, release: true, dataDir, env: {}, tool: "last", fetch });
    }
    expect(calls).toBe(0);
    expect(snapshot()).toEqual([]);
  });

  test("P13 both active and stale locks remain intact", async () => {
    const lock = join(dataDir, "ping.lock");
    writeFileSync(lock, "owner");
    for (const age of [0, 120000]) {
      const t = new Date(Date.now() - age);
      utimesSync(lock, t, t);
      const before = snapshot();
      await check("plan");
      expect(snapshot()).toEqual(before);
    }
    expect(received).toEqual([]);
  });

  test("P14 a concurrent lock owner and old sent list cannot be overwritten", async () => {
    writeState({ firstWeek: "2026-01-05", day: TODAY, sent: ["plan"] });
    const lock = join(dataDir, "ping.lock");
    const checking = check("review");
    writeFileSync(lock, "other-owner");
    const before = snapshot();
    await checking;
    expect(snapshot()).toEqual(before);
    expect(received).toEqual([]);
  });

  for (const [label, other] of [["P15 same tool", "plan"], ["P16 different tools", "review"]] as const) {
    test(label + ": racing checks never send or create state", async () => {
      expect(await Promise.all([check("plan"), check(other)])).toEqual(["dev", "dev"]);
      expect(received).toEqual([]);
      expect(snapshot()).toEqual([]);
    });
  }
});
