import { lazy, Suspense, type ComponentProps } from "react";
import { AlertCircle } from "lucide-react";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { htmlToPlainText, toEditorHtml } from "@shared/notePreview";

const NotionEditor = lazy(() => import("@/components/NotionEditor"));

type Props = ComponentProps<typeof NotionEditor> & {
  /** The record being edited: resets the boundary when you open another one. */
  recordId: string;
  /** Sent with crash reports, e.g. "editor:minute". */
  context: string;
};

/**
 * The rich-text editor as minutes and notes use it: loaded lazily, and inside
 * its own error boundary, so a record the editor can't open shows its text and
 * a short message instead of taking down the whole page.
 */
export function SafeNotionEditor({ recordId, context, ...editorProps }: Props) {
  const text = htmlToPlainText(toEditorHtml(editorProps.content ?? ""));
  return (
    <ErrorBoundary
      context={context}
      resetKeys={[recordId]}
      fallback={
        <div className="space-y-3" data-testid="editor-fallback">
          <div className="flex items-start gap-2 rounded-md border border-[hsl(var(--coral))]/40 bg-[hsl(var(--coral-light))] px-3 py-2 text-[13px] text-foreground dark:bg-[hsl(11_30%_16%)]">
            <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0 text-[hsl(var(--coral))]" />
            <span>
              This text couldn't be opened for editing. It's shown below as plain text, and nothing has been changed.
              Reload the page to try again.
            </span>
          </div>
          <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-foreground">{text || "No text yet."}</div>
        </div>
      }
    >
      <Suspense fallback={<div className="h-40 rounded bg-muted/40 animate-pulse" />}>
        <NotionEditor key={recordId} {...editorProps} />
      </Suspense>
    </ErrorBoundary>
  );
}
