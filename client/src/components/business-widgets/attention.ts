/** GET /api/business/attention — task + bill roll-up for the Business dashboard. */
export interface AttentionTask {
  id: string;
  title: string;
  dueDate: string;
  priority: string | null;
  projectId: string | null;
  projectName: string | null;
}

export interface AttentionResponse {
  /** Task counts per job, for the jobs the user can see tasks on. */
  projects: { projectId: string; total: number; done: number; overdue: number }[];
  /** Oldest-due first, capped at 10; overdueCount is the full number. */
  overdue: AttentionTask[];
  overdueCount: number;
  /** High/urgent tasks due in the next 7 days, capped at 10. */
  dueSoon: AttentionTask[];
  dueSoonCount: number;
  /** Bills in Needs review / Awaiting approval; null without the Bills permission. */
  billsAwaiting: number | null;
}
