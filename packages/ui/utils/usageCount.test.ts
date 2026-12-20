/** Hosts may still request counts. The distribution never creates a batch. */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

const hasDom = typeof document !== 'undefined';
const usage = hasDom ? await import('./usageCount') : null;
const configure = hasDom ? await import('../configure') : null;

type Call = { url: string; init: RequestInit | undefined };
let calls: Call[] = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  usage?.setUsageCount(false);
});

const settle = () => new Promise((resolve) => queueMicrotask(() => resolve(null))).then(() => new Promise((r) => setTimeout(r, 0)));

describe.skipIf(!hasDom)('toolbar usage counts', () => {
  test('by default nothing is sent, no timer is armed and no listener is added', async () => {
    const timers = spyOn(globalThis, 'setTimeout');
    const winListen = spyOn(window, 'addEventListener');
    const docListen = spyOn(document, 'addEventListener');
    try {
      usage!.countToolbarAction('comment');
      usage!.countToolbarAction('delete', 3);
      usage!.flushToolbarCounts();
      window.dispatchEvent(new Event('pagehide'));
      expect(timers).not.toHaveBeenCalled();
      expect(winListen).not.toHaveBeenCalled();
      expect(docListen).not.toHaveBeenCalled();
    } finally {
      timers.mockRestore();
      winListen.mockRestore();
      docListen.mockRestore();
    }
    await settle();
    expect(calls).toEqual([]);
  });

  test('T01 explicit enablement cannot arm listeners, queue timers or send before exit', async () => {
    const timers = spyOn(globalThis, 'setTimeout');
    const winListen = spyOn(window, 'addEventListener');
    const docListen = spyOn(document, 'addEventListener');
    try {
      configure!.configurePlannotatorUI({ usageCount: true });
      usage!.countToolbarAction('comment', 2);
      usage!.countToolbarAction('copy');
      usage!.flushToolbarCounts();
      usage!.flushToolbarCounts();
      usage!.countToolbarAction('thumbs_up');
      window.dispatchEvent(new Event('pagehide'));
      document.dispatchEvent(new Event('visibilitychange'));
      expect(timers).not.toHaveBeenCalled();
      expect(winListen).not.toHaveBeenCalled();
      expect(docListen).not.toHaveBeenCalled();
    } finally {
      timers.mockRestore();
      winListen.mockRestore();
      docListen.mockRestore();
    }
    await settle();
    expect(calls).toEqual([]);
  });

  test('turned off again, what was waiting is dropped and nothing more is sent', async () => {
    usage!.setUsageCount(true);
    usage!.countToolbarAction('comment');
    configure!.configurePlannotatorUI({ usageCount: false });
    usage!.setUsageCount(true);
    usage!.flushToolbarCounts();
    await settle();
    expect(calls).toEqual([]);
  });

  test('a 404, a rejected request or a fetch that throws is never an error', async () => {
    const errors = spyOn(console, 'error');
    try {
      usage!.setUsageCount(true);
      for (const fake of [
        async () => new Response('Not found', { status: 404 }),
        async () => {
          throw new TypeError('Failed to fetch');
        },
        () => {
          throw new TypeError('fetch is broken');
        },
      ]) {
        globalThis.fetch = fake as unknown as typeof fetch;
        usage!.countToolbarAction('ask_ai');
        expect(() => usage!.flushToolbarCounts()).not.toThrow();
        await settle();
      }
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});
