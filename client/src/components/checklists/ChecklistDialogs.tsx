/** The dialogs around project checklists: new group, activity, sign-off, and the template ones. */
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import SignatureCanvas from "react-signature-canvas";
import { Check, ChevronsUpDown, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import type { ChecklistAuditLog, ChecklistTemplate, ChecklistTemplateGroup } from "@shared/schema";
import { auStamp, describeActivity } from "@shared/checklists";
import { compareNames } from "@shared/utils";
import { refreshChecklists, type ChecklistRow, type GroupRow } from "./checklistData";

const Busy = () => <Loader2 className="mr-2 h-4 w-4 animate-spin" />;
type Visibility = "everyone" | "assignee_only";

// ── New group ───────────────────────────────────────────────────────────────
export function AddGroupDialog({ projectId, fromTemplate, onClose, onCreated }: {
  projectId: string;
  fromTemplate: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { toast } = useToast();
  const [template, setTemplate] = useState<ChecklistTemplate | null>(null);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("everyone");
  const [chosen, setChosen] = useState<string[]>([]);
  const { data: templates = [], isLoading } = useQuery<ChecklistTemplate[]>({ queryKey: ["/api/checklist-templates"], enabled: fromTemplate });
  const { data: lists = [] } = useQuery<ChecklistTemplateGroup[]>({ queryKey: ["/api/checklist-templates", template?.id, "groups"], enabled: !!template });

  const create = useMutation({
    mutationFn: () => apiRequest("/api/checklist-instances", "POST", {
      projectId, name: name.trim(), description, visibility, templateId: template?.id, priority: "medium",
      selectedGroupIds: chosen.length > 0 ? chosen : undefined,
    }),
    onSuccess: async (group: { id: string }) => {
      await refreshChecklists();
      toast({ title: "Group added" });
      onCreated(group.id);
    },
    onError: () => toast({ title: "Couldn't add that group", description: "Please try again.", variant: "destructive" }),
  });

  const pick = (t: ChecklistTemplate) => {
    setPicking(false);
    setTemplate(t);
    setName(t.name);
    setDescription(t.description || "");
    setVisibility((t.defaultVisibility as Visibility) || "everyone");
    setChosen([]);
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent data-testid="dialog-add-checklist">
        <DialogHeader>
          <DialogTitle>{fromTemplate ? "Add from template" : "Add group"}</DialogTitle>
          <DialogDescription>{fromTemplate ? "Copies a template's checklists onto this project." : "A group holds the checklists for one part of the job."}</DialogDescription>
        </DialogHeader>
        <form id="add-group" className="space-y-4 py-2" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !create.isPending) create.mutate(); }}>
          {fromTemplate && (
            <div className="space-y-2">
              <Label>Template</Label>
              <Popover open={picking} onOpenChange={setPicking}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="outline" role="combobox" aria-expanded={picking} className="w-full justify-between font-normal" data-testid="select-template">
                    <span className="truncate">{template?.name ?? (isLoading ? "Loading…" : "Choose a template")}</span><ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search templates" />
                    <CommandList>
                      <CommandEmpty>No template found.</CommandEmpty>
                      <CommandGroup>
                        {[...templates].sort((a, b) => compareNames(a.name, b.name)).map((t) => (
                          <CommandItem key={t.id} value={`${t.name} ${t.id}`} onSelect={() => pick(t)} data-testid={`template-option-${t.id}`}>
                            <Check className={cn("mr-2 h-4 w-4", template?.id === t.id ? "opacity-100" : "opacity-0")} />{t.name}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          )}
          {template && lists.length > 1 && (
            <div className="space-y-2">
              <Label>Checklists</Label>
              <div className="max-h-[160px] overflow-y-auto rounded-md border p-1">
                {lists.map((l) => (
                  <label key={l.id} className="flex cursor-pointer items-center gap-2 rounded p-2 text-sm font-normal hover:bg-muted/50" data-testid={`group-checkbox-${l.id}`}>
                    <Checkbox checked={chosen.includes(l.id)} onCheckedChange={() => setChosen((c) => (c.includes(l.id) ? c.filter((x) => x !== l.id) : [...c, l.id]))} />
                    {l.name}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{chosen.length === 0 ? "None picked: all of them are added." : `${chosen.length} of ${lists.length} picked.`}</p>
            </div>
          )}
          {(!fromTemplate || template) && (
            <>
              <div className="space-y-2">
                <Label htmlFor="group-name">Name</Label>
                <Input id="group-name" autoFocus={!fromTemplate} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Frame stage" data-testid="input-checklist-name" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="group-description">Description (optional)</Label>
                <Textarea id="group-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} data-testid="textarea-description" />
              </div>
              <div className="space-y-2">
                <Label>Who can see it</Label>
                <div className="grid grid-cols-2 gap-2" role="radiogroup">
                  {([["everyone", "Everyone", "All project members"], ["assignee_only", "Assignee only", "The assignee and admins"]] as const).map(([id, label, hint]) => (
                    <button key={id} type="button" role="radio" aria-checked={visibility === id} onClick={() => setVisibility(id)}
                      className={cn("rounded-md border px-3 py-2 text-left text-sm", visibility === id ? "border-primary bg-primary/10" : "border-border text-muted-foreground")} data-testid={`visibility-${id}`}>
                      <span className="flex items-center gap-1 font-medium">{id === "assignee_only" && <Lock className="h-3 w-3" />}{label}</span>
                      <span className="block text-xs text-muted-foreground">{hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-group" disabled={!name.trim() || create.isPending} data-testid="button-create-checklist">{create.isPending && <Busy />}Add group</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Activity ────────────────────────────────────────────────────────────────
export function ActivityDialog({ group, checklist, onClose }: { group: GroupRow; checklist?: ChecklistRow; onClose: () => void }) {
  const { data, isLoading, isError } = useQuery<ChecklistAuditLog[]>({ queryKey: ["/api/checklist-instances", group.id, "audit-log"], staleTime: 0 });
  const rows = (data ?? []).filter((e) => !checklist || e.groupId === checklist.id);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="dialog-activity">
        <DialogHeader>
          <DialogTitle>Activity log</DialogTitle>
          <DialogDescription>Recent activity for {checklist ? "this checklist" : "this group"}: {checklist?.name ?? group.name}</DialogDescription>
        </DialogHeader>
        {isLoading ? <Loader2 className="mx-auto my-6 h-4 w-4 animate-spin text-muted-foreground" />
          : isError ? <p className="py-6 text-center text-sm text-muted-foreground">The activity log couldn't be loaded.</p>
          : rows.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No activity recorded yet.</p> : (
            <ul className="max-h-[420px] divide-y divide-[#EFECE6] overflow-y-auto dark:divide-[hsl(var(--sheet-border))]">
              {rows.map((e) => {
                const { text, change } = describeActivity(e);
                return (
                  <li key={e.id} className="py-2 text-xs" data-testid={`activity-${e.id}`}>
                    <p className="break-words"><span className="font-medium">{e.userName || "System"}</span> <span className="text-muted-foreground">{text}</span></p>
                    <p className="mt-0.5 flex justify-between gap-3 text-[11px] text-muted-foreground"><span>{change}</span><span className="shrink-0">{auStamp(e.createdAt)}</span></p>
                  </li>
                );
              })}
            </ul>
          )}
      </DialogContent>
    </Dialog>
  );
}

// ── Sign-off ────────────────────────────────────────────────────────────────
export interface SignOffDetails { signedOffAt: string | null; signedOffByName: string | null; signatureData: string | null }
export const signOffUrl = (id: string) => `/api/checklist-instance-groups/${id}/sign-off`;

export function SignOffDialog({ checklist, userName, onClose }: { checklist: ChecklistRow; userName: string; onClose: () => void }) {
  const { toast } = useToast();
  const pad = useRef<SignatureCanvas>(null);
  const [drawn, setDrawn] = useState(false);
  const signed = !!checklist.signedOffAt;
  const open = checklist.totalCount - checklist.completedCount;
  const { data: details } = useQuery<SignOffDetails>({ queryKey: [signOffUrl(checklist.id)], enabled: signed && checklist.hasSignature, staleTime: 0 });
  const act = useMutation({
    mutationFn: () => (signed ? apiRequest(signOffUrl(checklist.id), "DELETE")
      : apiRequest(signOffUrl(checklist.id), "POST", { signature: drawn ? pad.current?.getCanvas().toDataURL("image/png") : null })),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: [signOffUrl(checklist.id)] });
      await refreshChecklists();
      toast({ title: signed ? "Sign-off removed" : "Checklist signed off" });
      onClose();
    },
    onError: (e: Error) => toast({ title: signed ? "Couldn't remove the sign-off" : "Couldn't sign off", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="dialog-sign-off">
        <DialogHeader>
          <DialogTitle>{signed ? "Signed off" : "Sign off checklist"}</DialogTitle>
          <DialogDescription>{checklist.name}</DialogDescription>
        </DialogHeader>
        {signed ? (
          <div className="space-y-3 text-sm">
            <p data-testid="sign-off-details"><span className="font-medium">{checklist.signedOffByName}</span><span className="text-muted-foreground"> · {auStamp(checklist.signedOffAt)}</span></p>
            {details?.signatureData && <img src={details.signatureData} alt={`Signature of ${checklist.signedOffByName}`} className="h-28 w-full rounded-md border bg-white object-contain" />}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>Signing as <span className="font-medium">{userName}</span>, {auStamp(new Date())}</p>
            {open > 0 && <p className="rounded-md bg-[#FDF3E7] px-3 py-2 text-xs text-[#8A5114] dark:bg-[#3D2F1F] dark:text-[#E5B071]" data-testid="sign-off-open">{open} item{open === 1 ? " is" : "s are"} still open. You can sign off anyway.</p>}
            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>Signature (optional)</span>
                {drawn && <button type="button" className="font-medium text-primary" onClick={() => { pad.current?.clear(); setDrawn(false); }}>Clear</button>}
              </div>
              <div className="overflow-hidden rounded-md border bg-white">
                <SignatureCanvas ref={pad} penColor="#2C2825" canvasProps={{ className: "h-32 w-full touch-none" }} onEnd={() => setDrawn(!pad.current?.isEmpty())} />
              </div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{signed ? "Close" : "Cancel"}</Button>
          <Button variant={signed ? "destructive" : "default"} disabled={act.isPending} onClick={() => act.mutate()} data-testid="button-sign-off">{act.isPending && <Busy />}{signed ? "Remove sign-off" : "Sign off"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Templates ───────────────────────────────────────────────────────────────
export interface TemplateSync { templateId: string | null; templateName: string | null; checklistName: string | null; newItems: string[] }
export const templateSyncKey = (id: string) => [`/api/checklist-instance-groups/${id}/template`];

export function UpdateTemplateDialog({ checklist, sync, onClose }: { checklist: ChecklistRow; sync: TemplateSync; onClose: () => void }) {
  const { toast } = useToast();
  const push = useMutation({
    mutationFn: () => apiRequest(templateSyncKey(checklist.id)[0], "POST"),
    onSuccess: ({ added, templateName }: { added: number; templateName: string }) => {
      forgetTemplates();
      toast({ title: "Template updated", description: `${added} item${added === 1 ? "" : "s"} added to "${templateName}".` });
      onClose();
    },
    onError: () => toast({ title: "Couldn't update the template", description: "Please try again.", variant: "destructive" }),
  });
  const n = sync.newItems.length;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="dialog-update-template">
        <DialogHeader>
          <DialogTitle>Update template</DialogTitle>
          <DialogDescription>
            {n === 0 ? `"${sync.templateName}" already has every item on this checklist.`
              : `Adds ${n} new item${n === 1 ? "" : "s"} to "${sync.checklistName}" in "${sync.templateName}". Nothing already in the template changes.`}
          </DialogDescription>
        </DialogHeader>
        {n > 0 && <ul className="max-h-56 list-disc space-y-1 overflow-y-auto pl-5 text-sm">{sync.newItems.map((t, i) => <li key={i}>{t}</li>)}</ul>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{n === 0 ? "Close" : "Cancel"}</Button>
          {n > 0 && <Button disabled={push.isPending} onClick={() => push.mutate()} data-testid="button-update-template">{push.isPending && <Busy />}Update template</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SaveTemplateDialog({ checklist, onClose }: { checklist: ChecklistRow; onClose: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState(checklist.name);
  const save = useMutation({
    mutationFn: () => apiRequest(`/api/checklist-instance-groups/${checklist.id}/save-as-template`, "POST", { name: name.trim() }),
    onSuccess: () => {
      forgetTemplates();
      toast({ title: "Template saved", description: `"${name.trim()}" is in Checklist templates.` });
      onClose();
    },
    onError: () => toast({ title: "Couldn't save the template", description: "Please try again.", variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md" data-testid="dialog-save-template">
        <DialogHeader>
          <DialogTitle>Save as new template</DialogTitle>
          <DialogDescription>Copies the items and sub-items, without ticks, notes or photos.</DialogDescription>
        </DialogHeader>
        <form id="save-template" className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (name.trim() && !save.isPending) save.mutate(); }}>
          <Label htmlFor="template-name">Template name</Label>
          <Input id="template-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} data-testid="input-template-name" />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="save-template" disabled={!name.trim() || save.isPending} data-testid="button-save-as-template">{save.isPending && <Busy />}Save template</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const forgetTemplates = () => queryClient.invalidateQueries({
  predicate: ({ queryKey: [root] }) => typeof root === "string"
    && (root.startsWith("/api/checklist-template") || (root.startsWith("/api/checklist-instance-groups/") && root.endsWith("/template"))),
});
