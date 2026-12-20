/** The distribution's policy is static and cannot depend on a stale server preference. */
import { afterEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const hasDom = typeof document !== 'undefined';
// Updates.tsx draws What's new with ui's Viewer, which reads `window` at module-eval time.
const { AboutBlock } = (hasDom ? await import('./components/Updates') : {}) as typeof import('./components/Updates');
let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(updates: boolean) {
  host = document.createElement('div');
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host!);
    root.render(
      <AboutBlock
        version="0.28.46"
        updates={updates}
        details={null}
        switches={{ update_check: { on: true, env: null }, auto_update: { on: false, env: null } }}
        checking={false}
        error={null}
        onCheckNow={() => {}}
        onToggle={() => {}}
        where={{ data: '/tmp/x', mcpUrl: 'http://127.0.0.1:1/mcp', mcpCommand: 'x' }}
      />,
    );
  });
  return host;
}

/** The Inbox's answers to GET and POST /api/inbox/usage; every request is recorded. */
function stubUsage(state: { on: boolean; off: string | null }) {
  const calls: { method: string; url: string; body: string | null }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ method: init.method ?? 'GET', url: String(url), body: (init.body as string) ?? null });
    if (String(url).endsWith('/api/inbox/usage') && init.method === 'POST') {
      state.on = JSON.parse(String(init.body)).on;
      state.off = state.on ? null : 'setting';
    }
    return new Response(JSON.stringify({ on: state.on, off: state.off }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function locked(el: HTMLElement) {
  const privacy = el.querySelector('[data-settings-privacy]')!;
  expect(privacy.querySelector('[data-settings-usage]')?.textContent).toContain('Daily ping and usage reporting are disabled in this distribution.');
  expect(privacy.querySelectorAll('button, [role="switch"], a')).toHaveLength(0);
}

for (const [page, updates] of [
  ["the computer's own page", true],
  ["a page that offers no updates", false],
] as const) {
  test.skipIf(!hasDom)(`A01 ${page}: one read-only privacy row below the version`, async () => {
    const stub = stubUsage({ on: true, off: null });
    try {
      const el = render(updates);
      await settle();
      const groups = [...el.querySelectorAll('section.ib-sgroup')];
      const privacy = el.querySelector<HTMLElement>('[data-settings-privacy]')!;
      expect(privacy).not.toBeNull();
      // After the version (and updates), before "Where things are".
      expect(groups.indexOf(privacy)).toBe(1);
      expect(privacy.querySelector('h2')?.textContent).toBe('Privacy');
      expect(privacy.querySelectorAll('.ib-prow').length).toBe(1);
      expect(privacy.querySelectorAll('p, pre').length).toBe(0);
      locked(el);
      expect(stub.calls).toEqual([]);
    } finally {
      stub.restore();
    }
  });
}

test.skipIf(!hasDom)('A02 the client cannot save or re-enable usage', async () => {
  const stub = stubUsage({ on: true, off: null });
  try {
    const el = render(true);
    await settle();
    locked(el);
    const { readUsage, saveUsage } = await import('./usageApi');
    for (const on of [true, false]) {
      await expect(saveUsage(on)).rejects.toThrow('disabled');
      expect(await readUsage()).toEqual({ on: false, off: 'managed' });
    }
    expect(stub.calls).toEqual([]);
  } finally {
    stub.restore();
  }
});

test.skipIf(!hasDom)('A03 a legacy environment reason cannot override the distribution message', async () => {
  const stub = stubUsage({ on: true, off: 'DO_NOT_TRACK' });
  try {
    const el = render(true);
    await settle();
    locked(el);
    expect(stub.calls).toEqual([]);
  } finally {
    stub.restore();
  }
});

test.skipIf(!hasDom)('A04 offline settings stay locked without attempting a read', async () => {
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls++;
    throw new TypeError('offline');
  }) as unknown as typeof fetch;
  try {
    const el = render(true);
    await settle();
    locked(el);
    expect(calls).toBe(0);
  } finally {
    globalThis.fetch = real;
  }
});
