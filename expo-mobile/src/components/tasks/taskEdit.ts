import { dateStrOf } from '../../lib/dates';
import type { TaskChecklistItem } from '../../lib/taskStatus';
import type { TaskPatch } from '../../lib/taskSaver';
import { stripHtml, type TaskDetailTask } from './TaskDetail';

/** What the edit form holds. Descriptions are plain text here. */
export interface TaskEditValues {
  title: string;
  status: string;
  priority: string;
  /** YYYY-MM-DD, or '' for none. */
  dueDate: string;
  description: string;
  checklist: TaskChecklistItem[];
}

/** The form's starting values for a task. */
export function taskEditValues(task: TaskDetailTask, defaults: { status: string; priority: string }): TaskEditValues {
  return {
    title: task.title || '',
    status: task.status || defaults.status,
    priority: task.priority || defaults.priority,
    dueDate: task.dueDate ? dateStrOf(task.dueDate) : '',
    description: stripHtml(task.contentText || task.content),
    checklist: task.checklist ? [...task.checklist] : [],
  };
}

/**
 * Only what the person changed. Sending every field put back the status,
 * checklist and dates as they were when the form opened, undoing anyone's
 * change since — and turned rich text from the web into plain text.
 */
export function taskEditPatch(start: TaskEditValues, now: TaskEditValues): { patch: TaskPatch; shown: TaskPatch } {
  const patch: TaskPatch = {};
  const title = now.title.trim();
  if (title !== start.title.trim()) patch.title = title;
  if (now.status !== start.status) patch.status = now.status;
  if (now.priority !== start.priority) patch.priority = now.priority;
  if (now.dueDate !== start.dueDate) patch.dueDate = now.dueDate ? new Date(now.dueDate).toISOString() : null;
  if (now.description !== start.description) patch.content = now.description;
  const shown = { ...patch };
  if (JSON.stringify(now.checklist) !== JSON.stringify(start.checklist)) {
    patch.checklist = now.checklist;
    patch.checklistBase = start.checklist;
    shown.checklist = now.checklist;
  }
  return { patch, shown };
}
