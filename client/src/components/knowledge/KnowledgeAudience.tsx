import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ChevronDown, Eye, Lock, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { AUDIENCE_LABEL, rolesFor, widens } from "@shared/knowledgeBase";
import { PAGES_URL, errorText, refreshKnowledge, type RoleInfo, type Tree, type TreePage } from "./knowledge";

const LABEL = "text-[11px] font-semibold uppercase tracking-[0.4px] text-[var(--kb-faint)]";
const names = (ids: string[], roles: RoleInfo[]) => {
  const n = ids.map((id) => roles.find((r) => r.id === id)?.name).filter(Boolean) as string[];
  return n.length > 4 ? `${n.slice(0, 4).join(", ")} + ${n.length - 4} more` : n.join(", ");
};

type Kind = "site_office" | "office" | "custom" | null;

/**
 * Who can see a section or page. Each choice saves as it is made. A page can
 * only narrow what its parent allows; the server holds the same line.
 */
export function AudienceEditor({ page, tree, onSettings }: { page: TreePage; tree: Tree; onSettings: () => void }) {
  const { toast } = useToast();
  const roles = tree.roles ?? [];
  const groups = tree.groups ?? { office: [], siteLeads: [] };
  const parent = tree.pages.find((p) => p.id === page.parentId);
  const above = parent?.effectiveRoleIds ?? null;
  const own = page.ownAudience ?? null;
  const [picking, setPicking] = useState(own === "custom");
  const [picked, setPicked] = useState<string[]>(own === "custom" ? page.viewRoleIds ?? [] : (page.effectiveRoleIds ?? []));

  const save = useMutation({
    mutationFn: (next: { audience: Kind; roleIds?: string[] }) => apiRequest(`${PAGES_URL}/${page.id}/audience`, "PUT", next),
    onSuccess: refreshKnowledge,
    onError: (e: any) => {
      setPicked(page.viewRoleIds ?? page.effectiveRoleIds ?? []);
      toast({ title: "Couldn't change who can see this", description: errorText(e), variant: "destructive" });
    },
  });
  const current: Kind | "picking" = picking ? "custom" : own;
  const choose = (kind: Kind) => {
    if (kind === "custom") return setPicking(true);
    setPicking(false);
    save.mutate({ audience: kind });
  };
  const setRoles = (ids: string[]) => { setPicked(ids); if (ids.length) save.mutate({ audience: "custom", roleIds: ids }); };

  const option = (kind: Kind, title: string, hint: string, disabled = false) => {
    const on = current === kind && !disabled;
    const button = (
      <button
        type="button" role="radio" aria-checked={on} aria-disabled={disabled || undefined}
        onClick={() => !disabled && !save.isPending && choose(kind)}
        className={cn(
          "flex min-h-[44px] w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left",
          on ? "border-primary bg-[var(--kb-soft)] text-[var(--kb-soft-text)]" : "border-transparent bg-[var(--kb-tint)]",
          disabled ? "cursor-not-allowed text-[var(--kb-faint)]" : !on && "hover:bg-[var(--kb-hover)]",
        )}
        data-testid={`audience-${kind ?? "all"}`}
      >
        <span aria-hidden className={cn("mt-0.5 h-3.5 w-3.5 flex-shrink-0 rounded-full border-[1.5px]", on ? "border-primary bg-primary" : "border-[#8C857E]")} />
        <span className="min-w-0">
          <span className={cn("block text-[13px] leading-[18px]", !disabled && "font-medium")}>{title}</span>
          {hint && <span className={cn("block text-[11.5px] leading-4", on ? "" : "text-muted-foreground")}>{hint}</span>}
        </span>
      </button>
    );
    return disabled ? (
      <Tooltip key={title}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent>Pages can only narrow section visibility, never widen it.</TooltipContent>
      </Tooltip>
    ) : <div key={title}>{button}</div>;
  };
  const tooWide = (kind: "site_office" | "office") => widens(above, rolesFor(kind, null, groups));
  const inherited = parent?.audienceLabel ?? "All staff";
  const addable = roles.filter((r) => !picked.includes(r.id) && (above === null || above.includes(r.id)));

  return (
    <div className="flex flex-col gap-2.5" data-testid="audience-editor">
      <div>
        <p className={LABEL}>{parent ? "Who can see this page" : "Who can see this section"}</p>
        <p className={cn("mt-1 text-[15px] font-semibold", !parent && "uppercase")}>{page.title}</p>
      </div>
      {parent && own === null && (
        <p className="flex items-center gap-2 rounded-md bg-[var(--kb-drop-bg)] px-3 py-2 text-xs text-[#1D4FC4] dark:text-[#A9C6FF]" data-testid="audience-inherited">
          <Lock className="h-3 w-3 flex-shrink-0" />Inherited from {parent.title} · {inherited}
        </p>
      )}
      <div role="radiogroup" aria-label="Who can see it" className="flex flex-col gap-1.5">
        {parent ? (
          <>
            {above !== null && option(null, "All staff (wider than the section)", "", true)}
            {option(null, `Use section audience (${inherited})`, `Default. Stays in sync with ${parent.title}`)}
            {option("site_office", "Narrow to Site leads + office", tooWide("site_office") ? "Wider than the section" : names(rolesFor("site_office", null, groups) ?? [], roles), tooWide("site_office"))}
            {option("office", "Narrow to Office only", tooWide("office") ? "Wider than the section" : "Hides this page from site roles everywhere", tooWide("office"))}
            {option("custom", "Narrow to custom roles", "Pick some of the section's roles")}
          </>
        ) : (
          <>
            {option(null, AUDIENCE_LABEL.all, "Everyone on the team")}
            {option("site_office", AUDIENCE_LABEL.site_office, names(rolesFor("site_office", null, groups) ?? [], roles) || "No roles set yet")}
            {option("office", AUDIENCE_LABEL.office, names(groups.office, roles) || "No roles set yet")}
            {option("custom", "Custom roles", "Choose exact roles below")}
          </>
        )}
      </div>

      {picking && (
        <div>
          <p className={LABEL}>Included roles</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {picked.map((id) => (
              <span key={id} className="flex items-center gap-1 rounded-full bg-[var(--kb-soft)] py-0.5 pl-2.5 pr-1 text-xs font-medium text-[var(--kb-soft-text)]">
                {roles.find((r) => r.id === id)?.name ?? "Removed role"}
                <button type="button" aria-label="Remove role" disabled={save.isPending} onClick={() => setRoles(picked.filter((x) => x !== id))} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/10"><X className="h-3 w-3" /></button>
              </span>
            ))}
            {addable.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="flex items-center gap-1 rounded-full border border-[var(--kb-line)] bg-[var(--kb-chip)] px-2.5 py-0.5 text-xs font-medium text-muted-foreground" data-testid="button-add-audience-role"><Plus className="h-3 w-3" />Add role</button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="max-h-64 overflow-y-auto">
                  {addable.map((r) => <DropdownMenuItem key={r.id} onSelect={() => setRoles([...picked, r.id])}>{r.name}</DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          {picked.length === 0 && <p className="mt-1.5 text-xs text-muted-foreground">Add at least one role. Until then the old setting stays.</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Admins always see every page and clients never do.{" "}
        <button type="button" className="text-[var(--kb-soft-text)] underline underline-offset-2" onClick={onSettings} data-testid="button-role-groups">Choose which roles are office and site leads</button>
      </p>
    </div>
  );
}

/** The pill in the toolbar: says who can see the page, and opens the choices. */
export function AudiencePill({ page, tree, canManage, onSettings }: { page: TreePage; tree: Tree; canManage: boolean; onSettings: () => void }) {
  const Icon = page.restricted ? Lock : Eye;
  const look = "flex h-7 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--kb-soft)] px-2.5 text-xs font-medium text-[var(--kb-soft-text)] max-md:h-11";
  if (!canManage) return <span className={look} data-testid="knowledge-audience"><Icon className="h-3.5 w-3.5" />{page.audienceLabel}</span>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={look} data-testid="knowledge-audience"><Icon className="h-3.5 w-3.5" />{page.audienceLabel}<ChevronDown className="h-3 w-3" /></button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(80vh,640px)] w-[360px] max-w-[calc(100vw-1.5rem)] overflow-y-auto">
        <AudienceEditor page={page} tree={tree} onSettings={onSettings} />
      </PopoverContent>
    </Popover>
  );
}

export function AudienceDialog({ page, tree, onSettings, onClose }: { page: TreePage; tree: Tree; onSettings: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid="dialog-knowledge-audience">
        <DialogHeader className="sr-only">
          <DialogTitle>Who can see {page.title}</DialogTitle>
          <DialogDescription>Choose which roles can see it.</DialogDescription>
        </DialogHeader>
        <AudienceEditor page={page} tree={tree} onSettings={onSettings} />
      </DialogContent>
    </Dialog>
  );
}

/** Which of the company's roles count as "Office" and "Site leads". */
export function RoleGroupsDialog({ tree, onClose }: { tree: Tree; onClose: () => void }) {
  const { toast } = useToast();
  const [groups, setGroups] = useState(tree.groups ?? { office: [], siteLeads: [] });
  const save = useMutation({
    mutationFn: () => apiRequest("/api/knowledge/settings", "PUT", groups),
    onSuccess: () => { refreshKnowledge(); toast({ title: "Role groups saved" }); onClose(); },
    onError: (e: any) => toast({ title: "Couldn't save", description: errorText(e), variant: "destructive" }),
  });
  const flip = (key: "office" | "siteLeads", id: string) =>
    setGroups((g) => ({ ...g, [key]: g[key].includes(id) ? g[key].filter((x) => x !== id) : [...g[key], id] }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md" data-testid="dialog-role-groups">
        <DialogHeader>
          <DialogTitle>Office and site leads</DialogTitle>
          <DialogDescription>These decide who "Office only" and "Site leads + office" cover, on every page that uses them.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto rounded-md border border-[var(--kb-line)]">
          <div className="grid grid-cols-[1fr_72px_80px] border-b border-[var(--kb-line)] bg-[var(--kb-tint)] px-3 py-2 text-xs font-medium text-muted-foreground">
            <span>Role</span><span className="text-center">Office</span><span className="text-center">Site leads</span>
          </div>
          {(tree.roles ?? []).map((r) => (
            <div key={r.id} className="grid min-h-[44px] grid-cols-[1fr_72px_80px] items-center border-b border-[var(--kb-line)] px-3 text-[13px] last:border-0 md:min-h-[34px]">
              <span className="truncate">{r.name}</span>
              <span className="flex justify-center"><Checkbox aria-label={`${r.name} is office`} checked={groups.office.includes(r.id)} onCheckedChange={() => flip("office", r.id)} /></span>
              <span className="flex justify-center"><Checkbox aria-label={`${r.name} is a site lead`} checked={groups.siteLeads.includes(r.id)} onCheckedChange={() => flip("siteLeads", r.id)} /></span>
            </div>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-role-groups">{save.isPending ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
