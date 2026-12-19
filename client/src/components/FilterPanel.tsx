/** What a task list can be narrowed by. The controls are in tasks/taskToolbar.tsx. */
export type DueDatePreset = 'all' | 'overdue' | 'today' | 'tomorrow' | 'next-3-days' | 'this-week' | 'last-week-to-today' | 'next-week' | 'next-2-weeks' | 'this-month' | 'no-date';

export interface FilterState {
  status?: string[];
  priority?: string[];
  assignee?: string[];
  project?: string[];
  tags?: string[];
  labels?: string[];
  dueDateFrom?: Date;
  dueDateTo?: Date;
  dueDatePreset?: DueDatePreset;
  dueDateToRelative?: 'today';
  search?: string;
  /** Only tasks the person looking is on. */
  mine?: boolean;
  /** Workspace tasks start with open, one-off work. These bring the rest back. */
  includeDone?: boolean;
  includeRecurring?: boolean;
}
