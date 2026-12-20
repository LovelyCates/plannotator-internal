/** Legacy toolbar API. Even hosts that request counting get no queue or listeners. */
export type ToolbarAction =
  | 'comment'
  | 'delete'
  | 'quick_label'
  | 'thumbs_up'
  | 'ask_ai'
  | 'copy'
  | 'global_comment'
  | 'image'
  | 'suggestion'
  | 'conventional_label'
  | 'file_comment';

/** The route on the page's own server (USAGE_TOOL_COUNT_PATH in packages/shared/usage-report.ts). */
export const USAGE_COUNT_PATH = '/api/usage-count';

export function setUsageCount(_on: boolean): void {}

export function countToolbarAction(_action: ToolbarAction, _n?: number): void {}

export function flushToolbarCounts(): void {}
