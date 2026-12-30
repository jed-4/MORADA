import { Lock } from "lucide-react";
import { childrenOf, type TreePage } from "./knowledge";

/** The pages directly inside `parentId`, as rows to open. */
export function PageList({ pages, parentId, onOpen }: { pages: TreePage[]; parentId: string | null; onOpen: (id: string) => void }) {
  return (
    <div className="divide-y divide-border border-y border-border">
      {childrenOf(pages, parentId).map((p) => (
        <button
          key={p.id}
          type="button"
          onClick={() => onOpen(p.id)}
          className="flex w-full items-baseline gap-4 px-1 py-3 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
        >
          <span className="flex-shrink-0 text-sm font-medium">{p.title}</span>
          <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
            {childrenOf(pages, p.id).map((k) => k.title).join(", ")}
          </span>
          {p.restricted && <Lock className="h-3 w-3 flex-shrink-0 self-center text-muted-foreground" aria-label="Private page" />}
        </button>
      ))}
    </div>
  );
}
