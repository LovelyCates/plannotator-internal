/** Compatibility API for this distribution. No counters, timers, uploads or automatic cleanup. */
import { randomBytes } from "node:crypto";
import { readFile, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  USAGE_FACTS,
  USAGE_GROUPS,
  USAGE_MAX_DAYS_BACK,
  USAGE_SHARE_MIN,
  type UsageFacts,
  type UsageGroup,
  type UsageToolGroup,
  type UsageReport,
  usageBucket,
  usageFact,
  usageFactGroup,
  usageReportBody,
  usageValueOf,
  usageVersionFor,
} from "@plannotator/core/usage-metrics";
import { doNotTrackSet, parseTelemetryEnvOff, type PlannotatorConfig } from "./config";
import { type DailyPingTool, utcDay } from "./daily-ping";

export const USAGE_DIR = "usage";
export const USAGE_STATE_FILE = "state.json";
export const USAGE_LOCK_FILE = "send.lock";
export const USAGE_WRITE_LOCK_FILE = "write.lock";
/** One report gives up after this long; the rest wait for the next UTC day. */
export const USAGE_SEND_TIMEOUT_MS = 3_000;
/** How long counts stay in memory before they are written to the day's file. */
export const USAGE_FLUSH_MS = 5_000;
/** A compacted day file is a few KB (one line per fact); one larger than this is not ours: ignored. */
export const USAGE_DAY_FILE_MAX_BYTES = 64 * 1024;
/** The most one fact can add in one call (a window's or a toolbar's batch). Any count over 20 is "21+" anyway. */
export const USAGE_MAX_ADD = 100;
/** The most one fact counts in one day: a buggy page cannot push a count past it (it is "21+" long before). */
export const USAGE_DAY_CAP = 1_000;
/** The send waits this long, at least and at most, after the process's ping moment (uniformly, drawn each time). */
export const USAGE_SEND_DELAY_MIN_MS = 5 * 60_000;
export const USAGE_SEND_DELAY_MAX_MS = 55 * 60_000;
/** A send lock not refreshed for this long belongs to a process that died: another may take it. */
const DAY_MS = 86_400_000;

export type UsageOff = "dev" | "managed" | "DO_NOT_TRACK" | "NO_ANON_PING" | "CI" | "setting";

/**
 * Why the environment or the setting turns usage totals off, or null. The build gate is `usageReportEndpoint`.
 * Managed `telemetry: false`, NO_ANON_PING and the CI variables are the ping's own `parseTelemetryEnvOff`; DO_NOT_TRACK is `doNotTrackSet`.
 */
export function usageMetricsOff(env: NodeJS.ProcessEnv, config: Pick<PlannotatorConfig, "usageMetrics"> | null | undefined): Exclude<UsageOff, "dev"> | null {
  const envOff = parseTelemetryEnvOff(env);
  if (envOff === "managed") return envOff;
  if (doNotTrackSet(env)) return "DO_NOT_TRACK";
  if (envOff) return envOff;
  if (config?.usageMetrics === false) return "setting";
  return null;
}

export function usageReportEndpoint(_version: string | undefined, _env?: NodeJS.ProcessEnv, _release?: boolean): string | null {
  return null;
}

export interface UsageGateDeps {
  version: string | undefined;
  release?: boolean;
  env?: NodeJS.ProcessEnv;
  /** Legacy callback, never invoked by this build. */
  config?: () => Pick<PlannotatorConfig, "usageMetrics"> | null;
}

/** Keep the disabled result independent of user settings and environment overrides. */
export function usageOff(_deps: UsageGateDeps): UsageOff | null {
  return "dev";
}

// ── Debug ──

let debugged = false;
/** One line, once per process, under PLANNOTATOR_DEBUG. Usage totals never speak otherwise. Never the input. */
function debugOnce(what: string, err: unknown): void {
  if (debugged || !process.env.PLANNOTATOR_DEBUG) return;
  debugged = true;
  try {
    console.error(`[plannotator] usage totals: ${what}: ${err instanceof Error ? err.name : "error"}`);
  } catch {
    // Nothing to do.
  }
}

// ── Locks ──

/** A held lock: its file and the token written in it (released only while the file still holds it). */
export interface UsageLock {
  path: string;
  token: string;
}

/**
 * Take the lock at `path`, or null when another process holds it. A lock file
 * whose mtime is older than `staleMs` belongs to a process that died; it is
 * removed only after reading it twice (same token, still stale), then taken
 * with O_EXCL like a fresh one, so two takers cannot both win.
 */
