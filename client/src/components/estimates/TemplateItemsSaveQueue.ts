/**
 * The estimate items template's save queue (round 9). Pure — no React, no
 * fetch — so it is tested with `npx tsx`.
 *
 * A template saves by rewriting its whole `templateData` blob. The model the
 * page already had was right: show the edit at once (optimistic cache write),
 * keep only the LATEST blob (each blob is the complete state, so skipping the
 * stale ones between loses nothing), and send one at a time, in order.
 *
 * What this fixes:
 *  - A failed PATCH used to drop the pending blob, throwing away every edit
 *    made while that request was in flight. Now the newest blob is kept: an
 *    edit made during the failed request supersedes it; otherwise the failed
 *    blob is put back. One automatic retry, then it waits in "failed" — the
 *    page shows "Not saved · Retry" — until Retry or the next edit.
 *  - "Saved" is only ever implied by a server confirmation: push() resolves
 *    true only when the queue drained with the last blob confirmed.
 *  - While anything is unsent or failed, closing the tab warns (beforeunload).
 *    The queue lives per template in a module registry, so in-app navigation
 *    neither drops it nor forgets it: the loop keeps going after the page
 *    unmounts, and coming back finds the same queue and state.
 */

export type TemplateSaveStatus = "idle" | "saving" | "retrying" | "failed";

export interface TemplateSaveQueueOptions<T> {
  /** One PATCH. Rejects on failure. */
  send: (blob: T) => Promise<unknown>;
  /** The server confirmed this blob. */
  onSent?: (blob: T) => void;
  /** First failure of a run: the queue will retry once by itself. */
  onRetrying?: () => void;
  /** The automatic retry failed too: the edits are kept, waiting for Retry. */
  onGaveUp?: () => void;
  /** The queue drained: everything is on the server. */
  onDrained?: () => void;
  retryDelayMs?: number;
  /** Injected for tests. */
  wait?: (ms: number) => Promise<void>;
  /** Injected for tests; defaults to `window` when there is one. */
  unloadTarget?: { addEventListener: (t: string, h: any) => void; removeEventListener: (t: string, h: any) => void } | null;
}

export const SAVE_RETRY_DELAY_MS = 2000;

export class TemplateItemsSaveQueue<T> {
  private pending: T | null = null;
  private running: Promise<void> | null = null;
  private status: TemplateSaveStatus = "idle";
  private listeners = new Set<() => void>();
  private waiters: Array<(ok: boolean) => void> = [];
  private guarding = false;

  constructor(private opts: TemplateSaveQueueOptions<T>) {}

  /** The newest complete blob, sent after whatever is in flight. Resolves true once the server has it. */
  push(blob: T): Promise<boolean> {
    this.pending = blob;
    const done = new Promise<boolean>((resolve) => this.waiters.push(resolve));
    this.start();
    return done;
  }

  /** Send the kept edits again (the "Retry" button / toast action). */
  retry(): Promise<boolean> {
    if (this.pending === null) return Promise.resolve(this.status !== "failed");
    const done = new Promise<boolean>((resolve) => this.waiters.push(resolve));
    this.start();
    return done;
  }

  getStatus(): TemplateSaveStatus {
    return this.status;
  }

  /** Anything not yet confirmed by the server: queued, in flight, or failed. */
  hasUnsaved(): boolean {
    return this.pending !== null || this.running !== null || this.status !== "idle";
  }

  /** The blob waiting to go (kept after a failure). */
  peekPending(): T | null {
    return this.pending;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /** The promise of the run in flight, if any. */
  whenIdle(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  private start() {
    if (this.running) return;
    this.running = this.loop();
    this.syncUnloadGuard();
  }

  private set(status: TemplateSaveStatus) {
    this.status = status;
    this.syncUnloadGuard();
    this.listeners.forEach((fn) => fn());
  }

  private settle(ok: boolean) {
    const ws = this.waiters;
    this.waiters = [];
    ws.forEach((w) => w(ok));
  }

  private async loop(): Promise<void> {
    const wait = this.opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let failures = 0;
    while (this.pending !== null) {
      const blob = this.pending;
      this.pending = null;
      this.set(failures > 0 ? "retrying" : "saving");
      try {
        await this.opts.send(blob);
        failures = 0;
        this.opts.onSent?.(blob);
      } catch {
        // Keep the NEWEST blob: an edit made while this request was in flight
        // already holds the complete state; otherwise this one goes back.
        if (this.pending === null) this.pending = blob;
        failures += 1;
        if (failures === 1) {
          this.set("retrying");
          this.opts.onRetrying?.();
          await wait(this.opts.retryDelayMs ?? SAVE_RETRY_DELAY_MS);
          continue;
        }
        this.running = null;
        this.set("failed");
        this.opts.onGaveUp?.();
        this.settle(false);
        return;
      }
    }
    this.running = null;
    this.set("idle");
    this.opts.onDrained?.();
    this.settle(true);
  }

  // ── Closing the tab with edits not on the server warns ──
  private readonly onBeforeUnload = (e: { preventDefault: () => void; returnValue?: unknown }) => {
    if (!this.hasUnsaved()) return;
    e.preventDefault();
    // Chrome wants returnValue set; the text itself is never shown.
    e.returnValue = "";
  };

  private syncUnloadGuard() {
    const target = this.opts.unloadTarget !== undefined
      ? this.opts.unloadTarget
      : typeof window !== "undefined" ? window : null;
    if (!target) return;
    const want = this.hasUnsaved();
    if (want && !this.guarding) {
      target.addEventListener("beforeunload", this.onBeforeUnload);
      this.guarding = true;
    } else if (!want && this.guarding) {
      target.removeEventListener("beforeunload", this.onBeforeUnload);
      this.guarding = false;
    }
  }
}

/**
 * One queue per template for the life of the tab, so leaving the page and
 * coming back finds the same queue — still sending, or still holding the
 * edits that failed.
 */
const registry = new Map<string, TemplateItemsSaveQueue<any>>();

export function templateSaveQueue<T>(key: string, make: () => TemplateSaveQueueOptions<T>): TemplateItemsSaveQueue<T> {
  let q = registry.get(key) as TemplateItemsSaveQueue<T> | undefined;
  if (!q) {
    q = new TemplateItemsSaveQueue<T>(make());
    registry.set(key, q);
  }
  return q;
}
