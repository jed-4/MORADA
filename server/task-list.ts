/**
 * Task lists, as the Tasks pages read them.
 *
 * Two things live here:
 *  - `withAssignees`: names resolved from the assignee ids, so a task saved with
 *    only the older single assignee still says who it belongs to;
 *  - `taskPage`: a filtered page of tasks plus counts. The workspace list used
 *    to send every task in the company (8,000 rows, 12.6MB), nearly all of them
 *    copies of repeating to-dos.
 */
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import * as schema from "@shared/schema";
import { zonedNow } from "@shared/reminderSchedule";
import { personName, resolveTaskAssignees, type AssignableTask } from "@shared/taskAssignees";
import { doneTaskStatuses, openTaskStatus, taskStatusSpellings, type TaskStatusOption } from "@shared/taskStatus";
import { db } from "./db";
import type { TaskPageQuery } from "./task-list-query";

const n = schema.notes;

// ── assignees ───────────────────────────────────────────────────────────────
export async function companyPeopleNames(companyId: string): Promise<Map<string, string>> {
  const people = await db
    .select({ id: schema.users.id, firstName: schema.users.firstName, lastName: schema.users.lastName })
    .from(schema.users)
    .where(eq(schema.users.companyId, companyId));
  return new Map(people.map((p) => [String(p.id), personName(p)]));
}

export function withAssignees<T extends AssignableTask>(tasks: T[], names: Map<string, string>): T[] {
  return tasks.map((task) => {
    const who = resolveTaskAssignees(task, (id) => names.get(id));
    return { ...task, assigneeIds: who.ids, assigneeNames: who.names, assigneeName: who.names[0] ?? null };
  });
}

// ── the paged list ──────────────────────────────────────────────────────────
/**
 * A copy of a repeating to-do: one the daily job made from a template, or one
 * from the older per-task Repeat setting. A task made once from a template
 * ("Use template", a workflow) is ordinary work and doesn't count.
 */
const isRecurringSql = sql<boolean>`(
  ${n.occurrenceDate} is not null
  or coalesce(${n.isRecurring}, false)
  or coalesce(${n.referenceType}, '') = 'recurring_from'
  or (${n.templateId} is not null and ${n.author} = 'System' and ${n.referenceType} is distinct from 'workflow_run')
)`;

/** The project a task belongs to: `taskProjectId` (shared/taskAccess.ts) in SQL. */
const projectIdSql = sql<string | null>`coalesce(${n.projectId}, case when ${n.taskContextType} = 'project' then ${n.taskContextId} end)`;

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * A task's status as one of the company's own: `companyTaskStatus` in SQL, so
 * what the list filters, sorts and counts by is what it shows.
 */