export async function acquireUsageLock(path: string, staleMs: number, now: () => number = Date.now): Promise<UsageLock | null> {
  const token = randomBytes(8).toString("hex");
  const create = async () => {
    try {
      await writeFile(path, token, { flag: "wx", mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  };
  if (await create()) return { path, token };
  try {
    const seen = await readFile(path, "utf-8");
    if (now() - (await stat(path)).mtimeMs <= staleMs) return null;
    // Stale: check again right before removing it, so a lock just taken over by someone else is left alone.
    if ((await readFile(path, "utf-8")) !== seen || now() - (await stat(path)).mtimeMs <= staleMs) return null;
    await unlink(path);
  } catch {
    return null;
  }
  return (await create()) ? { path, token } : null;
}

/** Whether `lock` is still ours; when it is, its mtime is refreshed so nobody takes it as stale. */
export async function refreshUsageLock(lock: UsageLock): Promise<boolean> {
  try {
    if ((await readFile(lock.path, "utf-8")) !== lock.token) return false;
    const at = new Date();
    await utimes(lock.path, at, at);
    return true;
  } catch {
    return false;
  }
}

/** Release `lock` only while the file still holds our token (a lock taken over by another is theirs). */
export async function releaseUsageLock(lock: UsageLock): Promise<void> {
  try {
    if ((await readFile(lock.path, "utf-8")) === lock.token) await unlink(lock.path);
  } catch {
    // Gone already.
  }
}

export interface UsageCountOptions extends UsageGateDeps {
  dataDir?: string;
  now?: number;
}

export function resetUsageGate(): void {}

export function countUsage(_path: string, _n?: number, _given?: UsageCountOptions): void {}

/** The report group a daily-ping tool counts as (annotate-last uses annotate's toolbar). */
export function usageGroupOfTool(tool: DailyPingTool): UsageGroup {
  return tool === "last" ? "annotate" : tool;
}

export function noteUsageGroup(_group: UsageGroup, _given?: UsageCountOptions): void {}

export async function flushUsage(_dataDir?: string): Promise<void> {}

/** Parse a day file's text: groups and summed counts; anything else is skipped. */
function parseDayText(text: string, out: UsageDay): void {
  for (const line of text.split("\n")) {
    if (line.startsWith("@")) {
      const g = line.slice(1).trim();
      if ((USAGE_GROUPS as readonly string[]).includes(g)) out.groups.add(g as UsageGroup);
      continue;
    }
    const [key, raw, extra] = line.split(" ");
    if (extra !== undefined || !key || !usageFact(key)) continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > USAGE_DAY_CAP * 10) continue;
    out.counts.set(key, Math.min((out.counts.get(key) ?? 0) + n, USAGE_DAY_CAP));
  }
}

async function readDayFile(path: string): Promise<UsageDay> {
  const out: UsageDay = { groups: new Set(), counts: new Map() };
  try {
    if ((await stat(path)).size > USAGE_DAY_FILE_MAX_BYTES) return out;
    parseDayText(await readFile(path, "utf-8"), out);
  } catch {
    // Missing or unreadable: nothing.
  }
  return out;
}

/** The review tools' counter route (plan review, annotate, code review; both server runtimes). */
export const USAGE_TOOL_COUNT_PATH = "/api/usage-count";

/** The most keys one counter batch may carry; the rest are dropped. */
export const USAGE_MAX_BATCH_KEYS = 32;

export function countToolUsage(_group: UsageToolGroup, _body: unknown, _opts?: UsageCountOptions): void {}

// ── Reading ──

export interface UsageDay {
  groups: Set<UsageGroup>;
  /** Fact path → count (what the day file adds up to). */
  counts: Map<string, number>;
}

/** Explicit read access to legacy day files. */
export async function readUsageDay(dataDir: string, day: string): Promise<UsageDay> {
  return readDayFile(join(dataDir, USAGE_DIR, `${day}.txt`));
}

// ── The report ──

/** Raw numbers per fact (a switch: 0 or 1; a count: any whole number). */
export type UsageRawFacts = Record<string, number>;

/**
 * The report for `day` from the day's counts and, for the `inbox` group, the
 * facts the Inbox worked out. Every fact in the carried groups is bucketed;
 * nothing outside the fixed list can get in (usageReportBody throws on it).
 */
export function buildUsageReport(day: string, groups: readonly UsageGroup[], counts: Map<string, number>, inboxFacts: UsageRawFacts | null, version?: number): UsageReport {
  const facts: UsageFacts = {};
  // A fact worked out whole (the Inbox's version-4 facts) that is missing sends the version before: never a made-up zero.
  const worked = usageVersionFor(groups, (path) => typeof inboxFacts?.[path] === "number" && Number.isFinite(inboxFacts[path]));
  const v = Math.min(version ?? worked, worked);
  for (const def of USAGE_FACTS) {
    const group = usageFactGroup(def.path);
    if (!groups.includes(group) || def.since > v) continue;
    if (def.computed) {
      facts[def.path] = usageValueOf(def, inboxFacts![def.path]!);
      continue;
    }
    if (def.share) {
      const part = counts.get(def.share[0]) ?? 0, whole = counts.get(def.share[1]) ?? 0;
      facts[def.path] = usageValueOf(def, whole >= USAGE_SHARE_MIN ? (Math.min(part, whole) * 100) / whole : -1);
      continue;
    }
    const raw = (counts.get(def.path) ?? 0) + (group === "inbox" ? Number(inboxFacts?.[def.path] ?? 0) || 0 : 0);
    facts[def.path] = def.kind === "switch" ? (raw > 0 ? 1 : 0) : usageBucket(raw);
  }
  return usageReportBody(day, groups, facts, v);
}

/** The days a check looks at: from USAGE_MAX_DAYS_BACK days ago to yesterday, oldest first. */
function reportDays(today: string): string[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  const out: string[] = [];
  for (let back = USAGE_MAX_DAYS_BACK; back >= 1; back--) out.push(utcDay(t - back * DAY_MS));
  return out;
}

/** One report a check would send: its day, its one group, and the exact body. */
export interface PendingUsageReport {
  day: string;
  group: UsageGroup;
  body: string;
  /**
   * The same report at the version before (the facts that version had, unchanged), when the body is newer than
   * version 1: sent once in its place if the Worker refuses the body (a Worker not yet deployed with the new
   * version answers 400), so a release that reaches people before the Worker loses nothing it sent before.
   */
  fallback?: string;
}

/**
 * The reports a check would send now, oldest day first: one per day and noted
 * group not yet sent, the `inbox` group only with `inboxFacts` (the Inbox's
 * own check). A day's `inboxFacts` that throws leaves its Inbox
 * group for the next check. Lazy per day, so a check that stops early builds
 * no more.
 */
export async function* pendingUsageReports(dataDir: string, today: string, sent: Record<string, UsageGroup[]>, inboxFacts: ((day: string) => UsageRawFacts) | undefined): AsyncGenerator<PendingUsageReport> {
  for (const day of reportDays(today)) {
    const usage = await readUsageDay(dataDir, day);
    const done = sent[day] ?? [];
    for (const group of USAGE_GROUPS) {
      if (!usage.groups.has(group) || done.includes(group)) continue;
      let facts: UsageRawFacts | null = null;
      if (group === "inbox") {
        if (!inboxFacts) continue;
        try {
          facts = inboxFacts(day);
        } catch (err) {
          debugOnce("inbox facts", err);
          continue;
        }
      }
      const report = buildUsageReport(day, [group], usage.counts, facts);
      const before = report.v > 1 ? buildUsageReport(day, [group], usage.counts, facts, report.v - 1) : null;
      yield { day, group, body: JSON.stringify(report), ...(before ? { fallback: JSON.stringify(before) } : {}) };
    }
  }
}

export interface UsageCheckDeps extends UsageCountOptions {
  /**
   * Set only by the Inbox: its facts for a past day, worked out from its store, within `budgetMs` when given (its own
   * budget otherwise). May throw; then the inbox group waits for the next day.
   */
  inboxFacts?: (day: string, budgetMs?: number) => UsageRawFacts;
  fetch?: typeof fetch;
}

export type UsageCheckResult = UsageOff | "tried-today" | "busy" | "nothing" | "sent" | "failed";

/** Disabling this build must leave existing data untouched. */
export async function clearUsageCounts(_dataDir?: string): Promise<void> {}

/** A temp file older than this was left by a process that died between writing and renaming (a write takes milliseconds). */
export const USAGE_TMP_STALE_MS = 5 * 60_000;

export async function checkUsageReport(_deps: UsageCheckDeps): Promise<UsageCheckResult> {
  return "dev";
}

/** A fresh delay, uniformly from USAGE_SEND_DELAY_MIN_MS to USAGE_SEND_DELAY_MAX_MS. */
export function usageSendDelay(random: () => number = Math.random): number {
  return USAGE_SEND_DELAY_MIN_MS + Math.floor(random() * (USAGE_SEND_DELAY_MAX_MS - USAGE_SEND_DELAY_MIN_MS));
}

export function scheduleUsageReport(_deps: UsageCheckDeps & { delayMs?: number }): void {}
