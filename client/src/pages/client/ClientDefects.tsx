import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { format } from "date-fns";
import { AlertTriangle, Camera, CheckCircle2, ClipboardList, Loader2, MapPin, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { EmptyState } from "@/components/EmptyState";
import { ClientListPage, ClientGroupHeader } from "@/components/client/ClientListPage";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { useUpload } from "@/hooks/use-upload";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { PORTAL_KEYS } from "@shared/clientPortalPermissions";
import type { ClientDefectStage } from "@shared/defects";
import type { ClientDefectView } from "@shared/defectClientView";

type ClientDefect = ClientDefectView;

interface ClientDefectList {
  items: ClientDefect[];
  /** What this job allows the client ("none" never arrives — that's a 404). */
  access: "view" | "report";
  counts: { total: number; open: number; yoursToDo: number };
}

const STAGE_CLASS: Record<ClientDefectStage, string> = {
  logged: "bg-muted text-muted-foreground",
  being_fixed: "bg-[hsl(var(--amber-light))] text-[hsl(var(--amber))]",
  fixed: "bg-[hsl(var(--teal-light))] text-[hsl(var(--teal))]",
  closed: "bg-[hsl(var(--sage-light))] text-[hsl(var(--sage))]",
};

/**
 * The client's Defects page (DEFECTS-PLAN PR 3): defects the builder shows
 * them, ones they reported, and ones they're fixing. They can report an issue
 * (photo + what's wrong + where) and mark their own defects done — the
 * builder still checks and closes. No trade names, comments or money here;
 * the server leaves them out.
 */
export default function ClientDefects() {
  const { projectId } = useParams<{ projectId: string }>();
  const { toast } = useToast();
  const roleCanReport = usePermission(PORTAL_KEYS.defects, "add");
  const canMarkDone = usePermission(PORTAL_KEYS.defects, "edit");
  const [reporting, setReporting] = useState(false);
  const url = `/api/projects/${projectId}/client-defects`;
  const { data, isLoading, error } = useQuery<ClientDefectList>({ queryKey: [url], enabled: !!projectId, retry: false });
  // Reporting needs the role AND the job switched up to "report".
  const canReport = roleCanReport && data?.access === "report";

  const markDone = useMutation({
    mutationFn: (id: string) => apiRequest(`${url}/${id}/done`, "POST"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [url] });
      toast({ title: "Marked done — your builder will check it" });
    },
    onError: (e: any) => toast({ title: "Couldn't mark it done", description: e?.payload?.error || e?.message, variant: "destructive" }),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const items = data?.items ?? [];
  const toDo = items.filter((d) => d.canMarkDone);
  const open = items.filter((d) => !d.canMarkDone && d.stage !== "closed");
  const closed = items.filter((d) => d.stage === "closed");

  const row = (d: ClientDefect) => (
    <div key={d.id} className="px-4 py-3 border-b last:border-b-0 space-y-2" data-testid={`client-defect-${d.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground font-semibold flex items-center gap-1.5">
            {d.ref}
            {d.raisedByClient && <span className="font-normal">· You reported this</span>}
            {d.yours && <span className="font-normal">· Yours to fix</span>}
          </div>
          <div className="font-medium">{d.title}</div>
          {d.description && d.description !== d.title && (
            <p className="text-sm text-muted-foreground line-clamp-2">{d.description}</p>
          )}
          {d.location && (
            <div className="text-sm text-muted-foreground flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5" />
              {d.location}
            </div>
          )}
        </div>
        <div className="text-right text-sm shrink-0 space-y-1">
          <span className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ${STAGE_CLASS[d.stage]}`} data-testid={`client-defect-stage-${d.id}`}>
            {d.stageLabel}
          </span>
          {d.stage === "closed" && d.closedAt ? (
            <div className="text-xs text-muted-foreground">{format(new Date(d.closedAt), "d MMM yyyy")}</div>
          ) : d.dueDate ? (
            <div className={`text-xs ${d.overdue ? "text-[hsl(var(--coral))] font-semibold" : "text-muted-foreground"}`}>
              {d.overdue && <AlertTriangle className="inline h-3 w-3 mr-0.5 -mt-0.5" />}
              Due {format(new Date(d.dueDate), "d MMM")}
            </div>
          ) : null}
        </div>
      </div>
      {(d.before.length > 0 || d.after.length > 0) && (
        <div className="flex gap-2 overflow-x-auto">
          {d.before.map((u) => <img key={u} src={u} alt="Before" loading="lazy" className="h-20 w-20 rounded-md border object-cover" />)}
          {d.after.map((u) => <img key={u} src={u} alt="After" loading="lazy" className="h-20 w-20 rounded-md border-2 border-[hsl(var(--sage))] object-cover" />)}
        </div>
      )}
      {d.canMarkDone && canMarkDone && (
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={markDone.isPending}
          onClick={() => markDone.mutate(d.id)}
          data-testid={`client-defect-done-${d.id}`}
        >
          <CheckCircle2 className="h-4 w-4" /> Mark done
        </Button>
      )}
    </div>
  );

  return (
    <>
      <ClientListPage
        title="Defects"
        chips={[
          { label: `${data?.counts.open ?? 0} open` },
          ...(data?.counts.yoursToDo ? [{ label: `${data.counts.yoursToDo} for you to fix`, tone: "alert" as const }] : []),
        ]}
        controls={
          canReport ? (
            <Button size="sm" className="gap-1.5" onClick={() => setReporting(true)} data-testid="client-defect-report">
              <Plus className="h-4 w-4" /> Report an issue
            </Button>
          ) : undefined
        }
      >
        {error || items.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title="No defects to show"
            description={
              canReport
                ? "Spotted something that needs fixing? Report it and your builder will take a look."
                : "Defects your builder shares with you will show up here."
            }
            variant="inline"
            className="py-16"
          />
        ) : (
          <>
            {toDo.length > 0 && (
              <div>
                <div className="px-4 pt-3"><ClientGroupHeader title="For you to fix" /></div>
                {toDo.map(row)}
              </div>
            )}
            {open.length > 0 && (
              <div>
                <div className="px-4 pt-3"><ClientGroupHeader title="In progress" /></div>
                {open.map(row)}
              </div>
            )}
            {closed.length > 0 && (
              <div>
                <div className="px-4 pt-3"><ClientGroupHeader title="Closed" /></div>
                {closed.map(row)}
              </div>
            )}
          </>
        )}
      </ClientListPage>
      {canReport && projectId && (
        <ReportIssueDialog
          open={reporting}
          onOpenChange={setReporting}
          url={url}
        />
      )}
    </>
  );
}

