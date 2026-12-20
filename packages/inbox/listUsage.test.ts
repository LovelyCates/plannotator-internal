/** Actual view and sort changes remain usable without a usage queue. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetStorageBackend, setStorageBackend } from '@plannotator/ui/utils/storage';
import { countListViewInUse, resetListUsageForTests } from './listUsage';
import { LIST_VIEW_COOKIE, readListView, resetListViewForTests, writeListView } from './listView';
import { leaveRecentView, recentViewShown, resetRecentViewForTests, showRecentView } from './listRecentView';
import { leaveSentView, sentViewShown, resetSentViewForTests, showSentView } from './listSentView';
import { resetUsageCountsForTests, usageCountsWaitingForTests } from './usageApi';
import { countPersonUsedToday, resetWindowUsageForTests } from './windowUsage';

const stored = new Map<string, string>();
const DAY = Date.parse('2026-12-08T10:00:00Z');
const NEXT_DAY = Date.parse('2026-12-09T00:05:00Z');

beforeEach(() => {
  stored.clear();
  setStorageBackend({ getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) });
  resetListViewForTests();
  resetRecentViewForTests();
  resetSentViewForTests();
  resetListUsageForTests();
  resetWindowUsageForTests();
  resetUsageCountsForTests();
});

afterEach(() => {
  resetStorageBackend();
  resetListViewForTests();
  resetRecentViewForTests();
  resetSentViewForTests();
  resetListUsageForTests();
  resetWindowUsageForTests();
  // The batch must not go out later, into another file's fake fetch.
  resetUsageCountsForTests();
});

describe('the view in use', () => {
  test('views create no counters across UTC days', () => {
    countListViewInUse('grouped', DAY);
    countListViewInUse('grouped', DAY + 60_000);
    countListViewInUse('list', DAY);
    countListViewInUse('agents', DAY);
    expect(usageCountsWaitingForTests()).toEqual({});
    countListViewInUse('grouped', NEXT_DAY);
    countListViewInUse('grouped', NEXT_DAY + 60_000);
    expect(usageCountsWaitingForTests()).toEqual({});
    expect(stored.has(LIST_VIEW_COOKIE)).toBe(false);
  });
});

describe('switching the view', () => {
  test('a real view change and a repeated choice both stay uncounted', () => {
    writeListView('grouped');
    expect(usageCountsWaitingForTests()).toEqual({});
    writeListView('agents');
    expect(readListView()).toBe('agents');
    expect(usageCountsWaitingForTests()).toEqual({});
    writeListView('agents');
    expect(readListView()).toBe('agents');
    expect(usageCountsWaitingForTests()).toEqual({});
  });

  test('a page that has not read the view yet compares with the remembered one', () => {
    stored.set(LIST_VIEW_COOKIE, 'list');
    writeListView('list');
    expect(usageCountsWaitingForTests()).toEqual({});
  });
});

describe('a person used the window (windowUsage.ts)', () => {
  test('the window stays uncounted after a UTC day change', () => {
    countPersonUsedToday(DAY);
    countPersonUsedToday(DAY + 3_600_000);
    expect(usageCountsWaitingForTests()).toEqual({});
    countPersonUsedToday(NEXT_DAY);
    expect(usageCountsWaitingForTests()).toEqual({});
  });
});

describe("the list's orders", () => {
  test('Recent activity and Last sent still toggle without counting', () => {
    showRecentView('all');
    expect(recentViewShown()).toBe(true);
    showRecentView('all');
    expect(recentViewShown()).toBe(true);
    expect(usageCountsWaitingForTests()).toEqual({});
    showSentView('all');
    expect(sentViewShown()).toBe(true);
    showSentView('all');
    expect(sentViewShown()).toBe(true);
    expect(usageCountsWaitingForTests()).toEqual({});
    leaveSentView();
    leaveRecentView();
    showRecentView('all');
    expect(recentViewShown()).toBe(true);
    expect(usageCountsWaitingForTests()).toEqual({});
  });
});
