/** Exercise the generated Pi servers with the same locked policy as the CLI. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDailyPing, type DailyPingTool } from "../../packages/shared/daily-ping.ts";
import { TELEMETRY_CI_VARS } from "./generated/config.ts";
import { startAnnotateServer, startPlanReviewServer, startReviewServer } from "./server.ts";
import { PI_RELEASE_MARK, piPingVersion, piPingVersionAt, setPiPingVersionForTests } from "./server/daily-ping.ts";

const MINIMAL_HTML = "<html><body>Plannotator</body></html>";
const PATCH = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n";
const KEYS = ["PLANNOTATOR_DATA_DIR", "PLANNOTATOR_PORT", "PLANNOTATOR_REMOTE", "PLANNOTATOR_TELEMETRY_URL", "PLANNOTATOR_UPDATE_CHECK", "DO_NOT_TRACK", "NO_ANON_PING", ...TELEMETRY_CI_VARS] as const;
const saved: Record<string, string | undefined> = {};
let dataDir: string;
let receiver: ReturnType<typeof Bun.serve>;
let bodies: string[];

/** A computer that first used Plannotator long ago (age_week 4). */
const used = () => writeFileSync(join(dataDir, "ping.json"), JSON.stringify({ firstWeek: "2026-01-05" }));
const sent = (): string[] => {
	try {
		return JSON.parse(readFileSync(join(dataDir, "ping.json"), "utf8")).sent ?? [];
	} catch {
		return [];
	}
};


beforeEach(() => {
	for (const key of KEYS) saved[key] = process.env[key];
	for (const key of ["DO_NOT_TRACK", "NO_ANON_PING", ...TELEMETRY_CI_VARS]) delete process.env[key];
	dataDir = mkdtempSync(join(tmpdir(), "plannotator-pi-daily-ping-"));
	process.env.PLANNOTATOR_DATA_DIR = dataDir;
	process.env.PLANNOTATOR_REMOTE = "0";
	process.env.PLANNOTATOR_UPDATE_CHECK = "0";
	delete process.env.PLANNOTATOR_PORT;
	bodies = [];
	receiver = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			bodies.push(`${req.method} ${new URL(req.url).pathname} ${await req.text()}`);
			return new Response(null, { status: 204 });
		},
	});
	process.env.PLANNOTATOR_TELEMETRY_URL = `http://127.0.0.1:${receiver.port}`;
});

afterEach(() => {
	setPiPingVersionForTests(null);
	receiver.stop(true);
	for (const key of KEYS) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	rmSync(dataDir, { recursive: true, force: true });
});

describe("the daily ping on the Pi servers", () => {
	const servers: [DailyPingTool, () => Promise<{ stop: () => void }>][] = [
		["plan", () => startPlanReviewServer({ plan: "# Plan", origin: "pi", htmlContent: MINIMAL_HTML })],
		["review", () => startReviewServer({ rawPatch: PATCH, gitRef: "HEAD", htmlContent: MINIMAL_HTML })],
		["annotate", () => startAnnotateServer({ markdown: "# T", filePath: join(dataDir, "t.md"), htmlContent: MINIMAL_HTML })],
		["last", () => startAnnotateServer({ markdown: "# T", filePath: "last-message", mode: "annotate-last", htmlContent: MINIMAL_HTML })],
	];
	for (const [tool, start] of servers) {
		test(`${tool}: Pi and the CLI leave legacy state unchanged`, async () => {
			setPiPingVersionForTests({ version: "0.28.46" });
			used();
			const server = await start();
			try {
				await Bun.sleep(300);
				expect(await checkDailyPing({ version: "0.28.46", tool, release: true, dataDir })).toBe("dev");
				expect(bodies).toEqual([]);
				expect(JSON.parse(readFileSync(join(dataDir, "ping.json"), "utf8"))).toEqual({ firstWeek: "2026-01-05" });
				expect(existsSync(join(dataDir, "usage"))).toBe(false);
			} finally {
				server.stop();
			}
		});
	}

	test("the archive browser is not plan review: no request, as in the CLI", async () => {
		setPiPingVersionForTests({ version: "0.28.46" });
		used();
		const server = await startPlanReviewServer({ plan: "", origin: "pi", mode: "archive", htmlContent: MINIMAL_HTML });
		try {
			await Bun.sleep(300);
			expect(bodies).toEqual([]);
			expect(sent()).toEqual([]);
		} finally {
			server.stop();
		}
	});

	test("an installed Pi package without release CI's mark (a local pack, a copied folder) is a dev build", () => {
		const pkg = join(dataDir, "node_modules", "@plannotator", "pi-extension");
		mkdirSync(pkg, { recursive: true });
		writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "@plannotator/pi-extension", version: "0.28.46" }));
		expect(piPingVersionAt(pkg)).toBeUndefined();
		writeFileSync(join(pkg, PI_RELEASE_MARK), JSON.stringify({ version: "0.28.45" }));
		expect(piPingVersionAt(pkg)).toBeUndefined();
		writeFileSync(join(pkg, PI_RELEASE_MARK), JSON.stringify({ version: "0.28.46" }));
		expect(piPingVersionAt(pkg)).toBe("0.28.46");
	});

	test("a Pi run from this checkout is a dev build: no request", async () => {
		expect(piPingVersion()).toBeUndefined();
		used();
		const server = await startPlanReviewServer({ plan: "# Plan", origin: "pi", htmlContent: MINIMAL_HTML });
		try {
			await Bun.sleep(300);
			expect(bodies).toEqual([]);
		} finally {
			server.stop();
		}
	});

	test("NO_ANON_PING=1: no request from Pi either", async () => {
		setPiPingVersionForTests({ version: "0.28.46" });
		process.env.NO_ANON_PING = "1";
		used();
		const server = await startPlanReviewServer({ plan: "# Plan", origin: "pi", htmlContent: MINIMAL_HTML });
		try {
			await Bun.sleep(300);
			expect(bodies).toEqual([]);
			expect(sent()).toEqual([]);
		} finally {
			server.stop();
		}
	});

	test("Pi stays silent with DO_NOT_TRACK alone", async () => {
		setPiPingVersionForTests({ version: "0.28.46" });
		process.env.DO_NOT_TRACK = "1";
		used();
		const server = await startPlanReviewServer({ plan: "# Plan", origin: "pi", htmlContent: MINIMAL_HTML });
		try {
			await Bun.sleep(300);
			expect(bodies).toEqual([]);
			expect(sent()).toEqual([]);
		} finally {
			server.stop();
		}
	});
});
