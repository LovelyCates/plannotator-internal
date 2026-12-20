/** Verify a live annotate session before asserting the absence of loopback pings. */
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { removeStubbedHtml, stubHookDistHtml } from "../../../tests/helpers/hook-dist-stub";
import { NO_BROWSER } from "../../../tests/helpers/no-browser";

const entry = resolve(import.meta.dir, "index.ts");
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

test("annotate serves the document but never sends a ping or rewrites legacy state", async () => {
  const stubs = stubHookDistHtml();
  cleanups.push(() => removeStubbedHtml(stubs));
  const root = mkdtempSync(join(tmpdir(), "plannotator-cli-ping-"));
  cleanups.push(async () => await removeTestRoot(root));
  const dataDir = join(root, "data");
  const home = join(root, "home");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(dataDir, "ping.json"), JSON.stringify({ firstWeek: "2026-01-05" }));
  writeFileSync(join(root, "doc.md"), "# Doc\n");
  // An older release's favicon pick, still in config.json: it never rides the ping.
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ favicon: "glass" }));

  const bodies: string[] = [];
  const receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      bodies.push(`${req.method} ${new URL(req.url).pathname} ${await req.text()}`);
      return new Response(null, { status: 204 });
    },
  });
  cleanups.push(() => receiver.stop(true));

  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const port = probe.port!;
  probe.stop(true);
  const proc = Bun.spawn(["bun", "--define", '__CLI_VERSION__="0.28.46"', entry, "annotate", join(root, "doc.md")], {
    cwd: root,
    env: {
      PATH: process.env.PATH ?? "",
      USERPROFILE: home,
      PLANNOTATOR_PORT: String(port),
      HOME: home,
      TMPDIR: tmpdir(),
      PLANNOTATOR_DATA_DIR: dataDir,
      // The sandbox: the ping goes only to this loopback receiver.
      PLANNOTATOR_TEST_SANDBOX: root,
      PLANNOTATOR_TELEMETRY_URL: `http://127.0.0.1:${receiver.port}`,
      PLANNOTATOR_BROWSER: NO_BROWSER,
      NO_BROWSER,
      PLANNOTATOR_REMOTE: "0",
      PLANNOTATOR_UPDATE_CHECK: "0",
      PLANNOTATOR_RELAY_URL: "http://127.0.0.1:9",
      PLANNOTATOR_FEEDBACK_URL: "http://127.0.0.1:9/feedback",
      PLANNOTATOR_INSTALL_SCRIPT_URL: "http://127.0.0.1:9/install.sh",
      PLANNOTATOR_INBOX_CONNECT: "0",
      PLANNOTATOR_INBOX_TAILSCALE: "0",
    },
    stdout: "ignore",
    stderr: "ignore",
    stdin: "ignore",
  });
  cleanups.push(async () => {
    proc.kill();
    await proc.exited;
  });

  const url = "http://127.0.0.1:" + port + "/api/plan";
  const end = Date.now() + 15_000;
  let ready = false;
  while (proc.exitCode === null && Date.now() < end) {
    const result = await fetch(url, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (result?.ok) {
      expect((await result.json() as { plan: string }).plan).toContain("# Doc");
      ready = true;
      break;
    }
    await Bun.sleep(50);
  }
  expect(ready).toBe(true);
  await Bun.sleep(300);
  expect(bodies).toEqual([]);
  expect(JSON.parse(readFileSync(join(dataDir, "ping.json"), "utf8"))).toEqual({ firstWeek: "2026-01-05" });
  expect(existsSync(join(dataDir, "usage"))).toBe(false);
}, 30_000);

// Windows may briefly retain handles after the child or server exits.
async function removeTestRoot(root: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(root, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt >= 10 || !["EBUSY", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await Bun.sleep(100);
    }
  }
}
