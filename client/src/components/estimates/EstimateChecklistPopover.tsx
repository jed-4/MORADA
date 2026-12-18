import { useMemo, useState } from "react";
import { useQuery, useMutation, type Query } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { ListChecks, ChevronDown, ChevronRight, Loader2, Plus, X } from "lucide-react";
import { compareNumberedNames } from "@shared/utils";
import { cn } from "@/lib/utils";
import {
  checklistButtonLabel,
  createFromTemplateBody,
  estimationInstances,
  estimationTemplates,
  isItemTicked,
  overallProgress,
  pillTone,
  showGroupLabels,
  tickBody,
  type ChecklistTemplateLike,
} from "./checklistPopoverModel";

interface ChecklistInstance {
  id: string;
  name: string;
  status: string;
  projectId: string;
  completedCount: number;
  totalCount: number;
  templateId?: string;
  /** From the instance's template: "Task" | "Job" | "Estimation" | "Lead". */
  templateType?: string | null;
}

interface ChecklistGroup {
  id: string;
  instanceId: string;
  name: string;
  order: number;
  completedCount: number;
  totalCount: number;
}

interface ChecklistItem {
  id: string;
  groupId: string;
  instanceId: string;
  description: string;
  status: "pending" | "completed" | "na";
  order: number;
}

interface EstimateChecklistPopoverProps {
  estimateId: string;
  projectId: string;
  /** Round 9b: false until the estimate has painted — the count waits (opening it reads at once). */
  ready?: boolean;
}

/** Every checklist query the Checklists pages read — page, detail and widgets. */
const isChecklistQuery = (query: Query) => {
  const key = query.queryKey;
  return (
    Array.isArray(key) &&
    (key[0] === "/api/checklist-instances" ||
      key[0] === "/api/checklist-instance-groups" ||
      key[0] === "/api/checklist-items")
  );
};

const MUTED = "text-muted-foreground dark:text-[#A39E98]";
const HAIRLINE = "border-[#E5E2DC] dark:border-[#36332F]";

function CountPill({ done, total }: { done: number; total: number }) {
  const tone = pillTone(done, total);
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-full px-1.5 text-[11px] font-medium tabular-nums",
        tone === "none"
          ? "bg-muted text-muted-foreground dark:bg-[#36332F] dark:text-[#A39E98]"
          : "bg-[#EAF6EF] text-[#3B8160] dark:bg-[#3B8160]/20 dark:text-[#83C9A2]",
      )}
    >
      {done}/{total}
    </span>
  );
}

