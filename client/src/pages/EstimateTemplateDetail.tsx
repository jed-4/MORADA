/**
 * Estimate items template editor — /estimate-templates/:templateId (round 9,
 * Figma 5c, e.g. "LIGHTHOUSE PRIMARY").
 *
 * It draws the LIVE Pricing sheet: the estimate page's floating group cards,
 * row cells, "+ Add line" (AddLineRow resting), side panel and dark summary
 * bar (all inside TemplateEstimateGrid). Templates leave out what an estimate
 * has and a template doesn't: Saved, Lock, Comments, Approve, Send to client,
 * the status chips, the Scope / Client tabs and the category stepper. Search
 * stays; Properties and Export live in the shared ⋮ (TemplateMoreMenu).
 *
 * Saving: one queue per template (TemplateItemsSaveQueue) — optimistic cache
 * write, latest blob only, one PATCH at a time. A failure keeps the newest
 * blob, says so, retries once, then waits as "Not saved · Retry". Closing the
 * tab with anything unsaved warns.
 */
import { TableSkeleton } from "@/components/estimates/TableSkeleton";
import { useState, useMemo, useCallback, useRef, useSyncExternalStore } from "react";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToastAction } from "@/components/ui/toast";
import { toast as globalToast, useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { ArrowLeft, Plus, Calculator, FolderPlus, Upload, FileText, RotateCw } from "lucide-react";
import type { CostCode, EstimateTemplate } from "@shared/schema";
import { usePageTitle } from "@/components/layout/PageFrame";
import { PageToolbar, ToolbarIconButton, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { TemplateBadge, TemplateMoreMenu, templateMetaLine } from "@/components/estimates/TemplateChrome";
import { TemplateEstimateGrid } from "@/components/estimates/TemplateEstimateGrid";
import { TemplateItemsPhoneList } from "@/components/estimates/TemplateItemsPhoneList";
import {
  newTemplateLine,
  normaliseTemplateItems,
  templateCounts,
  templateEstimateLines,
  templateMoney,
  type TemplateItem,
} from "@/components/estimates/TemplateItemsModel";
import { templateSaveQueue, type TemplateItemsSaveQueue } from "@/components/estimates/TemplateItemsSaveQueue";
import { normaliseTemplateSubLines } from "@/components/estimates/templateAssemblies";
import {
  UNGROUPED,
  currentTree,
  layoutTemplateGroups,
  linesForApply,
  placeImportedGroups,
  templateGroupOrder,
  templateGroupParents,
} from "@/components/estimates/templateGroupTree";
import { formatGroupPath, linkSubItemRows } from "@shared/import";
import { formatInputs, formatQtyRule, planSheetAssemblies } from "@shared/assemblySheet";
import { SHEET_TOTAL_HEADER, sheetTotals } from "@shared/estimateSheetTotals";
import { computeEstimateItemPrice } from "@shared/pricing";
import { centsToDollars, dollarsToCents } from "@shared/money";
import {
  ImportEstimateItemsDialog,
  type ImportMergeMode,
} from "@/components/estimates/ImportEstimateItemsDialog";
import type { ImportEstimateItem } from "@shared/import";
import {
  exportEstimateRows,
  downloadBlankImportTemplate,
  type EstimateExportRow,
} from "@/lib/estimateSpreadsheet";

const fmt = (n: number) =>
  n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ─── Main Component ───────────────────────────────────────────────────────────

export default function EstimateTemplateDetail() {
  const params = useParams<{ templateId: string }>();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isMobile = useIsMobile();

  // A line Add Item just made, for the grid to open for typing.
  const [editLineId, setEditLineId] = useState<string | null>(null);
  const clearEditLine = useCallback(() => setEditLineId(null), []);
  const [deleteConfirmItem, setDeleteConfirmItem] = useState<TemplateItem | null>(null);
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);
  const [addGroupDialogOpen, setAddGroupDialogOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  // Which group the new one goes inside; "none" = top level. A sentinel rather
  // than "" because Radix Select treats "" as no value.
  const [newGroupParent, setNewGroupParent] = useState("none");
  const [settingsName, setSettingsName] = useState("");
  const [settingsDesc, setSettingsDesc] = useState("");
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Where the grid draws its Columns picker: this page's toolbar.
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);

  const { data: costCodes = [] } = useQuery<CostCode[]>({
    queryKey: ["/api/cost-codes"],
  });

  const costCodeMap = useMemo(() => {
    const m = new Map<string, CostCode>();
    costCodes.forEach((cc) => m.set(cc.id, cc));
    return m;
  }, [costCodes]);

  const templateKey = useMemo(() => ["/api/estimate-templates", params.templateId], [params.templateId]);

  const { data: template, isLoading } = useQuery<EstimateTemplate>({
    queryKey: templateKey,
    queryFn: async () => {
      const res = await fetch(`/api/estimate-templates/${params.templateId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch template");
      return res.json();
    },
    enabled: !!params.templateId,
  });

  usePageTitle(template?.name ?? null);

  // ── The save queue ────────────────────────────────────────────────────────
  // One per template for the life of the tab: leaving the page doesn't stop
  // it, and coming back finds it (still sending, or holding a failed save).
  const queue = useMemo(() => {
    const templateId = params.templateId;
    const key = ["/api/estimate-templates", templateId];
    const q: TemplateItemsSaveQueue<TemplateItem[]> = templateSaveQueue<TemplateItem[]>(`estimate-template:${templateId}`, () => ({
      send: async (blob) => {
        const saved = await apiRequest(`/api/estimate-templates/${templateId}`, "PATCH", { templateData: blob });
        // Only the timestamp comes back into the cache — never the server's
        // lines, which could be older than an edit made since.
        queryClient.setQueryData<EstimateTemplate>(key, (old) =>
          old && saved?.updatedAt ? { ...old, updatedAt: saved.updatedAt } : old,
        );
      },
      onRetrying: () =>
        globalToast({
          title: "Couldn't save — your changes are kept; retrying",
          variant: "destructive",
        }),
      onGaveUp: () =>
        globalToast({
          title: "Not saved",
          description: "Your changes are still here. Check your connection, then retry.",
          variant: "destructive",
          action: (
            <ToastAction altText="Retry saving" onClick={() => { void q.retry(); }} data-testid="toast-retry-save">
              Retry
            </ToastAction>
          ),
        }),
      // The list page shows line counts and totals.
      onDrained: () => queryClient.invalidateQueries({ queryKey: ["/api/estimate-templates"], exact: true }),
    }));
    return q;
  }, [params.templateId]);

  const subscribe = useCallback((fn: () => void) => queue.subscribe(fn), [queue]);
  const saveStatus = useSyncExternalStore(subscribe, () => queue.getStatus());

  const updateMutation = useMutation({
    mutationFn: async (data: Partial<EstimateTemplate>) =>
      apiRequest(`/api/estimate-templates/${params.templateId}`, "PATCH", data),
    onSuccess: (saved: any, data) => {
      // Name / description only. Merged into the cache instead of refetching:
      // a refetch could land the server's lines over an edit still queued.
      queryClient.setQueryData<EstimateTemplate>(templateKey, (old) =>
        old
          ? {
              ...old,
              ...("name" in data ? { name: data.name as string } : {}),
              ...("description" in data ? { description: data.description ?? null } : {}),
              updatedAt: saved?.updatedAt ?? old.updatedAt,
            }
          : old,
      );
      queryClient.invalidateQueries({ queryKey: ["/api/estimate-templates"], exact: true });
    },
    onError: () => toast({ title: "Couldn't save the template's name", description: "Nothing changed. Try again.", variant: "destructive" }),
  });

  const items: TemplateItem[] = useMemo(
    () => normaliseTemplateItems(template?.templateData),
    [template?.templateData],
  );

  const groups = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of items) {
      const g = item.groupName || UNGROUPED;
      if (!seen.has(g)) {
        seen.add(g);
        result.push(g);
      }
    }
    if (result.length === 0) result.push(UNGROUPED);
    return result;
  }, [items]);

  // ── Writes ────────────────────────────────────────────────────────────────

  /**
   * Show the edit at once, then queue it. The cache is written FIRST, so the
   * next edit builds on this one; the queue sends only the latest blob.
   */
  const saveItems = useCallback((newItems: TemplateItem[]): Promise<boolean> => {
    // A refetch in flight would land the server's older copy over this edit.
    queryClient.cancelQueries({ queryKey: templateKey, exact: true });
    queryClient.setQueryData<EstimateTemplate>(templateKey, (old) =>
      old ? { ...old, templateData: newItems as any } : old,
    );
    return queue.push(newItems);
  }, [queue, templateKey]);

  /** The newest lines: the optimistic cache, which every write updates synchronously. */
  const latestItems = useCallback(
    () => normaliseTemplateItems(queryClient.getQueryData<EstimateTemplate>(templateKey)?.templateData),
    [templateKey],
  );

  /**
   * The ONE write path — the grid, the side panel and this page's own buttons
   * all build the next blob from the newest lines, never from a render's
   * `items` (that is how a second quick edit used to undo the first).
   * Components follow their assembly line wherever it goes.
   */
  const commitItems = useCallback(
    (build: (current: TemplateItem[]) => TemplateItem[]) =>
      saveItems(normaliseTemplateSubLines(build(latestItems()))),
    [saveItems, latestItems],
  );

  const confirmDeleteItem = () => {
    if (!deleteConfirmItem) return;
    const id = deleteConfirmItem.id;
    // An assembly line takes its components with it.
    void commitItems((current) => current.filter((i) => i.id !== id && i.parentItemId !== id));
    setDeleteConfirmItem(null);
  };

  /**
   * Add Item: a blank line with its name open for typing, so the price-list
   * search shows straight away — the same as "+ Add line" in a group.
   */
  const handleAddItem = (group: string) => {
    let newId = "";
    void commitItems((current) => {
      const line = newTemplateLine(current, group);
      newId = line.id;
      return [...current, line];
    });
    setEditLineId(newId);
  };

  /**
   * Add Group, at the top level or inside another group. A group is found by
   * its name, so a name already in the template is refused rather than reused.
   */
  const groupNames = useMemo(() => templateGroupOrder(items).filter((n) => n !== UNGROUPED), [items]);
  const groupParents = useMemo(() => templateGroupParents(items), [items]);
  /** "Kitchen > Joinery", for the parent picker. */
  const groupLabel = (name: string) => {
    const segments: string[] = [];
    const seen = new Set<string>();
    let cur: string | null = name;
    while (cur && !seen.has(cur)) { seen.add(cur); segments.unshift(cur); cur = groupParents.get(cur) ?? null; }
    return formatGroupPath(segments);
  };

  const handleAddGroup = () => {
    const group = newGroupName.trim();
    if (!group) return;
    if (templateGroupOrder(latestItems()).includes(group) || group.toLowerCase() === UNGROUPED) {
      toast({
        title: "That name is taken",
        description: `This template already has a group called "${group}". Group names need to be different, including subgroups.`,
        variant: "destructive",
      });
      return;
    }
    if (group.includes(">")) {
      toast({
        title: "Use a name without \">\"",
        description: "\">\" separates a group from its subgroup in Excel (Kitchen > Joinery), so it can't be part of a name.",
        variant: "destructive",
      });
      return;
    }
    const parent = newGroupParent !== "none" ? newGroupParent : null;
    void commitItems((current) => {
      const { parentOf, orderOf } = currentTree(current);
      const rows = layoutTemplateGroups(current, parentOf, orderOf);
      const next = [
        ...rows,
        { id: crypto.randomUUID(), name: group, isGroup: true, isCollapsed: false, sortOrder: rows.length, ...(parent ? { parentGroupName: parent } : {}) } as TemplateItem,
      ];
      parentOf.set(group, parent);
      orderOf.set(group, Number.MAX_SAFE_INTEGER); // last in its parent (or at the bottom)
      return layoutTemplateGroups(next, parentOf, orderOf);
    });
    setNewGroupName("");
    setNewGroupParent("none");
    setAddGroupDialogOpen(false);
  };

  // ── Excel round trip ──────────────────────────────────────────────────────
  // Same column set as a job estimate export (ESTIMATE_EXPORT_HEADERS), so a
  // sheet exported here imports into an estimate and vice versa. Group header
  // rows are skipped: the Group column already carries the grouping.

  const buildExportRows = (assemblyNames: Map<string, string> = new Map()): EstimateExportRow[] => {
    const totals = sheetTotals(items, (i) => computeEstimateItemPrice({
      unitCostExTax: centsToDollars(i.unitPrice ?? 0),
      quantity: i.quantity ?? 0,
      markupPercent: i.markup ?? 0,
      taxRate: 10,
      wastagePercent: i.wastagePercent ?? 0,
    } as any).builderCost);
    return (
    // In the order the template shows, with each line's group as a PATH —
    // "Kitchen > Joinery" — so subgroups survive the round trip.
    linesForApply(items)
      .map(({ line: i, groupPath }) => {
        const code = i.costCodeId ? costCodeMap.get(i.costCodeId) : undefined;
        return {
          Group: groupPath,
          Item: i.name || "",
          Type: i.type || "",
          Description: i.description || "",
          Quantity: i.quantity ?? 0,
          Unit: i.unit || "",
          // Stored in cents, exported in dollars to match the estimate sheet.
          // Blank on an assembly line: its components carry the cost.
          "Unit Cost": i.assemblyId && !i.parentItemId ? "" : centsToDollars(i.unitPrice ?? 0),
          "Markup %": i.markup ?? 0,
          "Wastage %": i.wastagePercent ?? 0,
          "Cost Code": code ? `${code.code} - ${code.title}` : i.costCodeTitle || "",
          Allowance: i.allowance || "None",
          Notes: "",
          // An assembly's components go out as sub-items under the assembly
          // line, so the money survives the sheet.
          "Sub-item": i.parentItemId ? "Yes" : "",
          // The Library link travels by NAME (shared/assemblySheet.ts), with
          // the line's inputs and each component's rule.
          Assembly: i.assemblyId ? assemblyNames.get(i.assemblyId) ?? i.name : "",
          Inputs: i.assemblyId ? formatInputs((i as any).assemblyInputs) : "",
          "Qty Rule": i.parentItemId ? formatQtyRule(i as any, items.find((p) => p.id === i.parentItemId) as any) : "",
          [SHEET_TOTAL_HEADER]: totals.get(i.id) ?? "",
        };
      })
    );
  };

  const handleExportXLSX = async () => {
    if (!template) return;
    let assemblyNames = new Map<string, string>();
    if (items.some((i) => i.assemblyId)) {
      const res = await fetch("/api/assemblies?includeArchived=true", { credentials: "include" });
      if (res.ok) assemblyNames = new Map(((await res.json()) as Array<{ id: string; name: string }>).map((a) => [a.id, a.name]));
    }
    const rows = buildExportRows(assemblyNames);
    if (rows.length === 0) {
      toast({ title: "Nothing to export", description: "This template has no items yet." });
      return;
    }
    await exportEstimateRows(rows, { name: template.name, sheetName: "Template" });
    toast({
      title: "Exported to Excel",
      description: `${rows.length} lines. Re-imports cleanly via Import from Excel.`,
    });
  };

  const handleDownloadImportTemplate = async () => {
    await downloadBlankImportTemplate({
      sheetName: "Template Import",
      fileName: "Morada_Estimate_Template_Import.xlsx",
    });
    toast({
      title: "Template downloaded",
      description: "Fill it in, then bring it in via Import from Excel.",
    });
  };

  /**
   * Commit imported rows into templateData. Template items live in a jsonb
   * blob rather than the estimate_items table, so the shared dialog hands the
   * parsed rows back here instead of posting them. Built from the newest lines
   * at commit time, like every other write.
   */
  const handleImportCommit = async (
    imported: ImportEstimateItem[],
    mode: ImportMergeMode,
  ) => {
    // Assembly columns → Library links (same matcher as the estimate import).
    const parentRowOf = linkSubItemRows(imported.map((r) => r.isSubItem === true));
    let plan: ReturnType<typeof planSheetAssemblies> | undefined;
    if (imported.some((r) => r.assembly)) {
      const res = await fetch("/api/assemblies?includeArchived=true", { credentials: "include" });
      const library = res.ok ? await res.json() : [];
      plan = planSheetAssemblies(imported, parentRowOf, library);
    }

    await commitItems((current) => {
      // The Group column is a PATH: "Kitchen > Joinery" puts the line in
      // Joinery, inside Kitchen, creating either if missing.
      const placed = placeImportedGroups(mode === "replace" ? [] : current, imported.map((r) => r.group));
      const base = placed.items;
      const mapped: TemplateItem[] = imported.map((row, idx) => {
        // parseImportRow resolves a matched cost code to its id; an unmatched
        // one stays as the raw text, which we keep as the display title.
        const matched = row.costCode ? costCodeMap.get(row.costCode) : undefined;
        return {
          id: crypto.randomUUID(),
          groupName: placed.leafOf.get(row.group ?? ""),
          name: row.name,
          description: row.description || undefined,
          costCodeId: matched?.id,
          costCodeTitle: matched
            ? `${matched.code} - ${matched.title}`
            : row.costCode || undefined,
          unit: row.unitType || "ea",
          quantity: row.quantity ?? 1,
          unitPrice: dollarsToCents(row.unitCostExTax ?? 0),
          markup: row.markupPercent ?? 0,
          allowance: row.allowance || "None",
          wastagePercent: row.wastagePercent ?? 0,
          type: row.type || "Material",
          sortOrder: base.length + idx,
          isGroup: false,
        };
      });
      // Sub-items hang under the nearest row above that isn't one, in its group.
      parentRowOf.forEach((parent, row) => {
        mapped[row].parentItemId = mapped[parent].id;
        mapped[row].groupName = mapped[parent].groupName;
        mapped[row].proposalVisible = false;
      });
      plan?.fields.forEach((f, row) => {
        Object.assign(mapped[row], f);
        // An assembly line carries no money of its own in a template either.
        if (f.assemblyId) Object.assign(mapped[row], { unitPrice: 0, markup: 0, wastagePercent: 0, priceListItemId: null });
      });
      return [...base, ...mapped];
    });

    const assemblies = plan
      ? {
          linked: Array.from(plan.fields.values()).filter((f) => f.assemblyId).length,
          unlinked: plan.unlinked,
          warnings: plan.warnings,
        }
      : undefined;
    return { count: imported.length, assemblies };
  };

  // ── Properties (name, description): saved on blur, never per keystroke ──
  const handleOpenSettings = () => {
    sentName.current = null;
    sentDesc.current = null;
    setSettingsName(template?.name || "");
    setSettingsDesc(template?.description || "");
    setSettingsDialogOpen(true);
  };

  // What was last sent, so leaving a field and then pressing Done sends once.
  const sentName = useRef<string | null>(null);
  const sentDesc = useRef<string | null>(null);
  const commitName = (value: string) => {
    const name = value.trim();
    if (!template || !name || name === (sentName.current ?? template.name)) return;
    sentName.current = name;
    updateMutation.mutate({ name });
  };
  const commitDescription = (value: string) => {
    if (!template) return;
    const description = value.trim();
    if (description === (sentDesc.current ?? template.description ?? "")) return;
    sentDesc.current = description;
    updateMutation.mutate({ description: description || null } as Partial<EstimateTemplate>);
  };
  const closeSettings = () => {
    commitName(settingsName);
    commitDescription(settingsDesc);
    setSettingsDialogOpen(false);
  };

  const sheetLines = useMemo(() => templateEstimateLines(items), [items]);
  const phoneTotal = useMemo(() => templateMoney(sheetLines), [sheetLines]);

  // ── Loading / Not found states ────────────────────────────────────────────

  if (isLoading) {
    return (
      // Round 9b §5.2: the same skeleton the Details and Labour editors show.
      <div className="flex h-full flex-col" data-testid="estimate-template-loading">
        <div className="border-b border-[#EFECE7] bg-card px-3 py-2.5 dark:border-[#36332F]">
          <span className="block h-4 w-56 animate-pulse rounded bg-muted" />
          <span className="mt-1.5 block h-3 w-40 animate-pulse rounded bg-muted" />
        </div>
        <TableSkeleton rows={10} testId="estimate-template-skeleton" />
      </div>
    );
  }

  if (!template) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-4">
        <span className="text-sm text-muted-foreground">Template not found</span>
        <Button variant="outline" size="sm" onClick={() => navigate("/estimate-templates")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Templates
        </Button>
      </div>
    );
  }

  const nonGroupItems = items.filter((i) => !i.isGroup);
  const { groupCount, lineCount } = templateCounts(items);
  // estimate_templates records when it was updated, not by whom (createdByName
  // is the creator), so the line says when only.
  const metaLine = templateMetaLine({
    kind: "Estimate items template",
    counts: [[groupCount, "group"], [lineCount, "line"]],
    updatedAt: template.updatedAt,
    createdAt: template.createdAt,
  });
  const isEmpty = nonGroupItems.length === 0 && !items.some((i) => i.isGroup);

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* ── Header: name + Template badge, meta line ── */}
      <div className="flex-shrink-0 px-4 pt-3 pb-2.5 border-b border-[#E9E9E7] dark:border-[#36332F]" data-testid="template-items-header">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[18px] font-semibold leading-tight text-[#2C2825] dark:text-foreground truncate" data-testid="text-template-name">
            {template.name}
          </h1>
          <TemplateBadge />
        </div>
        <p className="mt-0.5 text-[12px] text-[#6B6561] dark:text-[#A39E98] truncate" data-testid="text-template-meta">
          {metaLine}
        </p>
      </div>

      {/* ── Toolbar ── */}
      <PageToolbar
        testId="toolbar-items-template"
        search={<ToolbarSearchInput value={search} onChange={setSearch} placeholder="Search items…" testId="input-search-template-items" />}
        right={
          <>
            {(saveStatus === "saving" || saveStatus === "retrying") && (
              <span className="text-[11px] text-[#898680] whitespace-nowrap px-1" role="status" data-testid="text-template-saving">
                Saving…
              </span>
            )}
            {saveStatus === "failed" && (
              <button
                type="button"
                onClick={() => { void queue.retry(); }}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-medium text-destructive bg-destructive/10 hover:bg-destructive/15 whitespace-nowrap"
                role="status"
                data-testid="button-template-not-saved-retry"
              >
                <RotateCw className="h-3 w-3" />
                Not saved · Retry
              </button>
            )}
            {/* The grid portals its Columns picker (and drift updates) here. */}
            {!isMobile && <span ref={setToolbarSlot} className="flex items-center gap-1" />}
            {!isMobile && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <ToolbarIconButton icon={Upload} label="Import" data-testid="button-import-export" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem onClick={() => setImportDialogOpen(true)} data-testid="menu-import-excel">
                    <Upload className="w-3.5 h-3.5 mr-2" />
                    Import from Excel
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleDownloadImportTemplate} data-testid="menu-download-import-template">
                    <FileText className="w-3.5 h-3.5 mr-2" />
                    Download import template
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <TemplateMoreMenu
              onProperties={handleOpenSettings}
              onExport={() => { void handleExportXLSX(); }}
              testIdPrefix="items-template"
            />
          </>
        }
        action={
          !isMobile && (
            <>
              <button
                className="h-6 px-2 text-xs font-medium rounded-md text-foreground hover:bg-muted transition-colors flex items-center gap-1"
                onClick={() => setAddGroupDialogOpen(true)}
                data-testid="button-add-group"
              >
                <Plus className="w-3 h-3" />
                <span>Group</span>
              </button>
              <button
                className="h-6 px-2 text-xs font-semibold rounded-md text-primary hover:bg-[hsl(var(--primary-light))] transition-colors flex items-center gap-1"
                onClick={() => handleAddItem(groups[groups.length - 1] || UNGROUPED)}
                data-testid="button-add-item"
              >
                <Plus className="w-3 h-3" />
                <span>Item</span>
              </button>
            </>
          )
        }
      />

      {/* ── The sheet ── */}
      {isMobile ? (
        <TemplateItemsPhoneList items={items} total={phoneTotal} />
      ) : isEmpty ? (
        <div className="flex-1 text-center py-12 bg-[#F9F6F1] dark:bg-[#1C1A19]">
          <Calculator className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
          <h3 className="text-sm font-medium mb-1">No items yet</h3>
          <p className="text-xs text-muted-foreground mb-4">Add estimate items to build this template</p>
          <div className="flex items-center justify-center gap-2">
            <button
              className="h-7 px-3 text-xs border rounded-md hover-elevate flex items-center gap-1"
              onClick={() => setAddGroupDialogOpen(true)}
            >
              <FolderPlus className="w-3 h-3" />
              Add Group
            </button>
            <button
              className="h-7 px-3 text-xs rounded-md bg-primary text-white border border-primary/20 active-elevate-2 flex items-center gap-1"
              onClick={() => handleAddItem(UNGROUPED)}
              data-testid="button-add-first-item"
            >
              <Plus className="w-3 h-3" />
              Add Item
            </button>
            <button
              className="h-7 px-3 text-xs border rounded-md hover-elevate flex items-center gap-1"
              onClick={() => setImportDialogOpen(true)}
              data-testid="button-import-first-items"
            >
              <Upload className="w-3 h-3" />
              Import from Excel
            </button>
          </div>
        </div>
      ) : (
        <TemplateEstimateGrid
          items={items}
          commit={commitItems}
          latest={latestItems}
          search={search}
          toolbarSlot={toolbarSlot}
          costCodes={costCodes}
          costCategories={[]}
          formatCurrency={(n) => `$${fmt(n)}`}
          onRequestDelete={(id: string) => {
            const row = latestItems().find((i) => i.id === id);
            if (row) setDeleteConfirmItem(row);
          }}
          editLineId={editLineId}
          onEditLineOpened={clearEditLine}
        />
      )}

      {/* ── Import Dialog ── */}
      <ImportEstimateItemsDialog
        open={importDialogOpen}
        onClose={() => setImportDialogOpen(false)}
        onImportComplete={() => setImportDialogOpen(false)}
        title="Import template items"
        groupNames={groups.filter((g) => g !== UNGROUPED)}
        onCommit={handleImportCommit}
        offerMergeMode
        existingCount={nonGroupItems.length}
      />

      {/* ── Properties: each field saves when you leave it ── */}
      <Dialog open={settingsDialogOpen} onOpenChange={(open) => { if (!open) closeSettings(); else setSettingsDialogOpen(true); }}>
        <DialogContent data-testid="dialog-settings">
          <DialogHeader>
            <DialogTitle>Template properties</DialogTitle>
            <DialogDescription>The template's name and description. Changes save when you leave a field.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Template Name</Label>
              <Input
                value={settingsName}
                onChange={(e) => setSettingsName(e.target.value)}
                onBlur={(e) => commitName(e.target.value)}
                data-testid="input-settings-name"
              />
            </div>
            <div className="space-y-2">
              <Label>Description</Label>
              <Textarea
                value={settingsDesc}
                onChange={(e) => setSettingsDesc(e.target.value)}
                onBlur={(e) => commitDescription(e.target.value)}
                placeholder="Describe this template…"
                rows={3}
                data-testid="input-settings-description"
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={closeSettings} className="bg-primary text-white border-primary/20" data-testid="button-settings-done">
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Add Group Dialog ── */}
      <Dialog open={addGroupDialogOpen} onOpenChange={setAddGroupDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Group</DialogTitle>
            <DialogDescription>Create a new group to organise your template items.</DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <Label>Group Name</Label>
            <Input
              className="mt-2"
              placeholder="e.g. Foundations"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleAddGroup(); }}
              autoFocus
              data-testid="input-new-template-group-name"
            />
            {groupNames.length > 0 && (
              <>
                <Label className="mt-4 block">Put it inside</Label>
                <Select value={newGroupParent} onValueChange={setNewGroupParent}>
                  <SelectTrigger className="mt-2" data-testid="select-new-template-group-parent">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Nothing — a top-level group</SelectItem>
                    {groupNames.map((n) => (
                      <SelectItem key={n} value={n}>{groupLabel(n)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  You can also drag a group onto another group's name to put it inside, or to an edge to take it back out.
                </p>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddGroupDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleAddGroup} className="bg-primary text-white border-primary/20">
              Add Group
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete Confirm ── */}
      <AlertDialog open={!!deleteConfirmItem} onOpenChange={(open) => !open && setDeleteConfirmItem(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Item</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{deleteConfirmItem?.name}"? This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDeleteItem}
              className="bg-destructive text-destructive-foreground"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
