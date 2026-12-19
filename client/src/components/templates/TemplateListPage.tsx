import { useMemo, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { type ColumnDef } from "@tanstack/react-table";
import { type LucideIcon } from "lucide-react";
import {
  MoradaDataTable,
  MoradaTableToolbar,
  ToolbarPrimaryButton,
  fromColumnDefs,
  useMoradaTableState,
  type MoradaGroupOption,
  type MoradaSortOption,
} from "@/components/morada-data-table";
import { MoradaPageHeader } from "@/components/morada-data-table";
import { PageToolbar, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { EmptyState } from "@/components/EmptyState";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  Plus,
  ExternalLink,
  Edit3,
  Trash2,
  Copy,
  Loader2,
  MoreHorizontal,
} from "lucide-react";
import {
  useTemplateCrud,
  type TemplateCrudToasts,
  type TemplateCrudErrorToasts,
} from "./useTemplateCrud";

export interface TemplateEntity {
  id: string;
  name: string;
}

export type TemplateFormMode = "create" | "edit";

export type TemplateFormField<TForm> = {
  key: Extract<keyof TForm, string>;
  label: string;
  placeholder?: string;
  /** data-testid on the input/textarea/select trigger. */
  testId?: string;
} & (
  | { type: "text" }
  | { type: "textarea"; rows?: number }
  | { type: "select"; options: Array<{ value: string; label: string }> }
);

export interface TemplateFormRenderProps<TForm> {
  form: TForm;
  setForm: (form: TForm) => void;
  mode: TemplateFormMode;
}

export interface TemplateListPickerColumn {
  id: string;
  label: string;
  pinned?: boolean;
}

export interface TemplateListConfig<T extends TemplateEntity, TForm extends object> {
  /** Singular noun used in the count badge. Default "template". */
  entityLabel?: string;
  pageTitle: string;
  /** One-line description under the title (desktop). */
  subtitle?: string;
  /** Icon for the empty state. */
  emptyIcon: LucideIcon;
  /** Empty-state copy when there are no templates at all. */
  emptyDescription?: string;
  /** Empty-state CTA label. Default "Add Your First Template". */
  emptyActionLabel?: string;
  api: {
    /** REST base route, e.g. "/api/purchase-order-templates". */
    base: string;
    /** Query key for the list. Defaults to [api.base]. */
    queryKey?: readonly unknown[];
  };
  /** Plain rows like Notes instead of the table: a name, an optional line, and a quiet detail line. */
  list?: { line?: (t: T) => ReactNode; meta: (t: T) => ReactNode };
  /** Detail route for a template id — enables row click navigation. */
  detailRoute?: (id: string) => string;
  /** Navigate to detailRoute after create. Default true when detailRoute is set. */
  navigateOnCreate?: boolean;
  table: {
    /** Table storage scope — keep it unchanged so people keep their saved layout. */
    storageKey: string;
    /** Legacy layout key to import once — copied verbatim from the legacy page. */
    legacyConfigKey?: string;
    /** Data columns, WITHOUT the actions column (appended automatically). */
    columns: ColumnDef<T, unknown>[];
    /** Second line of a card on a phone. Default: the second column. */
    mobileMeta?: (t: T) => ReactNode;
    /** Column-picker entries from the old table. Kept for reference; Properties lists the columns now. */
    pickerColumns?: TemplateListPickerColumn[];
    /**
     * Group-by choices (Group: None is always offered and is the default).
     * A column whose id matches a group id hides while grouped by it.
     */
    groups?: MoradaGroupOption<T>[];
    defaultGroupBy?: string;
    /** Append the standard pinned actions column. Default true. */
    includeActionsColumn?: boolean;
    /** Extra DropdownMenuItems rendered between Duplicate and Delete. */
    extraRowActions?: (row: T) => ReactNode;
    /** No longer used (the table sizes itself). */
    contentClassName?: string;
    /**
     * Row-menu edit behaviour. Default "dialog" opens the shared edit dialog.
     * Pass { navigate } to route to a detail page instead (labelled "View / Edit").
     */
    editAction?: "dialog" | { navigate: (t: T) => string; label?: string };
    /** No longer used (Properties replaces the column picker). */
    columnPickerTestId?: string;
  };
  /** Fields matched (case-insensitively) against the search term. */
  searchFields: (t: T) => Array<string | null | undefined>;
  /** Additional predicate applied after search (e.g. category filter). */
  extraFilter?: (t: T) => boolean;
  /** Set true when a page-level filter is active so the empty state says "No templates found". */
  filtersActive?: boolean;
  /** Empty-state copy when search/filters match nothing. Default "Try adjusting your search terms". */
  emptyFilteredDescription?: string;
  sort?: (a: T, b: T) => number;
  form: {
    initialValues: TForm;
    /** Map an entity into form values when opening the edit dialog. */
    fromEntity: (t: T) => TForm;
    /**
     * Return an error to block save, or null when valid. A plain string uses
     * the standard "Validation error" toast title; return an object to
     * override the title too.
     */
    validate?: (form: TForm) => string | { title: string; description: string } | null;
    /** Build the request body for create (POST) or edit (PATCH). */
    toPayload: (form: TForm, mode: TemplateFormMode) => Record<string, unknown>;
    /** Declarative dialog fields — or use render for full control. */
    fields?: TemplateFormField<TForm>[];
    /** Escape hatch: render the dialog body yourself (tabs, item editors, ...). */
    render?: (props: TemplateFormRenderProps<TForm>) => ReactNode;
    /** DialogContent className. Default "sm:max-w-md". */
    dialogClassName?: string;
    titles: {
      create: string;
      edit: string;
      createDescription?: string;
      editDescription?: string;
    };
  };
  /** Build the POST body for the Duplicate row action. */
  duplicatePayload: (t: T) => Record<string, unknown>;
  /** Override success-toast descriptions. */
  toasts?: TemplateCrudToasts;
  /** Override error-toast descriptions. */
  errorToasts?: TemplateCrudErrorToasts;
  /** Extra controls rendered before the New Template button. */
  headerActions?: ReactNode;
  /** Extra controls rendered after the search input (e.g. CategoryFilterSelect). */
  filterBar?: ReactNode;
  /** Additional dialogs rendered at the page root (e.g. import dialog). */
  extraDialogs?: ReactNode;
  /** Extra content rendered under the empty state. */
  emptyStateActions?: ReactNode;
}

/**
 * Config-driven template list page on MoradaDataTable: page header, the
 * standard toolbar (Group & sort, Properties, Search, New template), a ⋮ menu
 * per row (Edit, Duplicate, page extras, Delete), create/edit dialog and
 * delete confirmation. Storage keys are supplied verbatim via config so
 * people's saved column layouts carry over from the old table.
 */
export function TemplateListPage<T extends TemplateEntity, TForm extends object>({
  config,
}: {
  config: TemplateListConfig<T, TForm>;
}) {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [isAddingTemplate, setIsAddingTemplate] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<T | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [formData, setFormData] = useState<TForm>(config.form.initialValues);

  const entityLabel = config.entityLabel ?? "template";
  const queryKey = config.api.queryKey ?? [config.api.base];

  const { data: templates = [], isLoading } = useQuery<T[]>({
    queryKey: queryKey as unknown[],
  });

  const resetForm = () => setFormData(config.form.initialValues);

  const {
    createMutation,
    updateMutation,
    deleteMutation,
    duplicateMutation,
    isSaving,
    confirmDelete,
    setConfirmDelete,
  } = useTemplateCrud<T>({
    apiBase: config.api.base,
    queryKey,
    toasts: config.toasts,
    errorToasts: config.errorToasts,
    duplicatePayload: config.duplicatePayload,
    onCreateSuccess: (created) => {
      setIsAddingTemplate(false);
      resetForm();
      if (config.detailRoute && config.navigateOnCreate !== false) {
        navigate(config.detailRoute(created.id));
      }
    },
    onUpdateSuccess: () => {
      setEditingTemplate(null);
      resetForm();
    },
  });

  const handleOpenAdd = () => {
    resetForm();
    setIsAddingTemplate(true);
  };

  const handleOpenEdit = (template: T) => {
    setFormData(config.form.fromEntity(template));
    setEditingTemplate(template);
  };

  const closeDialog = () => {
    setIsAddingTemplate(false);
    setEditingTemplate(null);
    resetForm();
  };

  const handleSave = () => {
    const error = config.form.validate?.(formData);
    if (error) {
      const { title, description } =
        typeof error === "string" ? { title: "Validation error", description: error } : error;
      toast({ title, description, variant: "destructive" });
      return;
    }
    if (editingTemplate) {
      updateMutation.mutate({
        id: editingTemplate.id,
        data: config.form.toPayload(formData, "edit"),
      });
    } else {
      createMutation.mutate(config.form.toPayload(formData, "create"));
    }
  };

  const filteredTemplates = useMemo(() => {
    const q = searchTerm.toLowerCase();
    let list = templates.filter((template) =>
      config.searchFields(template).some((field) => field?.toLowerCase().includes(q)),
    );
    if (config.extraFilter) list = list.filter(config.extraFilter);
    return list;
  }, [templates, searchTerm, config]);

  // ---- table -------------------------------------------------------------
  const isMobile = useIsMobile();
  const groups = config.table.groups ?? [];
  const columns = useMemo(() => {
    const cols = fromColumnDefs(config.table.columns);
    for (const c of cols) if (groups.some((g) => g.id === c.id)) c.groupedBy = c.id;
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.table.columns, config.table.groups]);
  const sorts = useMemo<MoradaSortOption<T>[]>(() => {
    const byName = config.sort ?? ((a: T, b: T) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const updated = (t: T) => {
      const v = (t as { updatedAt?: string | Date | null }).updatedAt;
      return v ? new Date(v).getTime() : 0;
    };
    return [
      { id: "name", label: "Name A–Z", compare: byName, columnId: columns.some((c) => c.id === "name") ? "name" : undefined },
      { id: "updated", label: "Recently updated", compare: (a, b) => updated(b) - updated(a), descending: true },
    ];
  }, [config.sort, columns]);
  const state = useMoradaTableState({
    storageKey: config.table.storageKey,
    viewKey: "all",
    columns,
    defaultGroupBy: config.table.defaultGroupBy ?? "none",
    defaultSortBy: "name",
    legacyScope: config.table.storageKey,
    legacyConfigKey: config.table.legacyConfigKey,
  });

  const openEdit = (t: T) => {
    const editAction = config.table.editAction;
    if (editAction && editAction !== "dialog") navigate(editAction.navigate(t));
    else handleOpenEdit(t);
  };
  const editLabel = config.table.editAction && config.table.editAction !== "dialog"
    ? config.table.editAction.label ?? "View / Edit"
    : "Edit";
  const rowMenu = config.table.includeActionsColumn === false ? undefined : (t: T) => (
    <>
      <DropdownMenuItem onClick={() => openEdit(t)} data-testid={`button-edit-${t.id}`}>
        <Edit3 className="h-4 w-4 mr-2" />{editLabel}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => duplicateMutation.mutate(t)} data-testid={`button-duplicate-${t.id}`}>
        <Copy className="h-4 w-4 mr-2" />Duplicate
      </DropdownMenuItem>
      {config.table.extraRowActions?.(t)}
      <DropdownMenuItem
        onClick={() => setConfirmDelete({ id: t.id, name: t.name })}
        className="text-destructive"
        data-testid={`button-delete-${t.id}`}
      >
        <Trash2 className="h-4 w-4 mr-2" />Delete
      </DropdownMenuItem>
    </>
  );
  const pill = "inline-flex items-center gap-1 h-6 px-2 rounded-md border border-border bg-card text-xs text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]";
  const second = columns.find((c) => !c.primary && !c.pinRight && !c.hiddenByDefault);

  const filtersActive = searchTerm !== "" || config.filtersActive === true;
  const mode: TemplateFormMode = editingTemplate ? "edit" : "create";

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 bg-card" data-testid="template-list-page">
      <MoradaPageHeader crumbs={[{ label: "Templates", href: "/templates" }]} title={config.pageTitle} />

      {config.list ? (
        <PageToolbar
          search={<ToolbarSearchInput value={searchTerm} onChange={setSearchTerm} placeholder={`Search ${entityLabel}s`} testId="templates-search" />}
          filter={config.filterBar}
          action={(
            <>
              {config.headerActions}
              <ToolbarPrimaryButton icon={Plus} onClick={handleOpenAdd} data-testid="button-add-template">New template</ToolbarPrimaryButton>
            </>
          )}
        />
      ) : <MoradaTableToolbar
        state={state}
        columns={columns}
        groups={groups}
        sorts={sorts}
        search={searchTerm}
        onSearch={setSearchTerm}
        searchPlaceholder={`Search ${entityLabel}s`}
        filters={config.filterBar}
        testIdPrefix="templates"
        actions={
          <>
            {config.headerActions}
            <ToolbarPrimaryButton icon={Plus} onClick={handleOpenAdd} data-testid="button-add-template">
              New template
            </ToolbarPrimaryButton>
          </>
        }
      />}

      <div className={isMobile ? "flex-1 min-h-0 overflow-y-auto pb-24" : "flex-1 min-h-0 flex flex-col"}>
        {isLoading ? (
          <div className="text-center py-8 text-muted-foreground text-sm">
            Loading templates...
          </div>
        ) : filteredTemplates.length === 0 ? (
          <div className="py-8">
            <EmptyState
              variant="inline"
              icon={config.emptyIcon}
              title={filtersActive ? "No templates found" : "No templates yet"}
              description={
                filtersActive
                  ? config.emptyFilteredDescription ?? "Try adjusting your search terms"
                  : config.emptyDescription ?? `Start by adding your first ${entityLabel}`
              }
              action={
                !filtersActive
                  ? {
                      label: config.emptyActionLabel ?? "Add Your First Template",
                      onClick: handleOpenAdd,
                      icon: Plus,
                      "data-testid": "button-create-first-template",
                    }
                  : undefined
              }
            />
            {!filtersActive && config.emptyStateActions}
          </div>
        ) : config.list ? (
          <div className="min-h-0 flex-1 overflow-y-auto p-2" data-testid="templates-list">
            {[...filteredTemplates].sort(sorts[0].compare).map((t) => {
              const line = config.list!.line?.(t);
              return (
                <div key={t.id} className="group flex items-start gap-1 rounded-md px-2.5 py-2 hover:bg-[hsl(var(--mdt-hover))]" data-testid={`template-row-${t.id}`}>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => (config.detailRoute ? navigate(config.detailRoute(t.id)) : handleOpenEdit(t))} data-testid={`button-open-${t.id}`}>
                    <span className="block break-words text-[13px] font-semibold leading-5 text-foreground">{t.name}</span>
                    {line && <span className="block truncate text-xs leading-[18px] text-muted-foreground">{line}</span>}
                    <span className="block text-[11px] leading-4 tabular-nums text-[hsl(var(--mdt-faint))]" data-testid={`meta-template-${t.id}`}>{config.list!.meta(t)}</span>
                  </button>
                  {rowMenu && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`More for ${t.name}`} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10 md:h-7 md:w-7" data-testid={`button-row-menu-${t.id}`}><MoreHorizontal className="h-4 w-4" /></button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">{rowMenu(t)}</DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <MoradaDataTable
            rows={filteredTemplates}
            rowKey={(row) => row.id}
            columns={columns}
            state={state}
            groups={groups}
            sorts={sorts}
            testId="templates-table"
            onRowClick={config.detailRoute ? (row) => navigate(config.detailRoute!(row.id)) : (row) => handleOpenEdit(row)}
            rowMenu={rowMenu}
            hoverActions={config.detailRoute ? (t) => (
              <button type="button" className={pill} onClick={() => navigate(config.detailRoute!(t.id))} data-testid={`button-open-${t.id}`}>
                <ExternalLink className="h-3 w-3" />Open
              </button>
            ) : undefined}
            onAdd={(groupKey) => { void groupKey; handleOpenAdd(); }}
            addLabel="New template"
            mobileCard={{
              title: (t) => t.name,
              meta: config.table.mobileMeta ?? (second ? (t) => <span className="truncate">{second.cell(t)}</span> : undefined),
            }}
          />
        )}
      </div>

      {/* Add/Edit Template Dialog */}
      <Dialog
        open={isAddingTemplate || !!editingTemplate}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogContent className={config.form.dialogClassName ?? "sm:max-w-md"}>
          <DialogHeader>
            <DialogTitle>
              {editingTemplate ? config.form.titles.edit : config.form.titles.create}
            </DialogTitle>
            {(editingTemplate
              ? config.form.titles.editDescription
              : config.form.titles.createDescription) && (
              <DialogDescription>
                {editingTemplate
                  ? config.form.titles.editDescription
                  : config.form.titles.createDescription}
              </DialogDescription>
            )}
          </DialogHeader>

          {config.form.render ? (
            config.form.render({ form: formData, setForm: setFormData, mode })
          ) : (
            <div className="space-y-4 py-4">
              {config.form.fields?.map((field) => (
                <div key={field.key} className="space-y-2">
                  <Label htmlFor={field.key}>{field.label}</Label>
                  {field.type === "textarea" ? (
                    <Textarea
                      id={field.key}
                      value={String((formData as Record<string, unknown>)[field.key] ?? "")}
                      onChange={(e) =>
                        setFormData({ ...formData, [field.key]: e.target.value } as TForm)
                      }
                      placeholder={field.placeholder}
                      rows={field.rows}
                      data-testid={field.testId}
                    />
                  ) : field.type === "select" ? (
                    <Select
                      value={String((formData as Record<string, unknown>)[field.key] ?? "")}
                      onValueChange={(value) =>
                        setFormData({ ...formData, [field.key]: value } as TForm)
                      }
                    >
                      <SelectTrigger id={field.key} data-testid={field.testId}>
                        <SelectValue placeholder={field.placeholder} />
                      </SelectTrigger>
                      <SelectContent>
                        {field.options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id={field.key}
                      value={String((formData as Record<string, unknown>)[field.key] ?? "")}
                      onChange={(e) =>
                        setFormData({ ...formData, [field.key]: e.target.value } as TForm)
                      }
                      placeholder={field.placeholder}
                      data-testid={field.testId}
                    />
                  )}
                </div>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={isSaving} data-testid="button-save-template">
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : editingTemplate ? (
                "Update Template"
              ) : (
                "Create Template"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!confirmDelete}
        onOpenChange={(open) => { if (!open) setConfirmDelete(null); }}
        title={`Delete "${confirmDelete?.name ?? ""}"?`}
        description="This permanently deletes it and cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={() => { if (confirmDelete) deleteMutation.mutate(confirmDelete.id); setConfirmDelete(null); }}
      />
      {config.extraDialogs}
    </div>
  );
}
