import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import type { DataTableColumnMeta } from "@/components/data-table/DataTable";
import {
  MoradaDataTable,
  MoradaPageHeader,
  MoradaTableToolbar,
  Dash,
  HOVER_PILL,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Archive, RotateCcw, Trash2, Tag, ArrowDownAZ, Hash } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Project } from "@shared/schema";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProjectIcon } from "@/components/ProjectIcon";

export default function ArchivedProjects() {
  const { toast } = useToast();
  const [projectToRestore, setProjectToRestore] = useState<Project | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [search, setSearch] = useState("");
  const isMobile = useIsMobile();

  const { data: projects = [], isLoading } = useQuery<Project[]>({
    queryKey: ['/api/projects'],
  });

  const archivedProjects = useMemo(
    () => projects.filter((p) => p.isArchived),
    [projects],
  );

  const restoreMutation = useMutation({
    mutationFn: async (projectId: string) => {
      return apiRequest(`/api/projects/${projectId}`, 'PATCH', {
        isArchived: false
      });
    },
    onSuccess: (_, projectId) => {
      queryClient.invalidateQueries({ queryKey: ['/api/projects'] });
      const project = archivedProjects.find(p => p.id === projectId);
      setProjectToRestore(null);
      toast({
        title: "Project Restored",
        description: `${project?.name || 'Project'} has been restored to active projects.`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to restore project.",
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (projectId: string) => {
      return apiRequest(`/api/projects/${projectId}`, 'DELETE');
    },
    onSuccess: (_, projectId) => {
      queryClient.invalidateQueries({ queryKey: ['/api/projects'] });
      const project = archivedProjects.find(p => p.id === projectId);
      setProjectToDelete(null);
      setConfirmText("");
      toast({
        title: "Project Deleted",
        description: `${project?.name || 'Project'} has been permanently deleted.`,
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete project.",
        variant: "destructive",
      });
    },
  });

  const isConfirmValid = projectToDelete && confirmText === projectToDelete.name;

  const columns = useMemo<ColumnDef<Project, unknown>[]>(() => {
    const cols: (ColumnDef<Project, unknown> & { meta?: DataTableColumnMeta })[] = [
      {
        id: "project",
        header: "Project",
        accessorFn: (p) => p.name || "",
        cell: ({ row }) => (
          <div className="flex items-center gap-2 min-w-0" data-testid={`cell-project-${row.original.id}`}>
            <ProjectIcon
              icon={row.original.icon}
              color={row.original.color}
              className="w-5 h-5 flex-shrink-0"
            />
            <span className="font-medium truncate">{row.original.name}</span>
          </div>
        ),
        size: 300,
        meta: { defaultWidth: 300, headerLabel: "Project" },
      },
      {
        id: "type",
        header: "Type",
        accessorFn: (p) => p.projectType || "",
        cell: ({ row }) => (
          row.original.projectType ? (
            <Badge variant="outline" className="text-xs">
              {row.original.projectType}
            </Badge>
          ) : (
            <Dash />
          )
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Type" },
      },
      {
        id: "jobNumber",
        header: "Job Number",
        accessorFn: (p) => p.jobNumber || "",
        cell: ({ row }) => (
          <span className="text-muted-foreground tabular-nums" data-testid={`cell-job-${row.original.id}`}>
            {row.original.jobNumber || <Dash />}
          </span>
        ),
        size: 120,
        meta: { defaultWidth: 120, headerLabel: "Job Number" },
      },
      {
        id: "description",
        header: "Description",
        accessorFn: (p) => p.description || "",
        cell: ({ row }) => (
          <span className="text-muted-foreground truncate" data-testid={`cell-desc-${row.original.id}`}>
            {row.original.description || <Dash />}
          </span>
        ),
        size: 320,
        meta: { defaultWidth: 320, flex: true, headerLabel: "Description" },
      },
    ];
    return cols;
  }, []);

  const tableColumns = useMemo(
    () => fromColumnDefs(columns).map((c) => (c.id === "type" ? { ...c, groupedBy: "type" } : c)),
    [columns],
  );
  const groups = useMemo<MoradaGroupOption<Project>[]>(() => [
    { id: "type", label: "Type", icon: Tag, key: (p) => p.projectType || "__none__", groupLabel: (k) => (k === "__none__" ? "No type" : k) },
  ], []);
  const sorts = useMemo<MoradaSortOption<Project>[]>(() => [
    { id: "name", label: "Name A–Z", icon: ArrowDownAZ, compare: (a, b) => (a.name || "").localeCompare(b.name || ""), columnId: "project" },
    { id: "job", label: "Job number", icon: Hash, columnId: "jobNumber", compare: (a, b) => (a.jobNumber || "").localeCompare(b.jobNumber || "", undefined, { numeric: true }) },
  ], []);
  const state = useMoradaTableState({
    storageKey: "archived-projects",
    viewKey: "all",
    columns: tableColumns,
    defaultGroupBy: "none",
    defaultSortBy: "name",
    legacyScope: "archived-projects",
    legacyConfigKey: "archived-projects-column-config-v1",
  });

  const q = search.trim().toLowerCase();
  const rows = useMemo(
    () => (q ? archivedProjects.filter((p) => [p.name, p.jobNumber, p.description, p.projectType].some((v) => v?.toLowerCase().includes(q))) : archivedProjects),
    [archivedProjects, q],
  );

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="archived-projects">
      <MoradaPageHeader
        crumbs={[{ label: "Projects", href: "/business/projects" }]}
        title="Archived projects"
        count={archivedProjects.length}
        subtitle="Finished or shelved jobs. Restore one to bring it back to your projects."
      />

      <MoradaTableToolbar
        state={state}
        columns={tableColumns}
        groups={groups}
        sorts={sorts}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search archived projects"
        testIdPrefix="archived-projects"
        className={isMobile ? undefined : "px-8"}
      />

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24" : "flex-1 min-h-0 flex flex-col px-8 pt-4 pb-6"}>
        {isLoading ? (
          <div className="text-center py-8 text-muted-foreground text-sm">Loading archived projects...</div>
        ) : (
          <MoradaDataTable
            rows={rows}
            rowKey={(p) => p.id}
            columns={tableColumns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="archived-projects-table"
            hoverActions={(p) => (
              <button type="button" className={HOVER_PILL} onClick={() => setProjectToRestore(p)} data-testid={`button-restore-${p.id}`}>
                <RotateCcw className="h-3 w-3" />Restore
              </button>
            )}
            rowMenu={(p) => (
              <>
                <DropdownMenuItem onClick={() => setProjectToRestore(p)} data-testid={`menu-restore-${p.id}`}>
                  <RotateCcw className="h-4 w-4 mr-2" />Restore
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setProjectToDelete(p)} className="text-destructive" data-testid={`button-delete-${p.id}`}>
                  <Trash2 className="h-4 w-4 mr-2" />Delete permanently
                </DropdownMenuItem>
              </>
            )}
            mobileCard={{
              icon: (p) => <ProjectIcon icon={p.icon} color={p.color} className="w-5 h-5" />,
              title: (p) => p.name,
              meta: (p) => <span className="truncate">{[p.jobNumber, p.projectType].filter(Boolean).join(" · ") || "Archived"}</span>,
            }}
            emptyState={
              <div className="flex flex-col items-center">
                <Archive className="h-10 w-10 mb-3 text-muted-foreground/40" />
                <p>{q ? "No archived projects match your search" : "No archived projects"}</p>
                {!q && <p className="text-xs mt-1">Projects you archive will appear here</p>}
              </div>
            }
          />
        )}
      </div>

      {/* Restore Dialog */}
      <Dialog open={!!projectToRestore} onOpenChange={(open) => !open && setProjectToRestore(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore Project?</DialogTitle>
            <DialogDescription>
              This will restore "{projectToRestore?.name}" to your active projects list.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProjectToRestore(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => projectToRestore && restoreMutation.mutate(projectToRestore.id)}
              disabled={restoreMutation.isPending}
              data-testid="button-confirm-restore"
            >
              {restoreMutation.isPending ? "Restoring..." : "Restore Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={!!projectToDelete} onOpenChange={(open) => {
        if (!open) {
          setProjectToDelete(null);
          setConfirmText("");
        }
      }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Project?</DialogTitle>
            <DialogDescription>
              This will permanently delete "{projectToDelete?.name}" and all its data. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="confirm-delete">
                Type <span className="font-semibold">{projectToDelete?.name}</span> to confirm
              </Label>
              <Input
                id="confirm-delete"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={projectToDelete?.name || ''}
                data-testid="input-confirm-delete"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setProjectToDelete(null);
              setConfirmText("");
            }}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => projectToDelete && deleteMutation.mutate(projectToDelete.id)}
              disabled={!isConfirmValid || deleteMutation.isPending}
              data-testid="button-confirm-delete"
            >
              {deleteMutation.isPending ? "Deleting..." : "Delete Project"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