export function companyStatusSql(options: TaskStatusOption[]): SQL<string> {
  const own = options.filter((o) => o.isActive !== false);
  if (own.length === 0) return sql`${n.status}`;
  const word = sql`regexp_replace(lower(${n.status}), '[^a-z0-9]', '', 'g')`;
  const list = (values: string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
  return sql`case
    when ${n.status} in (${list(own.map((o) => o.key))}) then ${n.status}
    ${sql.join(own.filter((o) => o.id).map((o) => sql`when ${n.status} = ${o.id} then ${o.key}::text`), sql` `)}
    ${sql.join(taskStatusSpellings(own).map(({ word: w, key }) => sql`when ${word} = ${w} then ${key}::text`), sql` `)}
    else ${openTaskStatus(own)}::text end`;
}

export interface TaskPageScope {
  companyId: string;
  timeZone: string;
  statusOptions: TaskStatusOption[];
  priorityOptions: { key: string }[];
  /** Sees everything, so the per-task check can be skipped. */
  seesAll: boolean;
  canSee: (task: any) => boolean;
  names: Map<string, string>;
  now?: Date;
}

/** What the per-task visibility rule reads (shared/taskAccess.ts). */
const visibilityColumns = {
  projectId: n.projectId,
  taskContextType: n.taskContextType,
  taskContextId: n.taskContextId,
  isPrivate: n.isPrivate,
  assigneeId: n.assigneeId,
  assigneeIds: n.assigneeIds,
  ownerId: n.ownerId,
};

export async function taskPage(q: TaskPageQuery, scope: TaskPageScope) {
  const done = doneTaskStatuses(scope.statusOptions);
  const todayKey = zonedNow(scope.now ?? new Date(), scope.timeZone).dateKey;
  const dueDay = sql`((${n.dueDate} at time zone 'UTC') at time zone ${scope.timeZone}::text)::date`;
  const status = companyStatusSql(scope.statusOptions);
  const isOpen = or(isNull(status), notInArray(status, done))!;
  const isOverdue = and(isOpen, isNotNull(n.dueDate), sql`${dueDay} < ${todayKey}::date`)!;

  // Which tasks this list is about at all, before its own filters.
  const base: SQL[] = [eq(n.type, "task"), eq(n.companyId, scope.companyId)];
  if (q.businessTasks) {
    base.push(or(eq(n.taskContextType, "business"), and(isNull(n.taskContextType), isNull(n.projectId)))!);
  }
  if (q.projectTasks) {
    base.push(sql`${projectIdSql} in (
      select ${schema.projects.id} from ${schema.projects}
      where ${schema.projects.companyId} = ${scope.companyId} and not ${schema.projects.isArchived}
    )`);
  }
  if (q.projectIds.length) {
    base.push(or(
      and(eq(n.taskContextType, "project"), inArray(n.taskContextId, q.projectIds)),
      inArray(n.projectId, q.projectIds),
    )!);
  }

  // Filters the counts follow too: "Overdue 3" must match what it opens.
  const narrowing: SQL[] = [];
  if (q.assigneeIds.length) {
    narrowing.push(or(
      inArray(n.assigneeId, q.assigneeIds),
      sql`${n.assigneeIds} && array[${sql.join(q.assigneeIds.map((id) => sql`${id}`), sql`, `)}]::text[]`,
    )!);
  }
  if (q.priorities.length) narrowing.push(inArray(n.priority, q.priorities));
  const holdsAny = (column: any, values: string[]) =>
    or(...values.map((v) => sql`${column}::jsonb @> ${JSON.stringify([v])}::jsonb`))!;
  if (q.labels.length) narrowing.push(holdsAny(n.labels, q.labels));
  if (q.tags.length) narrowing.push(holdsAny(n.tags, q.tags));
  if (q.dueFrom) narrowing.push(sql`${dueDay} >= ${q.dueFrom}::date`);
  if (q.dueTo) narrowing.push(sql`${dueDay} <= ${q.dueTo}::date`);
  if (q.due === "dated") narrowing.push(isNotNull(n.dueDate));
  if (q.due === "none") narrowing.push(isNull(n.dueDate));
  if (q.search) {
    const like = `%${likeEscape(q.search)}%`;
    narrowing.push(sql`(${n.title} ilike ${like} or ${n.content} ilike ${like} or ${n.assigneeName} ilike ${like})`);
  }

  const picked: SQL[] = [];
  if (q.status === "open") picked.push(isOpen);
  else if (q.status !== "all" && q.status.length) {
    picked.push(inArray(status, q.status));
  }
  if (q.overdue) picked.push(isOverdue);

  const shared = and(...base, ...narrowing)!;
  const kept = q.hideRecurring ? sql`not ${isRecurringSql}` : sql`true`;
  const matchesPicked = picked.length ? and(...picked)! : sql`true`;
  const where = and(shared, matchesPicked, kept)!;

  // ── counts ── grouped by exactly what the visibility rule reads, so the one
  // rule in shared/taskAccess.ts decides, without fetching thousands of rows.
  const tallies = {
    total: sql<number>`count(*) filter (where ${matchesPicked} and ${kept})`.mapWith(Number),
    open: sql<number>`count(*) filter (where ${isOpen} and ${kept})`.mapWith(Number),
    overdue: sql<number>`count(*) filter (where ${isOverdue} and ${kept})`.mapWith(Number),
    recurring: sql<number>`count(*) filter (where ${matchesPicked} and ${isRecurringSql})`.mapWith(Number),
    all: count(),
  };
  const loadCounts = async (): Promise<any[]> =>
    scope.seesAll
      ? db.select(tallies).from(n).where(shared)
      : db.select({ ...visibilityColumns, ...tallies }).from(n).where(shared).groupBy(...Object.values(visibilityColumns));

  // ── the page ──
  // A value that isn't one of the options ranks null, so it sorts last either way.
  const rank = (column: any, keys: string[]) =>
    keys.length
      ? sql`case ${sql.join(keys.map((k, i) => sql`when ${column} = ${k} then ${sql.raw(String(i))}`), sql` `)} end`
      : sql`${column}`;
  const project = alias(schema.projects, "task_project");
  const sortBy: Record<string, SQL> = {
    due: sql`${n.dueDate}`,
    title: sql`lower(${n.title})`,
    status: rank(status, scope.statusOptions.map((o) => o.key)),
    priority: rank(n.priority, scope.priorityOptions.map((o) => o.key)),
    assignee: sql`lower(${n.assigneeName})`,
    project: sql`lower(${project.name})`,
    newest: sql`${n.createdAt}`,
  };
  const key = sortBy[q.sort] ?? sortBy.due;
  const orderBy = [
    sql`${key} ${sql.raw(q.descending ? "desc" : "asc")} nulls last`,
    ...(q.sort === "due" ? [] : [sql`${n.dueDate} asc nulls last`]),
    desc(n.createdAt),
    asc(n.id),
  ];
  const onProject = and(
    eq(project.id, projectIdSql),
    eq(project.companyId, scope.companyId),
  );
  const fullRows = () => db
    .select({ task: n, projectName: project.name, projectColor: project.color, recurringOccurrence: isRecurringSql })
    .from(n)
    .leftJoin(project, onProject);

  const loadRows = async () => {
    if (scope.seesAll) {
      return fullRows().where(where).orderBy(...orderBy).limit(q.limit).offset(q.offset);
    }
    // Not everyone may see every row, so a page is cut from the ones they may.
    const lean = await db
      .select({ id: n.id, ...visibilityColumns })
      .from(n)
      .leftJoin(project, onProject)
      .where(where)
      .orderBy(...orderBy);
    const ids = lean.filter(scope.canSee).slice(q.offset, q.offset + q.limit).map((r) => r.id as string);
    if (ids.length === 0) return [];
    const rows = await fullRows().where(and(eq(n.companyId, scope.companyId), inArray(n.id, ids)));
    const at = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => at.get((a.task as any).id)! - at.get((b.task as any).id)!);
  };

  const [groups, rows] = await Promise.all([loadCounts(), loadRows()]);
  const sums = { total: 0, open: 0, overdue: 0, recurring: 0 };
  for (const g of groups) {
    if (!scope.seesAll && !scope.canSee(g)) continue;
    sums.total += g.total;
    sums.open += g.open;
    sums.overdue += g.overdue;
    sums.recurring += g.recurring;
  }

  const items = withAssignees(
    rows.map((r) => ({
      ...(r.task as any),
      projectName: r.projectName ?? null,
      projectColor: r.projectColor ?? null,
      recurringOccurrence: !!r.recurringOccurrence,
    })),
    scope.names,
  );
  const next = q.offset + rows.length;
  return {
    items,
    total: sums.total,
    counts: { open: sums.open, overdue: sums.overdue, recurringHidden: q.hideRecurring ? sums.recurring : 0 },
    nextCursor: rows.length > 0 && next < sums.total ? String(next) : null,
  };
}
