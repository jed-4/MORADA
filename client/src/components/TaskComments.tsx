/**
 * A task's comments with the one box to write them in, and under that its
 * history, closed until it's asked for.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, ChevronRight, History, MoreHorizontal, Pencil, SendHorizontal, Trash2, X } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { InitialsAvatar } from "@/components/morada-data-table/bits";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { auDateTime } from "@shared/auDate";
import { taskActivityText } from "@shared/taskActivityText";
import type { TaskComment, TaskActivity } from "@shared/schema";

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

interface TaskCommentsProps {
  taskId: string;
  users: any[];
  currentUserId?: string;
}

const MENTION_MARKUP = /@\[([^\]]+)\]\(userId:([^)]+)\)/g;

function getUserDisplayName(user: any): string {
  if (!user) return "Unknown";
  const name = `${user.firstName || ""} ${user.lastName || ""}`.trim();
  return name || user.email || "Unknown";
}

// Turn stored @[Name](userId:x) markup into highlighted, readable text.
function renderContent(content: string) {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  MENTION_MARKUP.lastIndex = 0;
  let key = 0;
  while ((match = MENTION_MARKUP.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push(content.slice(lastIndex, match.index));
    }
    parts.push(
      <span
        key={`m-${key++}`}
        className="inline-flex items-center px-1 rounded text-sm font-medium bg-muted/60 text-foreground"
      >
        @{match[1]}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    parts.push(content.slice(lastIndex));
  }
  return parts;
}

interface MentionState {
  active: boolean;
  query: string;
  start: number;
}

function useMentionComposer(users: any[]) {
  const [value, setValue] = useState("");
  const [mention, setMention] = useState<MentionState>({ active: false, query: "", start: -1 });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const filtered = useMemo(() => {
    if (!mention.active) return [];
    const q = mention.query.toLowerCase();
    return users
      .filter((u) => getUserDisplayName(u).toLowerCase().includes(q))
      .slice(0, 6);
  }, [mention, users]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    setValue(text);
    const cursor = e.target.selectionStart ?? text.length;
    const upToCursor = text.slice(0, cursor);
    const atMatch = upToCursor.match(/(?:^|\s)@([\w'-]*)$/);
    if (atMatch) {
      setMention({
        active: true,
        query: atMatch[1] || "",
        start: cursor - (atMatch[1]?.length || 0) - 1,
      });
    } else {
      setMention({ active: false, query: "", start: -1 });
    }
  };

  const selectUser = (user: any) => {
    const name = getUserDisplayName(user);
    const before = value.slice(0, mention.start);
    const cursor = textareaRef.current?.selectionStart ?? value.length;
    const after = value.slice(cursor);
    // Store markup inline so the server can extract mentions.
    const inserted = `@[${name}](userId:${user.id}) `;
    const next = `${before}${inserted}${after}`;
    setValue(next);
    setMention({ active: false, query: "", start: -1 });
    requestAnimationFrame(() => {
      const pos = (before + inserted).length;
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(pos, pos);
    });
  };

  const reset = () => {
    setValue("");
    setMention({ active: false, query: "", start: -1 });
  };

  return { value, setValue, mention, filtered, handleChange, selectUser, reset, textareaRef };
}

export default function TaskComments({ taskId, users, currentUserId }: TaskCommentsProps) {
  const { toast } = useToast();
  const { status: statusOptions } = useTaskFieldOptions();
  const composer = useMentionComposer(users);

  useEffect(() => {
    autoResizeTextarea(composer.textareaRef.current);
  }, [composer.value, composer.textareaRef]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  /** Closed every time a task opens. */
  const [showActivity, setShowActivity] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);

  const { data: comments = [], isLoading } = useQuery<TaskComment[]>({
    queryKey: ["/api/tasks", taskId, "comments"],
    enabled: !!taskId,
    staleTime: 0,
  });

  const { data: activity = [] } = useQuery<TaskActivity[]>({
    queryKey: ["/api/tasks", taskId, "activity"],
    enabled: !!taskId,
    staleTime: 0,
  });

  const thread = useMemo(() => {
    const at = (x: { createdAt: Date | string }) => new Date(x.createdAt).getTime();
    return {
      comments: [...comments].sort((a, b) => at(a) - at(b)),
      activity: [...activity].sort((a, b) => at(b) - at(a)),
    };
  }, [comments, activity]);
  const me = users.find((u) => u.id === currentUserId);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/tasks", taskId, "comments"] });

  const createMutation = useMutation({
    mutationFn: async (content: string) =>
      apiRequest("/api/task-comments", "POST", { taskId, content }),
    onSuccess: () => {
      composer.reset();
      invalidate();
    },
    onError: () =>
      toast({ title: "Couldn't post comment", description: "Please try again.", variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, content }: { id: string; content: string }) =>
      apiRequest(`/api/task-comments/${id}`, "PATCH", { content }),
    onSuccess: () => {
      setEditingId(null);
      setEditValue("");
      invalidate();
    },
    onError: () =>
      toast({ title: "Couldn't save changes", description: "Please try again.", variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/api/task-comments/${id}`, "DELETE"),
    onSuccess: invalidate,
    onError: () =>
      toast({ title: "Couldn't delete comment", description: "Please try again.", variant: "destructive" }),
  });

  const handleSubmit = () => {
    const content = composer.value.trim();
    if (!content) return;
    createMutation.mutate(content);
  };

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-medium text-muted-foreground">
        Comments {comments.length > 0 && <span className="ml-1 font-normal tabular-nums" data-testid="text-comment-count">{comments.length}</span>}
      </h3>

      {isLoading && <p className="text-[13px] text-muted-foreground">Loading comments…</p>}
      {thread.comments.map((comment) => {
        const isOwn = !!currentUserId && comment.createdById === currentUserId;
        const isEditing = editingId === comment.id;
        return (
          <div key={comment.id} className="group/comment flex gap-2.5" data-testid={`comment-${comment.id}`}>
            <InitialsAvatar name={comment.createdByName || "?"} size={26} neutral />
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-2 min-h-5">
                <span className="text-[13px] font-semibold truncate">{comment.createdByName}</span>
                <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                  {auDateTime(comment.createdAt)}{comment.editedAt ? " (edited)" : ""}
                </span>
                {isOwn && !isEditing && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="ml-auto self-start h-5 w-6 flex items-center justify-center rounded text-muted-foreground opacity-0 group-hover/comment:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100 hover:bg-black/5"
                        aria-label="Comment actions"
                        data-testid={`button-comment-menu-${comment.id}`}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() => {
                          setEditingId(comment.id);
                          setEditValue(comment.content);
                        }}
                        data-testid={`button-edit-comment-${comment.id}`}
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setConfirmAction({
                          title: "Delete this comment?",
                          description: "This cannot be undone.",
                          confirmLabel: "Delete",
                          destructive: true,
                          run: () => deleteMutation.mutate(comment.id),
                        })}
                        className="text-destructive focus:text-destructive"
                        data-testid={`button-delete-comment-${comment.id}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>

              {isEditing ? (
                <div className="space-y-2 pt-1">
                  <Textarea
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    rows={2}
                    className="text-sm"
                    data-testid={`textarea-edit-comment-${comment.id}`}
                  />
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        editValue.trim() &&
                        updateMutation.mutate({ id: comment.id, content: editValue.trim() })
                      }
                      disabled={updateMutation.isPending}
                      data-testid={`button-save-comment-${comment.id}`}
                    >
                      <Check className="h-3.5 w-3.5" /> Save
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditingId(null);
                        setEditValue("");
                      }}
                    >
                      <X className="h-3.5 w-3.5" /> Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="text-[13px] leading-[1.45] whitespace-pre-wrap break-words">
                  {renderContent(comment.content)}
                </div>
              )}
            </div>
          </div>
        );
      })}

      {/* The one place to write a comment */}
      <div className="relative flex items-end gap-2.5 rounded-lg border border-border bg-card p-2 focus-within:border-primary/50">
        <span className="self-start pt-0.5"><InitialsAvatar name={me ? getUserDisplayName(me) : "Me"} size={24} neutral /></span>
        <Textarea
          ref={composer.textareaRef}
          value={composer.value}
          onChange={(e) => {
            composer.handleChange(e);
            autoResizeTextarea(e.target);
          }}
          placeholder="Add a comment… use @ to mention"
          aria-label="Add a comment"
          rows={1}
          className="flex-1 min-w-0 min-h-7 max-h-40 resize-none overflow-y-auto border-0 bg-transparent px-0 py-1 text-base md:text-[13px] shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
          data-testid="textarea-new-comment"
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              handleSubmit();
            }
          }}
        />
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!composer.value.trim() || createMutation.isPending}
          aria-label="Post comment"
          className="h-7 w-7 flex-shrink-0 flex items-center justify-center rounded-md bg-muted text-muted-foreground enabled:bg-primary enabled:text-primary-foreground"
          data-testid="button-post-comment"
        >
          <SendHorizontal className="h-3.5 w-3.5" />
        </button>
        {composer.mention.active && composer.filtered.length > 0 && (
          <div className="absolute z-50 bottom-full mb-1 left-0 w-64 max-h-56 overflow-y-auto rounded-md border bg-popover shadow-md">
            {composer.filtered.map((user) => (
              <button
                key={user.id}
                type="button"
                className="flex items-center gap-2 w-full px-2 py-1.5 text-left text-sm hover-elevate"
                onClick={() => composer.selectUser(user)}
                data-testid={`mention-option-${user.id}`}
              >
                <InitialsAvatar name={getUserDisplayName(user)} size={22} neutral />
                <span>{getUserDisplayName(user)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-border pt-3 !mt-5">
        <button
          type="button"
          onClick={() => setShowActivity((v) => !v)}
          aria-expanded={showActivity}
          className="flex items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          data-testid="button-toggle-activity"
        >
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", showActivity && "rotate-90")} />
          <History className="h-3.5 w-3.5" />
          <span>Activity &amp; history <span className="font-normal tabular-nums">({activity.length})</span></span>
        </button>
        {showActivity && (
          <ul className="pt-3 pl-[22px] space-y-2" data-testid="list-activity">
            {thread.activity.map((a) => (
              <li key={a.id} className="text-xs text-muted-foreground leading-snug" data-testid={`activity-${a.id}`}>
                <span className="font-medium text-foreground/80">{a.actorName}</span> {taskActivityText(a, statusOptions)}
                <span className="whitespace-nowrap"> · {auDateTime(a.createdAt)}</span>
              </li>
            ))}
            {thread.activity.length === 0 && <li className="text-xs text-muted-foreground">Nothing yet.</li>}
          </ul>
        )}
      </div>
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
        title={confirmAction?.title ?? ""}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? "Confirm"}
        destructive={confirmAction?.destructive}
        onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
      />
    </div>
  );
}
