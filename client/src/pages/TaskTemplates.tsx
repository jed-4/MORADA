/**
 * Resources → Templates → Task templates. Every task template: the standard
 * ones you add to a job, and the repeating (operational) ones. Operations →
 * Operational tasks is the same list filtered to the repeating ones.
 *
 * A quiet breadcrumb, the title with its count, a one-line subtitle, then the
 * toolbar and the grouped table (inside TaskLibrary).
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { TaskLibrary } from "@/components/systems/TaskLibrary";
import type { TaskTemplate } from "@shared/schema";

export default function TaskTemplates() {
  const { data: templates } = useQuery<TaskTemplate[]>({ queryKey: ["/api/systems/task-templates"] });
  return (
    <div className="flex flex-col h-full bg-card" data-testid="page-task-templates">
      <header className="flex-shrink-0 px-4 md:px-8 pt-5 md:pt-7 pb-3">
        <nav className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-label="Breadcrumb">
          <Link href="/templates" className="hover:text-foreground">Templates</Link>
          <span className="text-muted-foreground/50">/</span>
          <span>Task templates</span>
        </nav>
        <div className="mt-2 flex items-center gap-2.5">
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-foreground" data-testid="text-page-title">Task templates</h1>
          {templates && (
            <span className="inline-flex items-center h-5 px-1.5 rounded bg-muted text-xs tabular-nums text-muted-foreground" data-testid="text-template-count">
              {templates.length}
            </span>
          )}
        </div>
        <p className="mt-1.5 hidden md:block text-[13px] text-muted-foreground">
          Reusable checklists and recurring routines. Turn one on and Morada creates the tasks on schedule.
        </p>
      </header>
      <div className="flex-1 min-h-0">
        <TaskLibrary />
      </div>
    </div>
  );
}
