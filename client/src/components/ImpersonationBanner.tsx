import { useEffect, useMemo, useState } from "react";
import { Eye, Loader2, LogOut } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

export type ImpersonationInfo = {
  staffName: string;
  clientName: string;
  contactId: string | null;
  startedAt: string;
  expiresAt: string;
  /** Time left by the server's clock when /api/auth/user answered. */
  remainingMs: number;
  returnTo: string;
};

/** The frame colour, shared with the outline App.tsx draws round the app. */
export const VIEW_AS_CLIENT_COLOUR = "hsl(var(--amber))";
// Fixed ink rather than --foreground, which turns light in dark mode and
// would vanish on the amber.
const INK = "#2C2825";

export function impersonationOf(user: unknown): ImpersonationInfo | null {
  return ((user as any)?.impersonation as ImpersonationInfo | null | undefined) ?? null;
}

export function useImpersonation(): ImpersonationInfo | null {
  const { user } = useAuth();
  return impersonationOf(user);
}

/**
 * Every Morada tab in a browser shares one sign-in, so starting or leaving
 * "view as client" changes ALL of them. Tell the other tabs, so none of them
 * sits on screens it loaded as someone else.
 */
const CHANNEL = "morada-view-as-client";
// A message also reaches listeners in the tab that sent it; that tab is
// already navigating, so it must ignore its own.
const THIS_TAB = Math.random().toString(36).slice(2);

export function announceViewAsClientChange() {
  try {
    const ch = new BroadcastChannel(CHANNEL);
    ch.postMessage({ from: THIS_TAB });
    ch.close();
  } catch {
    // Older browsers: the other tabs catch up on their next reload.
  }
}

function useReloadWhenAnotherTabSwitches() {
  useEffect(() => {
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = (e) => {
        if ((e.data as any)?.from !== THIS_TAB) window.location.reload();
      };
    } catch {
      ch = null;
    }
    return () => ch?.close();
  }, []);
}

const TITLE_PREFIX = "Client view — ";

/** Keep "Client view — " at the front of the tab title, whatever a page sets. */
function useTitlePrefix(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const apply = () => {
      if (!document.title.startsWith(TITLE_PREFIX)) document.title = TITLE_PREFIX + document.title;
    };
    apply();
    const titleEl = document.querySelector("title");
    const observer = titleEl ? new MutationObserver(apply) : null;
    if (titleEl && observer) observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => {
      observer?.disconnect();
      if (document.title.startsWith(TITLE_PREFIX)) document.title = document.title.slice(TITLE_PREFIX.length);
    };
  }, [active]);
}

/**
 * The view ends on its own after 30 minutes. The SERVER enforces that (on
 * the next request after the deadline it puts the staff session back); this
 * only shows the time left and takes the page back to the contact when it
 * runs out — on its timer, or straight away when a sleeping tab wakes up.
 * Returns whole minutes left, or null when not viewing as a client.
 */
function useTimeout(info: ImpersonationInfo | null): number | null {
  // The deadline by THIS browser's clock, worked out from the server's
  // remaining time, so a wrong laptop clock doesn't move it. Two seconds
  // late on purpose: arriving a hair early would find the server still in
  // client mode and bounce back here.
  const deadline = useMemo(
    () => (info ? Date.now() + Math.max(0, info.remainingMs ?? 0) + 2_000 : null),
    [info?.startedAt, info?.remainingMs],
  );
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === null || !info) return;
    const goBack = () => {
      // Other tabs still drawn as the client must reload too, before they
      // fetch anything once this reload has put the staff session back.
      announceViewAsClientChange();
      window.location.assign(info.returnTo || "/");
    };
    const checkNow = () => {
      setNow(Date.now());
      if (Date.now() >= deadline) goBack();
    };
    const timer = window.setTimeout(goBack, Math.max(0, deadline - Date.now()));
    const tick = window.setInterval(checkNow, 15_000);
    document.addEventListener("visibilitychange", checkNow);
    window.addEventListener("focus", checkNow);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", checkNow);
      window.removeEventListener("focus", checkNow);
    };
  }, [deadline, info?.returnTo]);

  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - now) / 60_000));
}

/**
 * The bar across the top of every page while a staff admin is viewing the
 * portal as a client. The server swapped the session to the client and
 * refuses every write; Exit is the way back to the staff view.
 */
export function ImpersonationBanner() {
  const info = useImpersonation();
  const { toast } = useToast();
  const [exiting, setExiting] = useState(false);
  useReloadWhenAnotherTabSwitches();
  useTitlePrefix(!!info);
  const minutesLeft = useTimeout(info);
  if (!info) return null;

  const exit = async () => {
    setExiting(true);
    try {
      const res: any = await apiRequest("/api/impersonation/exit", "POST");
      announceViewAsClientChange();
      // Full reload: every cached query was fetched as the client.
      window.location.assign(res?.returnTo || info.returnTo || "/");
    } catch (error: any) {
      setExiting(false);
      toast({ variant: "destructive", title: "Couldn't exit", description: error?.message || "Try logging out instead." });
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="-mx-2 mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5"
      style={{ background: VIEW_AS_CLIENT_COLOUR, color: INK }}
      data-testid="banner-view-as-client"
    >
      <div className="flex min-w-0 items-center gap-3">
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
          style={{ background: "rgba(44,40,37,0.12)" }}
        >
          <Eye className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <p className="text-base font-semibold leading-tight">
            Client portal — viewing as {info.clientName}
          </p>
          <p className="text-sm leading-tight opacity-80">
            This is exactly what they see. Read-only: nothing you do here is saved.
            {minutesLeft !== null && (
              <span data-testid="text-view-as-client-time-left">
                {" "}Ends automatically in{" "}
                {minutesLeft <= 1 ? "under a minute" : `${minutesLeft} min`}.
              </span>
            )}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={exit}
        disabled={exiting}
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md px-4 text-sm font-semibold text-white disabled:opacity-70"
        style={{ background: INK }}
        data-testid="button-exit-view-as-client"
      >
        {exiting ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
        Exit client view
      </button>
    </div>
  );
}
