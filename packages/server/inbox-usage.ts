/** Locked compatibility routes for older Inbox windows. Never read facts or persist settings. */
import { checkServerSession, INBOX_SERVER_SESSION_MISMATCH_ERROR, serverSessionMismatchBody } from "@plannotator/core/server-session";
import type { PlannotatorConfig } from "@plannotator/shared/config";
import { MANAGED_SETTING_WORDS } from "@plannotator/core/managed-settings";
import { readCappedText } from "./capped-body";
import type { UsageFactsDeps } from "./inbox-usage-facts";

export const INBOX_USAGE_PATH = "/api/inbox/usage";
export const INBOX_USAGE_COUNT_PATH = "/api/inbox/usage/count";
/** The largest body either route reads: a batch or a switch is a few hundred bytes; past this nothing is read or counted. */
export const INBOX_USAGE_MAX_BODY_BYTES = 4096;

/** The facts the window may count (what only the window sees). */
export const USAGE_WINDOW_FACTS: ReadonlySet<string> = new Set([
  "inbox.grid.opened",
  "inbox.artifacts.opened",
  "inbox.drafts.discarded",
  "inbox.filters.project",
  "inbox.filters.agent",
  "inbox.filters.tag",
  "inbox.filters.updated",
  "inbox.filters.not_seen",
  "inbox.filters.routines",
  "inbox.filters.pulls",
  "inbox.filters.board_view",
  "inbox.list.view_smart",
  "inbox.list.view_simple",
  "inbox.list.view_agents",
  "inbox.list.view_switched",
  "inbox.list.sort_recent",
  "inbox.list.sort_sent",
  "inbox.person.used",
  "inbox.earlier.opens",
  "inbox.earlier.row_opened",
  "inbox.earlier.show_pressed",
  "inbox.earlier.opens_looked_back",
]);

export interface InboxUsage {
  tick(): void;
  count(path: string, n?: number): void;
  handle(req: Request, url: URL): Promise<Response | null>;
}

export function createInboxUsage(deps: {
  dataDir: string;
  version: string | undefined;
  /** This server's nonce: a window write carrying another one is refused (409), as every settings write. */
  serverSession: string;
  facts: Omit<UsageFactsDeps, "config"> & { config: () => PlannotatorConfig };
  loadConfig: () => PlannotatorConfig;
  saveConfig: (change: Partial<PlannotatorConfig>) => void;
  env?: NodeJS.ProcessEnv;
  /** Tests: the release mark. */
  release?: boolean;
}): InboxUsage {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  // Older windows understand the managed state as read-only.
  const state = { on: false, off: "managed" };
  const readBody = async (req: Request): Promise<unknown> => {
    const text = await readCappedText(req, INBOX_USAGE_MAX_BODY_BYTES);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const mismatch = (body: unknown) => (checkServerSession(body, deps.serverSession) === "mismatch" ? json(serverSessionMismatchBody(INBOX_SERVER_SESSION_MISMATCH_ERROR), 409) : null);
  return {
    tick() {},
    count() {},
    async handle(req, url) {
      if (url.pathname !== INBOX_USAGE_PATH && url.pathname !== INBOX_USAGE_COUNT_PATH) return null;
      try {
        if (url.pathname === INBOX_USAGE_COUNT_PATH) {
          if (req.method !== "POST") return json({ error: "Use POST." }, 405);
          const refused = mismatch(await readBody(req));
          return refused ?? new Response(null, { status: 204 });
        }
        if (req.method === "GET") return json(state);
        if (req.method !== "POST") return json({ error: "Use GET or POST." }, 405);
        const body = (await readBody(req)) as { on?: unknown } | null;
        const refused = mismatch(body);
        if (refused) return refused;
        // The window's writes also carry `serverSession`.
        if (!body || typeof body.on !== "boolean" || Object.keys(body).some((k) => k !== "on" && k !== "serverSession")) return json({ error: "Send { on: boolean }." }, 400);
        return json({ error: MANAGED_SETTING_WORDS.refused, code: "managed", ...state }, 403);
      } catch {
        return url.pathname === INBOX_USAGE_COUNT_PATH ? new Response(null, { status: 204 }) : json(state);
      }
    },
  };
}
