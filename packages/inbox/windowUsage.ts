import type { ListView } from './listView';

/** Legacy hooks kept inert, including on focus and visibility changes. */
export function countPersonUsedToday(_now?: number): void {}

export function useWindowUsageCounted(_view: ListView): void {}

export function resetWindowUsageForTests(): void {}