function ReportIssueDialog({ open, onOpenChange, url }: { open: boolean; onOpenChange: (v: boolean) => void; url: string }) {
  const { toast } = useToast();
  const { uploadFile, isUploading } = useUpload();
  const fileRef = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  // A room from the builder's list; typing one instead clears it.
  const [locationId, setLocationId] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const { data: rooms = [] } = useQuery<Array<{ id: string; path: string }>>({
    queryKey: [`${url}/locations`],
    enabled: open,
    retry: false,
  });
  const showPicker = rooms.length > 0 && !typing;
  const [photos, setPhotos] = useState<Array<{ url: string; name: string; type?: string; preview: string }>>([]);
  // One request id per report, so a double tap or a retry can't make two.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (open) return;
    setDescription("");
    setLocation("");
    setLocationId(null);
    setTyping(false);
    setPhotos((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.preview));
      return [];
    });
    setRequestId(crypto.randomUUID());
  }, [open]);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const f of Array.from(files).slice(0, 10 - photos.length)) {
      const r = await uploadFile(f);
      if (r?.objectPath) {
        const added = { url: r.objectPath, name: f.name, type: f.type || undefined, preview: URL.createObjectURL(f) };
        setPhotos((prev) => [...prev, added]);
      } else {
        toast({ title: `Couldn't upload ${f.name}`, variant: "destructive" });
      }
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const submit = useMutation({
    mutationFn: () =>
      apiRequest(url, "POST", {
        description: description.trim(),
        // A picked room: the server fills in its full path.
        ...(showPicker && locationId ? { locationId } : { location: location.trim() || null }),
        photos: photos.map(({ url: u, name, type }) => ({ url: u, name, type })),
        clientRequestId: requestId,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [url] });
      toast({ title: "Thanks — your builder has been told" });
      onOpenChange(false);
    },
    onError: (e: any) => toast({ title: "Couldn't send it", description: e?.payload?.error || e?.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Report an issue</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="client-defect-description">What's wrong?</Label>
            <Textarea
              id="client-defect-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. The ensuite door sticks when it closes"
              data-testid="client-defect-description"
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="client-defect-location">Where is it?</Label>
              {rooms.length > 0 && (
                <button
                  type="button"
                  className="text-[11px] text-primary hover:underline"
                  onClick={() => {
                    setTyping(!typing);
                    setLocationId(null);
                    setLocation("");
                  }}
                  data-testid="client-defect-location-mode"
                >
                  {typing ? "Pick from the list" : "Not listed? Type it"}
                </button>
              )}
            </div>
            {showPicker ? (
              <SearchableSelect
                options={rooms.map((r) => ({ value: r.id, label: r.path }))}
                value={locationId ?? undefined}
                onValueChange={(v) => setLocationId(v || null)}
                placeholder="Pick a room"
                searchPlaceholder="Search rooms…"
                emptyMessage="No room by that name. Use “Not listed? Type it”."
                allowClear
                data-testid="client-defect-room"
              />
            ) : (
              <Input
                id="client-defect-location"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  // Typed before the room list arrived: keep their text, don't
                  // swap to the picker under them.
                  if (!typing && e.target.value) setTyping(true);
                }}
                placeholder="e.g. Ensuite"
                data-testid="client-defect-location"
              />
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Photos</Label>
            <div className="flex flex-wrap gap-2">
              {photos.map((p) => (
                <div key={p.url} className="relative">
                  <img src={p.preview} alt={p.name} className="h-16 w-16 rounded-md border object-cover" />
                  <button
                    type="button"
                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-foreground text-background flex items-center justify-center"
                    onClick={() => {
                      URL.revokeObjectURL(p.preview);
                      setPhotos((prev) => prev.filter((x) => x.url !== p.url));
                    }}
                    aria-label={`Remove ${p.name}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {photos.length < 10 && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={isUploading}
                  className="h-16 w-16 rounded-md border border-dashed flex flex-col items-center justify-center gap-0.5 text-[10px] text-muted-foreground hover-elevate"
                  data-testid="client-defect-add-photo"
                >
                  {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                  {isUploading ? "Uploading" : "Add"}
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => onFiles(e.target.files)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={!description.trim() || isUploading || submit.isPending}
            onClick={() => submit.mutate()}
            data-testid="client-defect-submit"
          >
            {submit.isPending ? "Sending…" : "Send to builder"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
