import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send, Loader2, FileText, X, Eye } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { BouncedAddressWarning } from "@/components/email-log/BouncedAddressWarning";
import { attendeeContactId, attendeeName, attendeeUserId, type MinuteAttendee } from "@shared/minuteAttendees";
import type { MinutePdfModel } from "./MinutePdfDocument";

type Recipient = { name: string; address: string; why: string };

const looksValid = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

/**
 * Send the minutes to the client and attendees, PDF attached.
 *
 * Nothing goes out unreviewed: the dialog pre-fills everyone on the job who
 * has an address on file (the project's client, then the attendees), each one
 * can be unticked, more can be typed, and the PDF can be previewed first.
 */
export function SendMinuteDialog({ open, onOpenChange, minuteId, attendees, clientContactId, buildModel, fileName }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  minuteId: string;
  attendees: MinuteAttendee[];
  clientContactId?: string | null;
  buildModel: () => MinutePdfModel;
  fileName: string;
}) {
  const { toast } = useToast();
  const { data: contacts = [] } = useQuery<Array<{ id: string; name: string; email?: string | null }>>({ queryKey: ["/api/contacts"], enabled: open });
  const { data: users = [] } = useQuery<Array<{ id: string; email?: string | null; firstName?: string | null; lastName?: string | null }>>({
    queryKey: ["/api/users/assignable", "none"],
    queryFn: async () => {
      const res = await fetch("/api/users/assignable", { credentials: "include" });
      return res.ok ? res.json() : [];
    },
    enabled: open,
  });

  const suggested = useMemo<Recipient[]>(() => {
    const out: Recipient[] = [];
    const push = (r: Recipient) => {
      if (r.address && looksValid(r.address) && !out.some((o) => o.address.toLowerCase() === r.address.toLowerCase())) out.push(r);
    };
    if (clientContactId) {
      const c = contacts.find((x) => x.id === clientContactId);
      if (c?.email) push({ name: c.name, address: c.email, why: "Client" });
    }
    for (const a of attendees) {
      const cid = attendeeContactId(a);
      const uid = attendeeUserId(a);
      const address = cid ? contacts.find((c) => c.id === cid)?.email : uid ? users.find((u) => u.id === uid)?.email : null;
      if (address) push({ name: attendeeName(a), address, why: "Attendee" });
    }
    return out;
  }, [contacts, users, attendees, clientContactId]);

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [extra, setExtra] = useState("");
  const [model, setModel] = useState<MinutePdfModel | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attach, setAttach] = useState(true);
  const [sending, setSending] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (!open) return;
    const m = buildModel();
    setModel(m);
    setSubject(`Minutes — ${m.title}${m.projectName ? ` (${m.projectName})` : ""}`);
    setBody(`Hi all,\n\nPlease find attached the minutes from ${m.title}, ${m.dateTime}.\n\nAny corrections, just reply to this email.\n\nKind regards`);
    setExtra("");
    setAttach(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Tick everyone suggested once they've loaded.
  useEffect(() => { if (open) setPicked(new Set(suggested.map((r) => r.address))); }, [open, suggested]);

  const typed = extra.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  const badTyped = typed.filter((e) => !looksValid(e));
  const to = Array.from(new Set([...suggested.filter((r) => picked.has(r.address)).map((r) => r.address), ...typed.filter(looksValid)]));

  const makePdf = async () => {
    const { renderMinutePdf, blobToBase64 } = await import("./renderMinutePdf");
    const blob = await renderMinutePdf(model ?? buildModel());
    return { blob, base64: await blobToBase64(blob) };
  };

  const preview = async () => {
    setPreviewing(true);
    try {
      const { renderMinutePdf } = await import("./renderMinutePdf");
      const blob = await renderMinutePdf(model ?? buildModel());
      window.open(URL.createObjectURL(blob), "_blank", "noopener");
    } catch (e: any) {
      toast({ title: "Could not build the PDF", description: e?.message, variant: "destructive" });
    } finally {
      setPreviewing(false);
    }
  };

  const send = async () => {
    if (!to.length || badTyped.length) return;
    setSending(true);
    try {
      const pdfBase64 = attach ? (await makePdf()).base64 : undefined;
      await apiRequest(`/api/minutes/${minuteId}/send`, "POST", { to, subject, body, pdfBase64, pdfFilename: fileName });
      toast({ title: "Minutes sent", description: `Sent to ${to.length} ${to.length === 1 ? "person" : "people"}.` });
      onOpenChange(false);
    } catch (e: any) {
      toast({ title: "Could not send", description: e?.message, variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" data-testid="dialog-send-minutes">
        <DialogHeader>
          <DialogTitle>Email minutes</DialogTitle>
          <DialogDescription>Check who it goes to and what it says. Nothing is sent until you press Send.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div>
            <Label className="text-xs text-muted-foreground">To</Label>
            {suggested.length > 0 ? (
              <div className="mt-1 rounded-md border divide-y max-h-[180px] overflow-y-auto">
                {suggested.map((r) => (
                  <label key={r.address} className="flex items-center gap-2 px-2.5 py-1.5 text-sm cursor-pointer" data-testid="send-recipient">
                    <Checkbox
                      checked={picked.has(r.address)}
                      onCheckedChange={(v) => setPicked((prev) => { const n = new Set(prev); if (v === true) n.add(r.address); else n.delete(r.address); return n; })}
                    />
                    <span className="flex-1 min-w-0 truncate">{r.name} <span className="text-muted-foreground">· {r.address}</span></span>
                    <span className="text-[11px] text-muted-foreground">{r.why}</span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">No client or attendee has an address on file — type one below.</p>
            )}
            <Input
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              placeholder="Add more addresses, separated by commas"
              className="mt-1.5"
              data-testid="input-send-extra"
            />
            {badTyped.length > 0 && <p className="text-[11px] text-destructive mt-1">Not a valid address: {badTyped.join(", ")}</p>}
            <BouncedAddressWarning emails={to} onUseSuggestion={(bad, fix) => setExtra(extra.replace(bad, fix))} className="mt-2" />
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Subject</Label>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-1" data-testid="input-send-subject" />
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Message</Label>
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} className="mt-1" data-testid="input-send-body" />
          </div>
          <div className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
            <Checkbox checked={attach} onCheckedChange={(v) => setAttach(v === true)} id="minutes-attach-pdf" />
            <FileText className="h-3.5 w-3.5 text-muted-foreground" />
            <label htmlFor="minutes-attach-pdf" className="flex-1 min-w-0 truncate text-sm">{fileName}</label>
            <button type="button" onClick={preview} disabled={previewing} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" data-testid="button-preview-pdf">
              {previewing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}Preview
            </button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={sending}>
            <X className="w-4 h-4 mr-1" />Cancel
          </Button>
          <Button onClick={send} disabled={!to.length || badTyped.length > 0 || sending} data-testid="button-confirm-send">
            {sending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Send className="w-4 h-4 mr-1" />}
            {sending ? "Sending…" : `Send to ${to.length || ""} ${to.length === 1 ? "person" : "people"}`.replace("  ", " ")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
