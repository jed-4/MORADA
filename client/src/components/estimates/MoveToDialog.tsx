/**
 * "Move to…" (revamp PR 2): pick a destination group from a searchable tree.
 * Destinations the move rules refuse (into itself, deeper than 3 levels) are
 * shown disabled with the reason, using the same validateMove as the server.
 */
import { useMemo, useState } from "react";
import { CornerDownRight, Folder, FolderTree } from "lucide-react";
import { DialogTitle } from "@/components/ui/dialog";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  containerSiblings,
  groupDepth,
  validateMove,
  type TreeGroup,
  type TreeItemType,
  type TreeLine,
} from "@shared/estimateTree";

type NamedGroup = TreeGroup & { name: string };

export interface MoveToDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: { id: string; type: TreeItemType; name: string } | null;
  groups: NamedGroup[];
  lines: TreeLine[];
  onPick: (parentId: string | null) => void;
}

export function MoveToDialog({ open, onOpenChange, subject, groups, lines, onPick }: MoveToDialogProps) {
  const [query, setQuery] = useState("");

  // Depth-first, in on-screen order.
  const flat = useMemo(() => {
    const out: Array<{ g: NamedGroup; depth: number }> = [];
    const walk = (parentId: string | null, seen: Set<string>) => {
      for (const g of containerSiblings(groups, "group", parentId) as NamedGroup[]) {
        if (seen.has(g.id)) continue;
        seen.add(g.id);
        out.push({ g, depth: groupDepth(groups, g.id) });
        walk(g.id, seen);
      }
    };
    walk(null, new Set());
    return out;
  }, [groups]);

  if (!subject) return null;
  const currentParent =
    subject.type === "group"
      ? groups.find((g) => g.id === subject.id)?.parentGroupId ?? null
      : lines.find((l) => l.id === subject.id)?.groupId ?? null;

  const verdict = (parentId: string | null) =>
    validateMove({ groups, lines }, { itemId: subject.id, itemType: subject.type, newParentId: parentId });

  const pick = (parentId: string | null) => {
    onPick(parentId);
    onOpenChange(false);
    setQuery("");
  };

  const q = query.trim().toLowerCase();
  const shown = q ? flat.filter(({ g }) => g.name.toLowerCase().includes(q)) : flat;
  const topLevelLabel = subject.type === "group" ? "Top level" : "Ungrouped";

  return (
    <CommandDialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setQuery(""); }}>
      <DialogTitle className="sr-only">Move {subject?.name ?? "item"} to</DialogTitle>
      <CommandInput
        placeholder={`Move “${subject.name}” to…`}
        value={query}
        onValueChange={setQuery}
        data-testid="input-move-to-search"
      />
      <CommandList className="max-h-[360px]">
        <CommandEmpty>No group matches.</CommandEmpty>
        {!q && (
          <CommandGroup>
            <CommandItem
              value="__top__"
              disabled={currentParent === null || !verdict(null).ok}
              onSelect={() => pick(null)}
              data-testid="move-to-top-level"
            >
              <FolderTree className="h-4 w-4 mr-2 text-muted-foreground" />
              {topLevelLabel}
              {currentParent === null && <span className="ml-auto text-xs text-muted-foreground">Here now</span>}
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup heading="Groups">
          {shown.map(({ g, depth }) => {
            const v = verdict(g.id);
            const here = g.id === currentParent;
            const self = subject.type === "group" && g.id === subject.id;
            return (
              <CommandItem
                key={g.id}
                value={`${g.name} ${g.id}`}
                disabled={here || self || !v.ok}
                onSelect={() => pick(g.id)}
                data-testid={`move-to-${g.id}`}
              >
                <span style={{ paddingLeft: q ? 0 : (depth - 1) * 16 }} className="flex items-center min-w-0">
                  {depth > 1 && !q ? (
                    <CornerDownRight className="h-3.5 w-3.5 mr-1.5 text-muted-foreground flex-shrink-0" />
                  ) : (
                    <Folder className="h-4 w-4 mr-2 text-muted-foreground flex-shrink-0" />
                  )}
                  <span className="truncate">{g.name}</span>
                </span>
                <span className="ml-auto pl-3 text-xs text-muted-foreground whitespace-nowrap">
                  {here ? "Here now" : self ? "" : v.ok ? "" : v.message}
                </span>
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
