/** Read-only compatibility API. No usage data leaves the window. */
export type UsageWindowFact =
  | 'inbox.grid.opened'
  | 'inbox.artifacts.opened'
  | 'inbox.drafts.discarded'
  | 'inbox.filters.project'
  | 'inbox.filters.agent'
  | 'inbox.filters.tag'
  | 'inbox.filters.updated'
  | 'inbox.filters.not_seen'
  | 'inbox.filters.routines'
  | 'inbox.filters.pulls'
  | 'inbox.filters.board_view'
  | 'inbox.list.view_smart'
  | 'inbox.list.view_simple'
  | 'inbox.list.view_agents'
  | 'inbox.list.view_switched'
  | 'inbox.list.sort_recent'
  | 'inbox.list.sort_sent'
  | 'inbox.person.used'
  | 'inbox.earlier.opens'
  | 'inbox.earlier.row_opened'
  | 'inbox.earlier.show_pressed'
  | 'inbox.earlier.opens_looked_back';

export interface UsageState {
  on: boolean;
  off: string | null;
}

export const readUsage = async (): Promise<UsageState> => ({ on: false, off: 'managed' });

export const saveUsage = async (_on: boolean): Promise<UsageState> => {
  throw new Error('Usage reporting is disabled in this distribution.');
};

export function resetUsageCountsForTests(): void {}

export function usageCountsWaitingForTests(): Record<string, number> {
  return {};
}

export function countUsage(_fact: UsageWindowFact): void {}
