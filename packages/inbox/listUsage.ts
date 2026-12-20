import type { ListView } from './listView';

/** Keep the list API without tracking views or sort choices. */
export function countListViewInUse(_view: ListView, _now?: number): void {}

export function countListViewSwitched(): void {}

export function countListSort(_sort: 'recent' | 'sent'): void {}

export function resetListUsageForTests(): void {}