function GroupItems({
  group,
  showLabel,
  canEdit,
}: {
  group: ChecklistGroup;
  showLabel: boolean;
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const itemsKey = ["/api/checklist-instance-groups", group.id, "items"];

  // Only mounted while its checklist is expanded, so this stays lazy.
  const { data: items = [], isLoading } = useQuery<ChecklistItem[]>({
    queryKey: itemsKey,
    queryFn: async () => {
      const res = await fetch(`/api/checklist-instance-groups/${group.id}/items`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch items");
      return res.json();
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ itemId, checked }: { itemId: string; checked: boolean }) =>
      apiRequest(`/api/checklist-instance-items/${itemId}`, "PATCH", tickBody(checked)),
    onMutate: async ({ itemId, checked }) => {
      await queryClient.cancelQueries({ queryKey: itemsKey });
      const prev = queryClient.getQueryData<ChecklistItem[]>(itemsKey);
      queryClient.setQueryData<ChecklistItem[]>(
        itemsKey,
        (old) => old?.map((i) => (i.id === itemId ? { ...i, ...tickBody(checked) } : i)) ?? [],
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(itemsKey, ctx.prev);
      toast({ title: "Error", description: "Failed to update item.", variant: "destructive" });
    },
    onSettled: () => {
      // Same keys the Checklists page invalidates after an item PATCH, so its
      // lists and every count (header, pills, collapsed groups) catch up.
      queryClient.invalidateQueries({ predicate: isChecklistQuery });
    },
  });

  if ((group.totalCount ?? 0) === 0) return null;

  const sorted = items
    .slice()
    .sort((a, b) => a.order - b.order || compareNumberedNames(a.description, b.description));
  const pendingId = toggleMutation.isPending ? toggleMutation.variables?.itemId : undefined;

  return (
    <div>
      {showLabel && (
        <div className={cn("px-3 pb-0.5 pt-2 text-[11px] font-medium uppercase tracking-wide", MUTED)}>
          {group.name}
        </div>
      )}
      {isLoading ? (
        <div className="flex items-center justify-center py-2">
          <Loader2 className={cn("h-3 w-3 animate-spin", MUTED)} />
        </div>
      ) : (
        sorted.map((item) => {
          const ticked = isItemTicked(item.status);
          const inputId = `estimate-checklist-item-${item.id}`;
          return (
            <div
              key={item.id}
              // r10 §5: 14px / 1.45 body text, roomier rows, the box centred on the first line.
              className="flex min-h-[34px] items-start gap-2.5 px-3 py-[7px] hover:bg-[#F6F3EE] dark:hover:bg-[#36332F]/60"
              data-testid={`row-estimate-checklist-item-${item.id}`}
            >
              <Checkbox
                id={inputId}
                checked={ticked}
                disabled={!canEdit || pendingId === item.id}
                onCheckedChange={(checked) => toggleMutation.mutate({ itemId: item.id, checked: !!checked })}
                className="mt-[3px] h-3.5 w-3.5 flex-shrink-0 rounded-[3px] border border-[#C9C4BD] dark:border-[#5A5651] data-[state=checked]:border-[#3B8160] data-[state=checked]:bg-[#3B8160] data-[state=checked]:text-white [&_svg]:h-3 [&_svg]:w-3"
                data-testid={`checkbox-estimate-checklist-item-${item.id}`}
              />
              <label
                htmlFor={inputId}
                className={cn(
                  "min-w-0 flex-1 select-none break-words text-[14px] font-normal leading-[1.45]",
                  canEdit ? "cursor-pointer" : "cursor-default",
                  // Done: muted and struck through lightly; open items stay full ink.
                  ticked
                    ? "text-[#898680] line-through decoration-[#C9C4BD] dark:text-[#A39E98] dark:decoration-[#5A5651]"
                    : "text-[#2C2825] dark:text-[#F5F3EF]",
                )}
              >
                {item.description}
              </label>
            </div>
          );
        })
      )}
    </div>
  );
}

function InstanceRow({
  instance,
  defaultExpanded,
  canEdit,
}: {
  instance: ChecklistInstance;
  defaultExpanded: boolean;
  canEdit: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const { data: groups = [], isLoading } = useQuery<ChecklistGroup[]>({
    queryKey: ["/api/checklist-instances", instance.id, "groups"],
    queryFn: async () => {
      const res = await fetch(`/api/checklist-instances/${instance.id}/groups`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch groups");
      return res.json();
    },
    enabled: expanded,
  });

  const sortedGroups = useMemo(
    () => [...groups].sort((a, b) => a.order - b.order || compareNumberedNames(a.name, b.name)),
    [groups],
  );
  const labelled = showGroupLabels(sortedGroups);

  return (
    <div>
      <button
        type="button"
        className="flex h-9 w-full items-center gap-1.5 px-3 text-left hover:bg-muted/40 dark:hover:bg-[#36332F]/60"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        data-testid={`button-estimate-checklist-instance-${instance.id}`}
      >
        {expanded ? (
          <ChevronDown className={cn("h-3.5 w-3.5 shrink-0", MUTED)} />
        ) : (
          <ChevronRight className={cn("h-3.5 w-3.5 shrink-0", MUTED)} />
        )}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{instance.name}</span>
        <CountPill done={instance.completedCount ?? 0} total={instance.totalCount ?? 0} />
      </button>
      {expanded && (
        <div className="pb-1.5">
          {isLoading ? (
            <div className="flex items-center justify-center py-3">
              <Loader2 className={cn("h-3 w-3 animate-spin", MUTED)} />
            </div>
          ) : sortedGroups.every((g) => (g.totalCount ?? 0) === 0) ? (
            <div className={cn("px-3 py-2 text-[13px] italic", MUTED)}>No items</div>
          ) : (
            sortedGroups.map((g) => (
              <GroupItems key={g.id} group={g} showLabel={labelled} canEdit={canEdit} />
            ))
          )}
        </div>
      )}
    </div>
  );
}

function TemplateList({
  templates,
  isLoading,
  pendingId,
  onPick,
}: {
  templates: ChecklistTemplateLike[];
  isLoading: boolean;
  pendingId: string | undefined;
  onPick: (t: ChecklistTemplateLike) => void;
}) {
  return (
    <div className="pb-1.5" data-testid="list-estimation-templates">
      <div className={cn("px-3 pb-1 pt-2.5 text-[11px] font-medium uppercase tracking-wide", MUTED)}>
        Estimation templates
      </div>
      {isLoading ? (
        <div className="flex items-center justify-center py-3">
          <Loader2 className={cn("h-3 w-3 animate-spin", MUTED)} />
        </div>
      ) : templates.length === 0 ? (
        <div className={cn("px-3 py-2 text-[13px]", MUTED)}>No Estimation templates yet.</div>
      ) : (
        templates.map((t) => {
          const pending = pendingId === t.id;
          return (
            <button
              key={t.id}
              type="button"
              disabled={!!pendingId}
              onClick={() => onPick(t)}
              className="flex h-[30px] w-full items-center gap-2 px-3 text-left hover:bg-muted/40 disabled:cursor-default dark:hover:bg-[#36332F]/60"
              data-testid={`button-add-estimation-template-${t.id}`}
            >
              {pending ? (
                <Loader2 className={cn("h-3.5 w-3.5 shrink-0 animate-spin", MUTED)} />
              ) : (
                <ListChecks className={cn("h-3.5 w-3.5 shrink-0", MUTED)} />
              )}
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{t.name}</span>
              <span className="shrink-0 rounded px-1.5 py-[1px] text-[11px] font-medium bg-[#F2EEF7] text-[#87749A] dark:bg-[#87749A]/20 dark:text-[#C4B5D3]">
                Estimation
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}

export function EstimateChecklistPopover({ estimateId: _estimateId, projectId, ready = true }: EstimateChecklistPopoverProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  // The Checklists page has no permission gate on ticking or adding — anyone
  // signed in who can open the project can. Mirror that: signed in = can edit.
  const canEdit = !!user;
  const [isOpen, setIsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const { data: instances = [], isLoading } = useQuery<ChecklistInstance[]>({
    queryKey: ["/api/checklist-instances", { projectId }],
    queryFn: async () => {
      const res = await fetch(`/api/checklist-instances?projectId=${projectId}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch checklists");
      return res.json();
    },
    enabled: !!projectId && (ready || isOpen),
  });

  const { data: templates = [], isLoading: templatesLoading } = useQuery<ChecklistTemplateLike[]>({
    queryKey: ["/api/checklist-templates"],
    enabled: isOpen && canEdit,
  });

  const visible = useMemo(() => estimationInstances(instances), [instances]);
  const estTemplates = useMemo(() => estimationTemplates(templates), [templates]);
  const { done, total } = overallProgress(visible);
  const button = checklistButtonLabel(visible);
  const isEmpty = !isLoading && visible.length === 0;
  // Empty state shows the template list by default; the button toggles it.
  const showPicker = canEdit && (isEmpty ? !pickerOpen : pickerOpen);

  const addMutation = useMutation({
    mutationFn: async (template: ChecklistTemplateLike) =>
      apiRequest("/api/checklist-instances", "POST", createFromTemplateBody(template, projectId)),
    onSuccess: async () => {
      // Same two invalidations ProjectChecklists.tsx's createMutation runs.
      await queryClient.invalidateQueries({
        predicate: (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "/api/checklist-instances",
      });
      await queryClient.invalidateQueries({
        predicate: (q) => Array.isArray(q.queryKey) && q.queryKey[0] === "/api/checklist-instance-groups",
      });
      setPickerOpen(false);
    },
    onError: () => {
      toast({ title: "Error", description: "Failed to add checklist.", variant: "destructive" });
    },
  });
  const pendingTemplateId = addMutation.isPending ? addMutation.variables?.id : undefined;

  const togglePicker = () => setPickerOpen((v) => !v);

  return (
    <Popover
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        if (!open) setPickerOpen(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-[#6B6561] hover:bg-[#F1EFEA] hover:text-foreground dark:text-muted-foreground dark:hover:bg-[#36332F] data-[state=open]:bg-[#F1EFEA] dark:data-[state=open]:bg-[#36332F]"
          aria-label={button.count ? `Checklist, ${button.count} done` : "Checklist"}
          data-testid="button-estimate-checklist"
        >
          <ListChecks className="h-3.5 w-3.5" />
          {button.label}
          {button.count && (
            <span className={cn("tabular-nums font-normal", MUTED)} data-testid="text-estimate-checklist-count">
              {button.count}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-lg border border-[#E5E2DC] bg-card p-0 shadow-[0_8px_24px_rgba(44,40,37,0.10)] dark:border-[#36332F] dark:bg-[#282623]"
        data-testid="popover-estimate-checklist"
      >
        <div className={cn("flex h-11 items-center gap-2 border-b px-3", HAIRLINE)}>
          <ListChecks className={cn("h-4 w-4 shrink-0", MUTED)} />
          <span className="flex-1 text-[14px] font-medium text-foreground">Estimation checklists</span>
          {visible.length > 0 && (
            <span className={cn("text-[13px] tabular-nums", MUTED)}>
              {done}/{total}
            </span>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className={cn(
              "inline-flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted hover:text-foreground dark:hover:bg-[#36332F]",
              MUTED,
            )}
            aria-label="Close"
            data-testid="button-close-estimate-checklist"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto overscroll-contain">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className={cn("h-4 w-4 animate-spin", MUTED)} />
            </div>
          ) : isEmpty ? (
            <>
              <div className="flex flex-col items-center px-6 pb-4 pt-6 text-center">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#F2EEF7] dark:bg-[#87749A]/20">
                  <ListChecks className="h-5 w-5 text-[#87749A]" />
                </div>
                <p className="text-[14px] font-medium text-foreground">No estimation checklist on this project</p>
                <p className={cn("mt-1 text-[13px] leading-[18px]", MUTED)}>
                  Add one from an Estimation template to track it while you work through the estimate.
                </p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={togglePicker}
                    className="mt-3 inline-flex h-7 items-center gap-1 rounded-md bg-primary px-2.5 text-[13px] font-medium text-primary-foreground hover:bg-primary/90"
                    data-testid="button-estimate-checklist-add-empty"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add from template
                  </button>
                )}
              </div>
              {showPicker && (
                <div className={cn("border-t", HAIRLINE)}>
                  <TemplateList
                    templates={estTemplates}
                    isLoading={templatesLoading}
                    pendingId={pendingTemplateId}
                    onPick={(t) => addMutation.mutate(t)}
                  />
                </div>
              )}
            </>
          ) : (
            <>
              <div className="py-1">
                {visible.map((instance, idx) => (
                  <InstanceRow
                    key={instance.id}
                    instance={instance}
                    defaultExpanded={idx === 0}
                    canEdit={canEdit}
                  />
                ))}
              </div>
              {canEdit && (
                <div className={cn("border-t", HAIRLINE)}>
                  <button
                    type="button"
                    onClick={togglePicker}
                    aria-expanded={pickerOpen}
                    className="inline-flex h-9 items-center gap-1 px-3 text-[13px] font-medium text-[#87749A] hover:underline"
                    data-testid="button-estimate-checklist-add"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add from template
                  </button>
                  {showPicker && (
                    <div className={cn("border-t", HAIRLINE)}>
                      <TemplateList
                        templates={estTemplates}
                        isLoading={templatesLoading}
                        pendingId={pendingTemplateId}
                        onPick={(t) => addMutation.mutate(t)}
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
