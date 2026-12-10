/**
 * Resources → Templates → Task templates. Every task template: the standard
 * ones you add to a job, and the repeating (operational) ones. Operations →
 * Operational tasks is the same list filtered to the repeating ones.
 *
 * Same frame as Purchase Orders: a breadcrumb, then one header row of view
 * tabs and tools (inside TaskLibrary), then the shared table.
 */
import { ChevronRight } from "lucide-react";
import { Link } from "wouter";
import { TaskLibrary } from "@/components/systems/TaskLibrary";

export default function TaskTemplates() {
  return (
    <div className="flex flex-col h-full" data-testid="page-task-templates">
      <div className="flex items-center gap-1 px-4 pt-3 pb-1 flex-shrink-0">
        <Link href="/templates" className="text-xs text-muted-foreground hover:text-foreground">Templates</Link>
        <ChevronRight className="h-3 w-3 text-muted-foreground/50 flex-shrink-0" />
        <span className="text-xs font-medium text-foreground" data-testid="text-page-title">Task templates</span>
      </div>
      <div className="flex-1 min-h-0">
        <TaskLibrary />
      </div>
    </div>
  );
}
