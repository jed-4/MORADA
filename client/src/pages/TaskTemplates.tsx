/**
 * Resources → Templates → Task templates. Every task template: the standard
 * ones you add to a job, and the repeating (operational) ones. Operations →
 * Operational tasks is the same list filtered to the repeating ones.
 *
 * The breadcrumb sits in the PageFrame strip; the toolbar and the grouped
 * table come from TaskLibrary.
 */
import { MoradaPageHeader } from "@/components/morada-data-table";
import { TaskLibrary } from "@/components/systems/TaskLibrary";

export default function TaskTemplates() {
  return (
    <div className="mdt-scope flex flex-col h-full bg-card" data-testid="page-task-templates">
      <MoradaPageHeader crumbs={[{ label: "Templates", href: "/templates" }]} title="Task templates" />
      <div className="flex-1 min-h-0">
        <TaskLibrary />
      </div>
    </div>
  );
}
