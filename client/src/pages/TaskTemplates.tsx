/**
 * Resources → Templates → Task templates. Every task template: the standard
 * ones you add to a job, and the repeating (operational) ones. Operations →
 * Operational tasks is the same list filtered to the repeating ones.
 */
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { usePermission } from "@/hooks/use-permission";
import { TaskLibrary, type TaskLibraryHandle } from "@/components/systems/TaskLibrary";
import type { TaskTemplate } from "@shared/schema";

export default function TaskTemplates() {
  const libraryRef = useRef<TaskLibraryHandle>(null);
  const [search, setSearch] = useState("");
  const canAdd = usePermission("operations.tasks", "add");
  const { data: templates = [] } = useQuery<TaskTemplate[]>({ queryKey: ["/api/systems/task-templates"] });

  return (
    <div className="h-full flex flex-col" data-testid="page-task-templates">
      <div className="h-9 bg-background flex items-center justify-between px-2 gap-4 flex-shrink-0">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold" data-testid="text-page-title">Task templates</h2>
          <Badge variant="secondary" className="text-xs" data-testid="text-template-count">
            {templates.length} {templates.length === 1 ? "template" : "templates"}
          </Badge>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search..."
              className="h-6 w-48 pl-7 text-xs"
              data-testid="input-search-task-templates"
            />
          </div>
          {canAdd && (
            <button
              type="button"
              className="h-6 w-auto px-2 text-xs border rounded-md bg-primary text-white border-primary/20 hover:bg-primary/90 active-elevate-2 flex items-center gap-0.5"
              onClick={() => libraryRef.current?.openNewTemplateDialog()}
              data-testid="button-new-template"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 min-h-0 border border-border rounded-lg bg-card overflow-hidden">
        <TaskLibrary ref={libraryRef} searchQuery={search} />
      </div>
    </div>
  );
}
