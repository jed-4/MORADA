import { useTaskPeople } from "@/hooks/useTaskPeople";
import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { usePermission } from "@/hooks/use-permission";
import { useIsMobile } from "@/hooks/use-mobile";
import { useState, useEffect, useRef } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import TaskComments from "@/components/TaskComments";
import { type Task, type Project, type Reminder } from "@shared/schema";
import { MINUTE_ACTION_REFERENCE } from "@shared/minuteActionItems";
import { z } from "zod";
import { cn } from "@/lib/utils";
import { auDate, auDateTime, dayKey } from "@shared/auDate";
import { cachedAssigneeNameById, personName } from "@shared/taskAssignees";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import { InitialsAvatar, TonePill } from "@/components/morada-data-table/bits";
import { Assignees, DayPopover, DueDateButton, DueDateChips, priorityOf } from "@/components/tasks/taskBits";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { RichTextEditor } from "@/components/RichTextEditor";
import { TimeSelect } from "@/components/ui/time-select";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Bell, BookOpen, CalendarPlus, Check, ChevronRight, ClipboardList, Copy, ExternalLink, FileText, Flag,
  GripVertical, HardDrive, MoreHorizontal, Paperclip, Plus, RotateCcw, Trash2, Upload, User, X,
} from "lucide-react";
import { useUpload } from "@/hooks/use-upload";
import { SetReminderDialog, PendingReminderData } from "@/components/SetReminderDialog";
import { DriveFilePicker } from "@/components/DriveFilePicker";
import { Switch } from "@/components/ui/switch";
import { logActivity } from "@/lib/activityLogger";
import {
  likelyOpenStatus,
  rememberOpenStatus,
  saveChecklist,
  saveTask,
  setTaskDone,
  useTaskSaving,
  type TaskPatch,
} from "@/lib/taskSaver";
import {
  companyTaskStatus,
  completedTaskStatus,
  isTaskStatusDone,
} from "@shared/taskStatus";

const taskFormSchema = z.object({
  title: z.string().min(1, "Title is required"),
  content: z.string().default(""),
  status: z.string().default("todo"),
  priority: z.string().default("low"),
  assigneeId: z.string().optional(), // Legacy single assignee
  assigneeIds: z.array(z.string()).default([]), // Multiple assignees
  dueDate: z.string().optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  isRecurring: z.boolean().default(false),
  recurringType: z.enum(["daily", "weekly", "monthly"]).optional(),
  recurringDays: z.array(z.number()).default([]),
  includeSaturday: z.boolean().default(false),
  includeSunday: z.boolean().default(false),
  recurringStartDate: z.string().optional(),
  recurringEndDate: z.string().optional(),
  dueDayOfMonth: z.number().optional(),
  recurringSchedule: z.array(z.object({
    dayOfWeek: z.number(),
    startTime: z.string(),
    duration: z.number(),
  })).default([]),
  estimatedCost: z.number().optional(),
  estimatedUnits: z.number().optional(),
  projectId: z.string().optional(),
  scope: z.enum(["personal", "project", "system", "business"]).default("project"),
  color: z.string().optional(),
  isPrivate: z.boolean().default(false),
  checklistInstanceId: z.string().nullable().optional(),
  checklistInstanceName: z.string().nullable().optional(),
});

type TaskFormData = z.infer<typeof taskFormSchema>;

interface ChecklistItemData {
  id?: string;
  text: string;
  completed: boolean;
  assigneeId?: string;
  assigneeName?: string;
}

const CHECK = "h-4 w-4 rounded border-[1.5px] border-[#CFCAC2] dark:border-[#5A554F] data-[state=checked]:border-primary [&_svg]:h-3 [&_svg]:w-3";
/** Shown on hover; always there on a touch screen, which has no hover. */
const HOVER_ONLY = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-within:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100";

interface SortableChecklistItemProps {
  item: ChecklistItemData;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onEdit: (id: string, newText: string) => void;
  onAssigneeChange: (id: string, userId: string | undefined, userName: string | undefined) => void;
  assignees: any[];
  getUserDisplayName: (user: any) => string;
}

function SortableChecklistItem({ 
  item, 
  onToggle, 
  onRemove, 
  onEdit,
  onAssigneeChange,
  assignees,
  getUserDisplayName,
}: SortableChecklistItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id || '' });

  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(item.text);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditing) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [isEditing]);

  const startEditing = () => {
    setEditValue(item.text);
    setIsEditing(true);
  };

  const commitEdit = () => {
    const trimmed = editValue.trim();
    if (trimmed && trimmed !== item.text) {
      onEdit(item.id!, trimmed);
    }
    setIsEditing(false);
  };

  const cancelEdit = () => {
    setEditValue(item.text);
    setIsEditing(false);
  };

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="relative flex items-start gap-2.5 py-1.5 group"
      data-testid={`checklist-item-${item.id}`}
    >
      <div
        {...attributes}
        {...listeners}
        aria-label={`Move ${item.text}`}
        className="absolute -left-4 top-2 cursor-grab active:cursor-grabbing touch-none opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      >
        <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
      </div>
      <Checkbox
        className={cn(CHECK, "mt-0.5")}
        checked={item.completed}
        onCheckedChange={() => onToggle(item.id!)}
        aria-label={item.text}
        data-testid={`checkbox-checklist-${item.id}`}
      />
      {isEditing ? (
        <Input
          ref={editInputRef}
          data-escape-cancels
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitEdit();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              cancelEdit();
            }
          }}
          className="h-5 flex-1 text-base md:text-[13px] border-0 bg-transparent shadow-none p-0 focus-visible:ring-0"
          data-testid={`input-edit-checklist-${item.id}`}
        />
      ) : (
        <span
          className={cn("text-[13px] leading-5 flex-1 min-w-0 break-words cursor-text", item.completed && "text-muted-foreground")}
          onClick={startEditing}
          data-testid={`text-checklist-${item.id}`}
        >
          {item.text}
        </span>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn("h-5 w-5 rounded-full hover:bg-muted flex items-center justify-center", !item.assigneeId && HOVER_ONLY)}
            aria-label={item.assigneeName ? `Assigned to ${item.assigneeName}` : "Assign this item"}
            data-testid={`button-assignee-checklist-${item.id}`}
          >
            {item.assigneeId
              ? <InitialsAvatar name={item.assigneeName || "?"} size={20} neutral />
              : <User className="h-3 w-3 text-muted-foreground" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => onAssigneeChange(item.id!, undefined, undefined)}>
            <span className="text-muted-foreground">Unassigned</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {assignees.map((person) => (
            <DropdownMenuItem key={person.id} onClick={() => onAssigneeChange(item.id!, person.id, getUserDisplayName(person))}>
              <span className="mr-2"><InitialsAvatar name={getUserDisplayName(person)} size={18} neutral /></span>
              {getUserDisplayName(person)}
              {item.assigneeId === person.id && <Check className="h-3 w-3 ml-auto" />}
            </DropdownMenuItem>
          ))}
          {assignees.length === 0 && (
            <DropdownMenuItem disabled className="text-xs text-muted-foreground">Assign task users first</DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <button
        type="button"
        onClick={() => onRemove(item.id!)}
        className={cn("h-5 w-5 flex items-center justify-center hover:bg-destructive/10 rounded", HOVER_ONLY)}
        aria-label={`Remove ${item.text}`}
        data-testid={`button-remove-checklist-${item.id}`}
      >
        <X className="h-3 w-3 text-destructive" />
      </button>
    </div>
  );
}

/** A property: its name, then the control. */
function PropRow({ label, top, children }: { label: string; top?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("grid grid-cols-[76px_minmax(0,1fr)] md:grid-cols-[100px_minmax(0,1fr)] gap-x-2 min-h-[36px] md:min-h-[38px] py-1", top ? "items-start" : "items-center")}>
      <span className={cn("text-[13px] text-muted-foreground", top && "leading-7")}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Dot({ color, small }: { color?: string | null; small?: boolean }) {
  return <span className={cn("rounded-full flex-shrink-0", small ? "h-1.5 w-1.5" : "h-2 w-2")} style={{ backgroundColor: color || "#898680" }} aria-hidden />;
}

/**
 * Who a task starts out assigned to in the form. Older tasks and repeat copies
 * keep their one assignee in `assigneeId` with an empty `assigneeIds` list; an
 * empty list must not win, or the task opens as "Unassigned" and the next save
 * clears the assignee.
 */
function startingAssigneeIds(source: Partial<Task> | undefined | null, fallbackId?: string): string[] {
  const ids = (source as any)?.assigneeIds as string[] | undefined;
  if (ids && ids.length > 0) return ids;
  if (source?.assigneeId) return [source.assigneeId];
  return fallbackId ? [fallbackId] : [];
}

interface TaskEditModalProps {
  task?: Task;
  taskId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId?: string;
  initialStatus?: string;
  defaultAssigneeId?: string;
  defaultScope?: "personal" | "project" | "system" | "business";
  onDelete?: (taskId: string) => void;
  onDuplicate?: (taskData: Partial<Task>) => void;
  initialData?: Partial<Task>;
}

export default function TaskEditModal({ task: propTask, taskId, open, onOpenChange, projectId, initialStatus, defaultAssigneeId, defaultScope, onDelete, onDuplicate, initialData }: TaskEditModalProps) {
  // Use taskId from prop or from propTask to always fetch fresh data
  const effectiveTaskId = taskId || propTask?.id;
  
  const { data: fetchedTask } = useQuery<Task>({
    queryKey: ["/api/tasks", effectiveTaskId],
    queryFn: async () => {
      const response = await fetch(`/api/tasks/${effectiveTaskId}`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch task");
      return response.json();
    },
    enabled: !!effectiveTaskId && open,
  });

  // Use fetched task (which includes checklist) over propTask when available
  // IMPORTANT: Only use fetchedTask if we have an effectiveTaskId, otherwise stale cache causes bugs
  const task = effectiveTaskId ? (fetchedTask || propTask) : undefined;
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(task?.title || "");
  const [showReminderDialog, setShowReminderDialog] = useState(false);
  const [checklistItems, setChecklistState] = useState<ChecklistItemData[]>([]);
  const [checklistInput, setChecklistInput] = useState("");
  const [showChecklistInput, setShowChecklistInput] = useState(false);
  const [showDriveFilePicker, setShowDriveFilePicker] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingAttachments, setPendingAttachments] = useState<Array<{ id: string; name: string; mimeType: string; webViewLink?: string }>>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  /** Bumped to remount the description editor when its text changed elsewhere. */
  const [descriptionVersion, setDescriptionVersion] = useState(0);
  const saving = useTaskSaving(effectiveTaskId);
  /** Which task (or "new") the form currently holds; null while closed. */
  const loadedFor = useRef<string | null>(null);
  const checklistRef = useRef<ChecklistItemData[]>([]);
  const titleCancelled = useRef(false);
  const descriptionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushDescription = useRef<() => void>(() => {});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [pendingReminder, setPendingReminder] = useState<PendingReminderData | null>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const checklistInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { user } = useAuth();
  const businessLabel = (user as any)?.companyNickname || "Business";
  const [, navigate] = useLocation();

  // When this task was an action item agreed in a meeting, the minutes it came
  // from. Without this the task is context-free in someone's To-Dos: the first
  // question about work you did not write down yourself is who asked for it.
  const fromMinuteId =
    task?.referenceType === MINUTE_ACTION_REFERENCE ? task?.referenceId : null;
  const { data: fromMinute } = useQuery<any>({
    queryKey: ["/api/minutes", fromMinuteId],
    queryFn: () =>
      fetch(`/api/minutes/${fromMinuteId}`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    enabled: open && !!fromMinuteId,
  });

  // When this task is itself time booked against a schedule item ("Book my
  // time"), the item it was booked against — so the booking says what it's for.
  const bookedAgainstId =
    task?.referenceType === "schedule_item_booking" ? task?.referenceId : null;
  const { data: bookedAgainstItem } = useQuery<any>({
    queryKey: ["/api/schedule-items", bookedAgainstId],
    queryFn: () =>
      fetch(`/api/schedule-items/${bookedAgainstId}`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    enabled: open && !!bookedAgainstId,
  });

  // The SOP behind a task generated from an operational task template — how
  // the job is meant to be done, one click from the To-Do.
  const fromTemplateId = (task as any)?.templateId as string | undefined;
  const { data: sop } = useQuery<{ id: string; title: string; status: string; currentVersion: number } | null>({
    queryKey: ["/api/systems/task-templates", fromTemplateId, "sop"],
    queryFn: () =>
      fetch(`/api/systems/task-templates/${fromTemplateId}/sop`, { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    enabled: open && !!fromTemplateId,
  });

  const { status: statusOptions, priority: priorityOptions, labels: labelOptions } = useTaskFieldOptions();
  const peopleIncludingArchived = useTaskPeople();
  const isMobile = useIsMobile();
  const canDelete = usePermission("tasks.manage", "delete");

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
    enabled: open,
  });

  // Fetched when Advanced is opened, where they're picked from. A copy of a
  // task that has one linked needs its name to save.
  const { data: allChecklistGroups = [] } = useQuery<any[]>({
    queryKey: ["/api/checklist-instance-groups"],
    enabled: open && (showAdvanced || (!task && !!(initialData as any)?.checklistInstanceId)),
  });

  /** Label NAMES, which is what notes.labels stores and every list reads. */
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);

  const { data: attachments = [] } = useQuery<any[]>({
    queryKey: ["/api/drive-attachments", "task", task?.id],
    queryFn: async () => {
      if (!task?.id) return [];
      const response = await fetch(`/api/drive-attachments/task/${task.id}`, { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
    enabled: open && !!task?.id,
  });

  const addAttachmentMutation = useMutation({
    mutationFn: async (file: { id: string; name: string; mimeType: string; webViewLink?: string }) => {
      return await apiRequest("/api/drive-attachments", "POST", {
        driveFileId: file.id,
        fileName: file.name,
        mimeType: file.mimeType,
        webViewLink: file.webViewLink,
        attachedToType: "task",
        attachedToId: task?.id,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/drive-attachments", "task", task?.id] });
      toast({ title: "File attached successfully" });
    },
    onError: () => {
      toast({ title: "Failed to attach file", variant: "destructive" });
    },
  });

  const removeAttachmentMutation = useMutation({
    mutationFn: async (attachmentId: string) => {
      return await apiRequest(`/api/drive-attachments/${attachmentId}`, "DELETE");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/drive-attachments", "task", task?.id] });
      toast({ title: "Attachment removed" });
    },
    onError: () => {
      toast({ title: "Failed to remove attachment", variant: "destructive" });
    },
  });

  const handleFilesSelected = (files: any[]) => {
    files.forEach(file => {
      if (task) {
        addAttachmentMutation.mutate(file);
      } else {
        setPendingAttachments(prev => [...prev, {
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          webViewLink: file.webViewLink,
        }]);
        toast({ title: "File queued for attachment", description: "File will be attached when task is saved" });
      }
    });
  };

  const { uploadFile, isUploading } = useUpload({
    onSuccess: (response) => {
      const attachment = {
        id: response.objectPath,
        name: response.metadata.name,
        mimeType: response.metadata.contentType,
        webViewLink: response.objectPath,
      };
      if (task) {
        addAttachmentMutation.mutate(attachment);
      } else {
        setPendingAttachments(prev => [...prev, attachment]);
        toast({ title: "File queued for attachment", description: "File will be attached when task is saved" });
      }
    },
    onError: (error) => {
      toast({ title: "Failed to upload file", description: error.message, variant: "destructive" });
    },
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      await uploadFile(file);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const defaultStatusFromOptions = statusOptions.find(opt => opt.isDefault)?.key || statusOptions[0]?.key;
  const defaultPriorityFromOptions = priorityOptions.find(opt => opt.isDefault)?.key || priorityOptions[0]?.key;

  // Use initialData for duplicate functionality, falling back to task or defaults
  const sourceData = task || initialData;
  
  const form = useForm<TaskFormData>({
    resolver: zodResolver(taskFormSchema),
    defaultValues: {
      title: sourceData?.title || "New Task",
      content: sourceData?.content || "",
      status: sourceData?.status || initialStatus || defaultStatusFromOptions || "todo",
      priority: (sourceData?.priority as any) || defaultPriorityFromOptions || "low",
      assigneeId: sourceData?.assigneeId || defaultAssigneeId || undefined,
      assigneeIds: startingAssigneeIds(sourceData, defaultAssigneeId),
      dueDate: dayKey(sourceData?.dueDate) || undefined,
      startTime: sourceData?.startTime || undefined,
      endTime: sourceData?.endTime || undefined,
      isRecurring: sourceData?.isRecurring || false,
      recurringType: (sourceData?.recurringType as any) || undefined,
      recurringDays: (sourceData?.recurringDays as number[]) || [],
      includeSaturday: sourceData?.includeSaturday || false,
      includeSunday: sourceData?.includeSunday || false,
      recurringStartDate: dayKey(sourceData?.recurringStartDate) || undefined,
      recurringEndDate: dayKey(sourceData?.recurringEndDate) || undefined,
      dueDayOfMonth: (sourceData as any)?.dueDayOfMonth || 1,
      recurringSchedule: (sourceData as any)?.recurringSchedule || [],
      estimatedCost: sourceData?.estimatedCost || undefined,
      estimatedUnits: sourceData?.estimatedUnits || undefined,
      projectId: sourceData?.projectId || projectId || undefined,
      // Priority: existing task scope > legacy detection > defaultScope prop > project if projectId given > project
      scope: (sourceData?.scope as any) || (sourceData && !sourceData.projectId ? "business" : defaultScope || (projectId ? "project" : "project")),
      color: (sourceData as any)?.color || undefined,
      isPrivate: (sourceData as any)?.isPrivate || false,
      checklistInstanceId: (sourceData as any)?.checklistInstanceId || undefined,
    },
  });

  // One status, shown by both the tick box and the Status dropdown.
  const isCompleted = !!task && isTaskStatusDone(form.watch("status"), statusOptions);

  const showSaveError = (error: any) => {
    toast({ title: "Couldn't save that change", description: error?.message, variant: "destructive" });
  };

  const persist = (patch: TaskPatch) => {
    if (!task) return;
    saveTask(task.id, patch).catch(showSaveError);
  };

  const handleDoneChange = (done: boolean) => {
    if (!task) return;
    form.setValue("status", done ? completedTaskStatus(statusOptions) : likelyOpenStatus(task.id, statusOptions));
    setTaskDone(task.id, done, statusOptions).catch(showSaveError);
  };

  /**
   * Change fields on the form. An existing task saves straight away — there is
   * no Save button to press; a new one waits for Create. `patch` is for when
   * what's sent differs from what the form holds (null to clear a column).
   */
  const setFields = (values: Partial<TaskFormData>, patch: TaskPatch = values as TaskPatch) => {
    for (const [key, value] of Object.entries(values)) {
      form.setValue(key as keyof TaskFormData, value as any, { shouldDirty: true, shouldTouch: true });
    }
    persist(patch);
  };

  const setChecklistItems = (items: ChecklistItemData[]) => {
    checklistRef.current = items;
    setChecklistState(items);
  };

  /** Every checklist edit. Reads the ref, not the render, so quick ticks stack. */
  const changeChecklist = (change: (items: ChecklistItemData[]) => ChecklistItemData[]) => {
    const previous = checklistRef.current;
    const next = change(previous);
    setChecklistItems(next);
    if (!task) return;
    const { saved, status } = saveChecklist(task.id, previous, next, form.getValues("status"), statusOptions);
    if (status) form.setValue("status", status);
    saved.catch(showSaveError);
  };

  const handleDescriptionChange = (html: string) => {
    // The editor announces its own tidied-up copy when it loads. That isn't an
    // edit, and opening a task must not save it.
    const before = form.getValues("content");
    if (html === before || html === `<p>${before}</p>`) return;
    form.setValue("content", html, { shouldDirty: true, shouldTouch: true });
    if (!task) return;
    const taskIdAtEdit = task.id;
    flushDescription.current = () => {
      if (!descriptionTimer.current) return;
      clearTimeout(descriptionTimer.current);
      descriptionTimer.current = null;
      saveTask(taskIdAtEdit, { content: html }).catch((error: any) => {
        toast({ title: "Couldn't save the description", description: error?.message, variant: "destructive" });
      });
    };
    if (descriptionTimer.current) clearTimeout(descriptionTimer.current);
    descriptionTimer.current = setTimeout(() => flushDescription.current(), 800);
  };
  // A parent that unmounts the dialog outright must not take the text with it.
  useEffect(() => () => flushDescription.current(), []);

  const handleStartTimeChange = (startTime: string) => {
    if (!startTime || startTime === form.getValues("startTime")) return;
    const values: Partial<TaskFormData> = { startTime };
    const [hours, minutes] = startTime.split(":").map(Number);
    if (!form.getValues("endTime") && !isNaN(hours) && !isNaN(minutes)) {
      const end = hours * 60 + minutes + 15;
      values.endTime = `${String(Math.floor(end / 60) % 24).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
    }
    setFields(values);
  };

  /* The task's project, as the form currently holds it — a task can be moved
     between projects in this dialog, so the client offered has to follow. */
  const assigneeProjectId = form.watch("projectId") || projectId || null;

  /* Assignable people, through the endpoint that knows who may be assigned.
     This read the RAW /api/users, which returns every category — so client
     portal logins sat in the assignee list alongside staff with nothing to
     tell them apart, on every project. /api/users/assignable returns staff,
     plus THIS project's client when a project is named. */
  const { data: users = [] } = useQuery<any[]>({
    queryKey: ["/api/users/assignable", assigneeProjectId ?? "none"],
    queryFn: async () => {
      const qs = assigneeProjectId ? `?projectId=${encodeURIComponent(assigneeProjectId)}` : "";
      const res = await fetch(`/api/users/assignable${qs}`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
    enabled: open,
  });

  const watchedProjectId = form.watch("projectId");
  const checklistGroups = allChecklistGroups.filter(
    (g: any) => watchedProjectId && g.projectId === watchedProjectId
  );

  useEffect(() => {
    if (open) {
      const formKey = task?.id ?? "new";
      const firstLoad = loadedFor.current !== formKey;
      // Once a new task is open, what's typed is the only copy of it.
      if (!firstLoad && !task) return;
      // Mid-save the cache can briefly hold an older answer than the screen.
      if (!firstLoad && saving) return;
      loadedFor.current = formKey;
      const effectiveSourceData = task || initialData;
      const newDefaults = {
        title: effectiveSourceData?.title || "New Task",
        content: effectiveSourceData?.content || "",
        status: effectiveSourceData?.status || initialStatus || defaultStatusFromOptions || "todo",
        priority: (effectiveSourceData?.priority as any) || defaultPriorityFromOptions || "low",
        assigneeId: effectiveSourceData?.assigneeId || defaultAssigneeId || undefined,
        assigneeIds: startingAssigneeIds(effectiveSourceData, defaultAssigneeId),
        dueDate: dayKey(effectiveSourceData?.dueDate) || undefined,
        startTime: effectiveSourceData?.startTime || undefined,
        endTime: effectiveSourceData?.endTime || undefined,
        isRecurring: effectiveSourceData?.isRecurring || false,
        recurringType: (effectiveSourceData?.recurringType as any) || undefined,
        recurringDays: (effectiveSourceData?.recurringDays as number[]) || [],
        includeSaturday: effectiveSourceData?.includeSaturday || false,
        includeSunday: effectiveSourceData?.includeSunday || false,
        recurringStartDate: dayKey(effectiveSourceData?.recurringStartDate) || undefined,
        recurringEndDate: dayKey(effectiveSourceData?.recurringEndDate) || undefined,
        dueDayOfMonth: (effectiveSourceData as any)?.dueDayOfMonth || 1,
        recurringSchedule: (effectiveSourceData as any)?.recurringSchedule || [],
        estimatedCost: effectiveSourceData?.estimatedCost || undefined,
        estimatedUnits: effectiveSourceData?.estimatedUnits || undefined,
        projectId: effectiveSourceData?.projectId || projectId || undefined,
        // Priority: existing task scope > legacy detection > defaultScope prop > project if projectId given > project
        scope: (effectiveSourceData?.scope as any) || (effectiveSourceData && !effectiveSourceData.projectId ? "business" : defaultScope || (projectId ? "project" : "project")),
        color: (effectiveSourceData as any)?.color || undefined,
        isPrivate: (effectiveSourceData as any)?.isPrivate || false,
        checklistInstanceId: (effectiveSourceData as any)?.checklistInstanceId || undefined,
      };
      if (firstLoad) {
        form.reset(newDefaults);
        setTitleValue(newDefaults.title);
        setIsEditingTitle(false);
        setShowAdvanced(newDefaults.isRecurring);
        setShowChecklistInput(false);
        setChecklistInput("");
        setDescriptionVersion((v) => v + 1);
        if (!task) setPendingReminder(null);
      } else {
        // The task changed under an open dialog: a save came back, or someone
        // else edited it. Follow it, but never over text still being typed.
        const current = form.getValues();
        const typingDescription = descriptionTimer.current !== null;
        if (!typingDescription && newDefaults.content !== current.content) setDescriptionVersion((v) => v + 1);
        form.reset({
          ...newDefaults,
          content: typingDescription ? current.content : newDefaults.content,
          // Not stored on a task yet, so the saved copy can't say otherwise.
          dueDayOfMonth: current.dueDayOfMonth,
          recurringSchedule: current.recurringSchedule,
        });
      }
      // Preserve existing IDs, only generate for items without one
      const taskChecklist = (effectiveSourceData?.checklist as ChecklistItemData[] | undefined) || [];
      setChecklistItems(taskChecklist.map((item, index) => ({
        ...item,
        id: item.id || checklistRef.current[index]?.id || crypto.randomUUID(),
      })));
      setSelectedLabels((effectiveSourceData?.labels as string[]) || []);
    } else {
      loadedFor.current = null;
      checklistRef.current = [];
      // Modal is closing - clear pending reminder to avoid accidental creation
      setPendingReminder(null);
    }
  }, [task, open, saving, initialData, initialStatus, projectId, defaultAssigneeId, form]);

  // A new task opened before the company's options arrived starts on a guess:
  // swap it for the real default rather than save a status nobody set up.
  useEffect(() => {
    if (!open || task) return;
    if (defaultStatusFromOptions && !statusOptions.some((o) => o.key === form.getValues("status"))) form.setValue("status", defaultStatusFromOptions);
    if (defaultPriorityFromOptions && !priorityOptions.some((o) => o.key === form.getValues("priority"))) form.setValue("priority", defaultPriorityFromOptions);
  }, [open, task, statusOptions, priorityOptions]);

  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [isEditingTitle]);

  // Get the current linked checklist ID from form (must be after form initialization)
  const linkedChecklistId = form.watch("checklistInstanceId");

  // Fetch linked checklist items when a checklist group is linked
  const { data: linkedChecklistItems = [], isLoading: isLoadingLinkedChecklist, isError: isLinkedChecklistError } = useQuery<any[]>({
    queryKey: ["/api/checklist-instance-groups", linkedChecklistId, "items"],
    queryFn: async () => {
      if (!linkedChecklistId) return [];
      const response = await fetch(`/api/checklist-instance-groups/${linkedChecklistId}/items`, { credentials: "include" });
      if (!response.ok) {
        throw new Error("Failed to fetch checklist items");
      }
      return response.json();
    },
    enabled: open && !!linkedChecklistId,
  });

  // Fetch reminders linked to this task
  const { data: taskReminders = [] } = useQuery<Reminder[]>({
    queryKey: ["/api/reminders/for-item", "task", task?.id],
    queryFn: async () => {
      if (!task?.id) return [];
      const response = await fetch(`/api/reminders/for-item/task/${task.id}`, { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
    enabled: open && !!task?.id,
  });

  // Mutation to update linked checklist item status
  const updateLinkedChecklistItemMutation = useMutation({
    mutationFn: async ({ itemId, status }: { itemId: string; status: string }) => {
      return await apiRequest(`/api/checklist-instance-items/${itemId}`, "PATCH", { status });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/checklist-instance-groups", linkedChecklistId, "items"] });
    },
    onError: (error: any) => {
      toast({
        title: "Failed to update checklist item",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const saveTaskMutation = useMutation({
    mutationFn: async (data: TaskFormData) => {
      // Build assigneeNames from assigneeIds for caching
      const selectedAssignees = users.filter(u => (data.assigneeIds || []).includes(u.id));
      const assigneeNames = selectedAssignees.map(u => getUserDisplayName(u));
      
      // Get linked checklist name for caching
      const linkedChecklist = data.checklistInstanceId 
        ? checklistGroups.find(g => g.id === data.checklistInstanceId)
        : null;
      const checklistInstanceName = linkedChecklist?.name || null;
      
      const payload: any = { 
        ...data, 
        labels: selectedLabels,
        assigneeNames, // Cache names for display
        checklistInstanceName, // Cache checklist name for display
      };
      // undefined is dropped by JSON.stringify — explicitly null to clear the DB column
      if ((payload.assigneeIds || []).length === 0) {
        payload.assigneeId = null;
      }
      // Same for the due date, whether it was cleared with the × or emptied in
      // the date input itself. Both leave "" here, and "" has to become null or
      // the PATCH says nothing about dueDate and the old date survives.
      if (!payload.dueDate) {
        payload.dueDate = null;
      }
      // New tasks only: an existing one saves as you go (see setFields).
      return await apiRequest("/api/tasks", "POST", { ...payload, type: "task", checklist: checklistItems });
    },
    onSuccess: async (newTask: any) => {
      // Attach any pending files to the newly created task
      if (!task && pendingAttachments.length > 0 && newTask?.id) {
        for (const attachment of pendingAttachments) {
          try {
            await apiRequest("/api/drive-attachments", "POST", {
              driveFileId: attachment.id,
              fileName: attachment.name,
              mimeType: attachment.mimeType,
              webViewLink: attachment.webViewLink,
              attachedToType: "task",
              attachedToId: newTask.id,
            });
          } catch (err) {
            console.error("Failed to attach pending file:", err);
          }
        }
        setPendingAttachments([]);
      }
      
      // Create pending reminder for newly created task
      if (!task && pendingReminder && newTask?.id) {
        try {
          await apiRequest("/api/reminders", "POST", {
            title: pendingReminder.title,
            description: pendingReminder.description,
            dueAt: new Date(pendingReminder.triggerAt).toISOString(),
            priority: pendingReminder.priority,
            reminderType: "task",
            linkedItemType: "task",
            linkedItemId: newTask.id,
            taskId: newTask.id,
            projectId: projectId || undefined,
            targetUserId: pendingReminder.targetUserId || undefined,
          });
          queryClient.invalidateQueries({ queryKey: ["/api/reminders"] });
          queryClient.invalidateQueries({ queryKey: ["/api/reminders/for-item", "task", newTask.id] });
          queryClient.invalidateQueries({ queryKey: ["/api/notifications/unread-count"] });
        } catch (err) {
          console.error("Failed to create reminder:", err);
          toast({
            title: "Task created, but reminder failed",
            description: "The task was saved but the reminder could not be created.",
            variant: "destructive",
          });
        }
        setPendingReminder(null);
      }
      
      queryClient.invalidateQueries({ queryKey: ["/api/tasks"] });
      toast({ title: "Task created" });
      onOpenChange(false);
    },
    onError: (error: any) => {
      toast({
        title: "Failed to create task",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleAddChecklistItem = () => {
    const text = checklistInput.trim();
    if (!text) return;
    changeChecklist(items => [...items, { id: crypto.randomUUID(), text, completed: false }]);
    // Keep the input open and focused for rapid entry of the next item
    setChecklistInput("");
    requestAnimationFrame(() => checklistInputRef.current?.focus());
  };

  const handleToggleChecklistItem = (itemId: string) =>
    changeChecklist(items => items.map(item =>
      item.id === itemId ? { ...item, completed: !item.completed } : item));

  const handleRemoveChecklistItem = (itemId: string) =>
    changeChecklist(items => items.filter(item => item.id !== itemId));

  const handleEditChecklistItem = (itemId: string, newText: string) => {
    const previous = checklistRef.current.find(item => item.id === itemId);
    if (!previous || previous.text === newText) return;
    changeChecklist(items => items.map(item => (item.id === itemId ? { ...item, text: newText } : item)));
    // Record the change in the project activity feed
    // Not for a private task: the feed is the whole project's.
    if (task?.projectId && !task.isPrivate) {
      const actorName = user ? getUserDisplayName(user as any) : "Someone";
      logActivity({
        projectId: task.projectId,
        activityType: "task",
        action: "updated",
        description: `${actorName} edited checklist item on task '${task.title}' from "${previous.text}" to "${newText}"`,
        entityId: task.id,
        entityName: task.title,
      });
    }
  };

  const handleChecklistAssigneeChange = (itemId: string, userId: string | undefined, userName: string | undefined) =>
    changeChecklist(items => items.map(item =>
      item.id === itemId ? { ...item, assigneeId: userId, assigneeName: userName } : item));

  // Drag-and-drop sensors for checklist reorder
  const checklistSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleChecklistDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    changeChecklist(items => {
      const oldIndex = items.findIndex(item => item.id === active.id);
      const newIndex = items.findIndex(item => item.id === over.id);
      return oldIndex === -1 || newIndex === -1 ? items : arrayMove(items, oldIndex, newIndex);
    });
  };

  const onSubmit = (data: TaskFormData) => {
    saveTaskMutation.mutate(data);
  };

  const handleTitleSave = () => {
    setIsEditingTitle(false);
    if (titleCancelled.current) {
      titleCancelled.current = false;
      return;
    }
    const title = titleValue.trim();
    if (title && title !== form.getValues("title")) setFields({ title });
  };

  /** Closing never throws away something half-typed. */
  const handleOpenChange = (next: boolean) => {
    if (!next && task) {
      if (isEditingTitle) handleTitleSave();
      if (checklistInput.trim()) handleAddChecklistItem();
      flushDescription.current();
    }
    onOpenChange(next);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Posting a comment is also Ctrl/Cmd+Enter; it has already been handled.
    if (e.defaultPrevented) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      if (task) handleOpenChange(false);
      else form.handleSubmit(onSubmit)();
    }
  };

  /** Close before the route change: navigating first unmounts this dialog's
   *  parent mid-exit and leaves it stranded over the next page. */
  const leaveFor = (path: string) => {
    handleOpenChange(false);
    setTimeout(() => navigate(path), 0);
  };

  const handleDuplicate = () => {
    if (!task || !onDuplicate) return;
    const duplicateData: Partial<Task> = {
      title: `${task.title} (Copy)`,
      content: task.content,
      status: task.status,
      priority: task.priority,
      assigneeId: task.assigneeId,
      assigneeIds: task.assigneeIds,
      labels: task.labels,
      projectId: task.projectId,
      dueDate: task.dueDate,
      startTime: task.startTime,
      endTime: task.endTime,
      checklist: task.checklist,
      estimatedCost: task.estimatedCost,
      estimatedUnits: task.estimatedUnits,
      isRecurring: task.isRecurring,
      recurringType: task.recurringType,
      recurringDays: task.recurringDays,
      includeSaturday: task.includeSaturday,
      includeSunday: task.includeSunday,
      scope: task.scope as any,
      checklistInstanceId: task.checklistInstanceId,
      isPrivate: task.isPrivate,
    };
    handleOpenChange(false);
    onDuplicate(duplicateData);
  };

  const assigneeIds = form.watch("assigneeIds") || [];
  // Resolved against archived people too, so a task assigned to someone who has
  // since left still shows their name rather than nobody.
  const assignees = assigneeIds.map((id: string) => peopleIncludingArchived.byId.get(id)).filter(Boolean) as any[];
  const cachedNames = cachedAssigneeNameById(task ?? initialData);
  const assigneeNames = assigneeIds.map((id: string) =>
    personName(peopleIncludingArchived.byId.get(id) ?? users.find((u) => u.id === id)) || cachedNames.get(id) || "Unnamed person");
  const selectedProject = projects.find(p => p.id === form.watch("projectId"));
  
  const getUserDisplayName = (user: { firstName?: string | null; lastName?: string | null; email?: string | null }) => {
    if (user.firstName || user.lastName) {
      return `${user.firstName || ''} ${user.lastName || ''}`.trim();
    }
    return user.email || 'Unknown User';
  };
  
  const setAssignees = (ids: string[]) => {
    const names = ids
      .map((id) => users.find((u) => u.id === id) ?? peopleIncludingArchived.byId.get(id))
      .filter(Boolean)
      .map((u: any) => getUserDisplayName(u));
    setFields(
      { assigneeIds: ids, assigneeId: ids[0] },
      { assigneeIds: ids, assigneeId: ids[0] ?? null, assigneeNames: names },
    );
  };

  const setLabels = (labels: string[]) => {
    setSelectedLabels(labels);
    persist({ labels });
  };

  // ── Pieces shared by the desktop rail and the phone card ──────────────────
  const scope = form.watch("scope");
  const status = companyTaskStatus(form.watch("status"), statusOptions);
  const priority = priorityOf(form.watch("priority"), priorityOptions);
  const dueDate = form.watch("dueDate") || "";
  const startTime = form.watch("startTime");
  const endTime = form.watch("endTime");
  const placeName = scope === "business" || !selectedProject ? (scope === "business" ? businessLabel : "No project") : selectedProject.name;
  const setDue = (day: string) => setFields({ dueDate: day }, { dueDate: day || null });
  // Phone: white pills. Desktop: no borders, a tint on hover.
  const control = isMobile
    ? "h-7 w-auto max-w-full rounded-full border border-border bg-card px-2.5 text-[13px] shadow-none justify-start [&>svg]:hidden"
    : "h-7 w-auto max-w-full rounded-md border-0 bg-transparent px-1.5 -mx-1.5 text-[13px] shadow-none justify-start hover:bg-black/5 dark:hover:bg-white/5 [&>svg]:hidden";

  const projectField = (
    <PropRow label="Project">
      <Select
        value={scope === "business" ? "business" : (form.watch("projectId") || "")}
        onValueChange={(value) => {
          if (value === "business") {
            setFields({ scope: "business", projectId: undefined }, { scope: "business", projectId: null });
          } else if (value) {
            setFields({ scope: "project", projectId: value });
          }
        }}
      >
        <SelectTrigger className={control} data-testid="select-project" aria-label="Project">
          <div className="flex items-center gap-2 min-w-0">
            <Dot color={scope === "business" ? "hsl(var(--primary))" : selectedProject?.color} />
            <span className="truncate font-medium">{placeName}</span>
          </div>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="business">
            <span className="flex items-center gap-2"><Dot color="hsl(var(--primary))" />{businessLabel}</span>
          </SelectItem>
          <div className="h-px bg-border my-1" />
          {projects.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              <span className="flex items-center gap-2"><Dot color={project.color} />{project.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </PropRow>
  );

  const assigneeField = (
    <PropRow label="Assignee">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={cn(control, "flex items-center")} data-testid="button-select-assignee">
            {assigneeNames.length > 0
              ? <span className="font-medium min-w-0"><Assignees names={assigneeNames} size={isMobile ? 18 : 22} /></span>
              : <span className="text-muted-foreground">Unassigned</span>}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-60 max-h-80 overflow-y-auto" align="start">
          {users.map((person) => {
            const isSelected = assigneeIds.includes(person.id);
            return (
              <DropdownMenuItem
                key={person.id}
                onClick={(e) => {
                  e.preventDefault();
                  const current = form.getValues("assigneeIds") || [];
                  setAssignees(isSelected ? current.filter((id: string) => id !== person.id) : [...current, person.id]);
                }}
              >
                <Checkbox checked={isSelected} className="mr-2 pointer-events-none" />
                <span className="mr-2"><InitialsAvatar name={getUserDisplayName(person)} neutral /></span>
                <span className="flex-1 truncate">{getUserDisplayName(person)}</span>
                {/* A client is assignable on their own project, but must never
                    be mistaken for a staff member. */}
                {person.isClient && (
                  <Badge variant="secondary" className="ml-2 text-[10px] px-1 py-0 h-4 flex-shrink-0">Client</Badge>
                )}
              </DropdownMenuItem>
            );
          })}
          {assigneeIds.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setAssignees([])}>
                <span className="text-muted-foreground">Clear all</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </PropRow>
  );

  const statusColor = statusOptions.find((o) => o.key === status)?.color;
  const statusField = (
    <PropRow label="Status">
      <Select
        value={status}
        onValueChange={(value) => {
          if (!value) return;
          if (task) rememberOpenStatus(task.id, form.getValues("status"), statusOptions);
          setFields({ status: value });
        }}
      >
        <SelectTrigger
          className="h-[22px] w-auto max-w-full rounded-full border-0 bg-transparent p-0 shadow-none justify-start [&>svg]:hidden"
          data-testid="select-status"
          aria-label="Status"
        >
          <div className="flex min-w-0">
          <TonePill color={statusColor || undefined} className="h-[22px] rounded-full gap-1.5 min-w-0">
            <Dot color={statusColor} small />
            <span className="truncate">{taskStatusLabel(status, statusOptions)}</span>
          </TonePill>
          </div>
        </SelectTrigger>
        <SelectContent>
          {statusOptions.map((option) => (
            <SelectItem key={option.key} value={option.key}>
              <span className="flex items-center gap-2"><Dot color={option.color} />{option.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </PropRow>
  );

  const priorityField = (
    <PropRow label="Priority">
      <Select value={form.watch("priority")} onValueChange={(value) => value && setFields({ priority: value })}>
        <SelectTrigger className={control} data-testid="select-priority" aria-label="Priority">
          <div className="flex items-center gap-2 min-w-0">
            <Flag className="h-3.5 w-3.5 flex-shrink-0" style={{ color: priority?.color }} />
            <span className={cn("truncate", priority ? "font-medium" : "text-muted-foreground")}>{priority?.name ?? "None"}</span>
          </div>
        </SelectTrigger>
        <SelectContent>
          {priorityOptions.map((option) => {
            const p = priorityOf(option.key, priorityOptions);
            return (
              <SelectItem key={option.key} value={option.key}>
                <span className="flex items-center gap-2"><Flag className="h-3.5 w-3.5" style={{ color: p?.color }} />{p?.name}</span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </PropRow>
  );

  const activeLabels = labelOptions.filter((l) => l.isActive || selectedLabels.includes(l.name));
  const labelsField = (
    <PropRow label="Labels">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={cn(control, "flex items-center h-auto min-h-7 py-0.5 text-left")} data-testid="select-labels">
            {selectedLabels.length > 0 ? (
              <span className="flex flex-wrap gap-1">
                {selectedLabels.map((name) => (
                  <TonePill key={name} color={labelOptions.find((l) => l.name === name)?.color || undefined} className="rounded-full">{name}</TonePill>
                ))}
              </span>
            ) : <span className="text-muted-foreground">Add a label</span>}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-52 max-h-72 overflow-y-auto" align="start">
          {activeLabels.length === 0 && <div className="px-2 py-1.5 text-sm text-muted-foreground">No labels set up yet</div>}
          {activeLabels.map((label) => {
            const on = selectedLabels.includes(label.name);
            return (
              <DropdownMenuItem
                key={label.id}
                onClick={(e) => {
                  e.preventDefault();
                  setLabels(on ? selectedLabels.filter((l) => l !== label.name) : [...selectedLabels, label.name]);
                }}
                data-testid={`label-option-${label.id}`}
              >
                <Checkbox checked={on} className="mr-2 pointer-events-none" />
                <span className="flex items-center gap-2 min-w-0"><Dot color={label.color} /><span className="truncate">{label.name}</span></span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </PropRow>
  );

  const dueField = (
    <PropRow label="Due Date" top>
      <div className="space-y-1.5">
        <DayPopover value={dueDate} onChange={setDue}>
          <DueDateButton value={dueDate} done={isCompleted} pill={isMobile} data-testid="input-due-date" />
        </DayPopover>
        <DueDateChips onPick={setDue} onClear={dueDate ? () => setDue("") : undefined} rounded={isMobile} />
      </div>
    </PropRow>
  );

  const timePill = "h-6 w-auto min-w-0 rounded-full border-0 bg-card px-2.5 text-xs shadow-none justify-center [&>svg]:hidden data-[placeholder]:text-muted-foreground";
  const timeField = (
    <PropRow label="Time">
      <div className="flex items-center gap-1.5">
        <TimeSelect value={startTime} onChange={handleStartTimeChange} placeholder="Start" showIcon={false} lowercase className={cn(timePill, !startTime && "text-muted-foreground")} data-testid="input-start-time" />
        <span className="text-muted-foreground">–</span>
        <TimeSelect value={endTime} onChange={(value) => value && setFields({ endTime: value })} placeholder="End" showIcon={false} lowercase className={cn(timePill, !endTime && "text-muted-foreground")} data-testid="input-end-time" />
        {(startTime || endTime) && (
          <button
            type="button"
            title="Clear time"
            aria-label="Clear time"
            className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover:bg-black/5"
            onClick={() => setFields({ startTime: undefined, endTime: undefined }, { startTime: null, endTime: null })}
            data-testid="button-clear-time"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </PropRow>
  );

  const advancedFields = (
    <div className="space-y-3">
      <PropRow label="Private Task" top>
        <div className="space-y-1 pt-1">
          <Switch
            checked={form.watch("isPrivate")}
            onCheckedChange={(checked) => setFields({ isPrivate: checked })}
            aria-label="Private task"
            data-testid="switch-private-task"
          />
          <p className="text-xs text-muted-foreground">
            {form.watch("isPrivate") ? "Only the people assigned, whoever created it and admins can see this task" : "Visible to all team members"}
          </p>
        </div>
      </PropRow>
      <PropRow label="Linked Checklist">
        <Select
          value={form.watch("checklistInstanceId") || "none"}
          onValueChange={(value) => {
            if (!value) return;
            const checklistInstanceId = value === "none" ? null : value;
            setFields({ checklistInstanceId }, {
              checklistInstanceId,
              checklistInstanceName: checklistGroups.find((g: any) => g.id === checklistInstanceId)?.name ?? null,
            });
          }}
        >
          <SelectTrigger className={control} data-testid="select-linked-checklist" aria-label="Linked checklist">
            <span className={cn("truncate", !linkedChecklistId && "text-muted-foreground")}>
              {linkedChecklistId
                ? checklistGroups.find((g: any) => g.id === linkedChecklistId)?.name || (task as any)?.checklistInstanceName || "Linked"
                : "None"}
            </span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none"><span className="text-muted-foreground">None</span></SelectItem>
            {checklistGroups.length > 0 && <div className="h-px bg-border my-1" />}
            {checklistGroups.map((group: any) => (
              <SelectItem key={group.id} value={group.id}>
                <span className="flex items-center gap-2">
                  <ClipboardList className="h-3 w-3 text-muted-foreground" />
                  <span className="truncate">{group.instanceName} / {group.name}</span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </PropRow>
      {/* Repeats live on task templates now. A task that still carries the old
          per-task setting keeps repeating (the server still honours it) and can
          be stopped here. */}
      <PropRow label="Repeats" top>
        <div className="space-y-1.5 pt-1.5 text-xs text-muted-foreground" data-testid="task-repeats-note">
          {form.watch("isRecurring") && (
            <div className="flex items-center justify-between gap-2 text-foreground">
              <span>Repeats {form.watch("recurringType") || "weekly"} (older setting)</span>
              <button type="button" className="underline" onClick={() => setFields({ isRecurring: false })} data-testid="button-stop-repeating">
                Stop repeating
              </button>
            </div>
          )}
          <p>
            To repeat a task, make it a{" "}
            <button
              type="button"
              className="underline hover:text-foreground"
              onClick={() => {
                handleOpenChange(false);
                setTimeout(() => navigate("/task-templates"), 0);
              }}
              data-testid="link-task-templates"
            >
              task template
            </button>{" "}
            with Repeat on.
          </p>
        </div>
      </PropRow>
    </div>
  );

  const advancedToggle = (label: string) => (
    <button
      type="button"
      className="flex items-center gap-2 h-8 text-[13px] text-muted-foreground hover:text-foreground"
      onClick={() => setShowAdvanced((v) => !v)}
      aria-expanded={showAdvanced}
      data-testid="button-toggle-advanced"
    >
      <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", showAdvanced && "rotate-90")} />
      {label}
    </button>
  );

  const iconButton = "h-8 w-8 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5";
  const attachItems = (
    <>
      <DropdownMenuItem onClick={() => fileInputRef.current?.click()} data-testid="menu-item-upload-file">
        <Upload className="h-4 w-4 mr-2" />Upload File
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setShowDriveFilePicker(true)} data-testid="menu-item-google-drive">
        <HardDrive className="h-4 w-4 mr-2" />From Google Drive
      </DropdownMenuItem>
    </>
  );
  const canDuplicate = !!task && !!onDuplicate;
  const canDeleteHere = !!task && !!onDelete && canDelete;

  const actions = (
    <div className="flex items-center gap-0.5 flex-shrink-0">
      {task && (
        <span className="flex items-center gap-1.5 mr-2 text-xs text-muted-foreground" role="status" data-testid="text-task-save-state">
          {saving ? "Saving…" : <><Check className="h-3.5 w-3.5 text-[#3B8160] dark:text-[#6DBB97]" />Saved</>}
        </span>
      )}
      {!isMobile && (
        <>
          <button
            type="button"
            className={iconButton}
            onClick={() => setShowReminderDialog(true)}
            title={pendingReminder ? "Reminder pending" : "Set reminder"}
            aria-label="Set reminder"
            data-testid="button-set-reminder"
          >
            <Bell className={cn("h-4 w-4", pendingReminder && "text-amber-500")} />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={iconButton} title="Attach file" aria-label="Attach file" data-testid="button-attach-file">
                <Paperclip className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{attachItems}</DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {(isMobile || canDuplicate || canDeleteHere) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={iconButton} aria-label="More actions" data-testid="button-more-actions">
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {isMobile && (
              <>
                <DropdownMenuItem onClick={() => setShowReminderDialog(true)} data-testid="menu-item-set-reminder">
                  <Bell className="h-4 w-4 mr-2" />Set Reminder
                </DropdownMenuItem>
                {attachItems}
              </>
            )}
            {canDuplicate && (
              <DropdownMenuItem onClick={handleDuplicate} data-testid="menu-item-duplicate">
                <Copy className="h-4 w-4 mr-2" />Duplicate
              </DropdownMenuItem>
            )}
            {canDeleteHere && (
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => setShowDeleteConfirm(true)}
                data-testid="menu-item-delete"
              >
                <Trash2 className="h-4 w-4 mr-2" />Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <button type="button" className={iconButton} onClick={() => handleOpenChange(false)} aria-label="Close" data-testid="button-close-task">
        <X className="h-[18px] w-[18px]" />
      </button>
    </div>
  );

  const crumbs = (
    <div className="flex items-center gap-2 min-w-0 text-[13px] text-muted-foreground" data-testid="task-breadcrumb">
      <span className="truncate">{placeName}</span>
      <span aria-hidden>›</span>
      <span className="text-foreground font-medium">{task ? "Tasks" : "New task"}</span>
    </div>
  );

  const sectionLabel = "text-xs font-medium text-muted-foreground";
  const checklistDone = checklistItems.filter((i) => i.completed).length;
  const linkedDone = linkedChecklistItems.filter((i) => i.status === "completed").length;
  const checklistHeading = (label: string, done: number, total: number) => (
    <div className="flex items-center gap-2.5 h-5">
      <h3 className={sectionLabel}>{label}</h3>
      {total > 0 && (
        <>
          <span className="h-1 w-[72px] rounded-full bg-border overflow-hidden" aria-hidden>
            <span className="block h-full rounded-full bg-[#3B8160] transition-[width]" style={{ width: `${(done / total) * 100}%` }} />
          </span>
          <span className="text-xs text-muted-foreground tabular-nums" data-testid="text-checklist-progress">{done}/{total}</span>
        </>
      )}
    </div>
  );

  const titleText = form.watch("title") || "Untitled Task";
  const titleRow = (
    <div className="flex items-start gap-3">
      {task && (
        <Checkbox
          checked={isCompleted}
          onCheckedChange={(checked) => handleDoneChange(!!checked)}
          className="mt-[5px] h-5 w-5 rounded-[5px] border-[1.5px] border-[#CFCAC2] dark:border-[#5A554F] data-[state=checked]:border-primary"
          aria-label={isCompleted ? "Reopen this task" : "Mark this task done"}
          data-testid="checkbox-complete-task"
        />
      )}
      <div className="flex-1 min-w-0">
        {isEditingTitle ? (
          <Input
            ref={titleInputRef}
            data-escape-cancels
            value={titleValue}
            onChange={(e) => setTitleValue(e.target.value)}
            onBlur={handleTitleSave}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleTitleSave();
              if (e.key === "Escape") {
                titleCancelled.current = true;
                setTitleValue(form.getValues("title"));
                setIsEditingTitle(false);
              }
            }}
            aria-label="Task title"
            className="text-xl md:text-[22px] font-semibold border-0 bg-transparent shadow-none p-0 h-[30px] leading-[30px] focus-visible:ring-0"
            data-testid="input-task-title"
          />
        ) : (
          <h2
            className={cn("text-xl md:text-[22px] font-semibold leading-[30px] cursor-text break-words", isCompleted && "line-through text-muted-foreground")}
            onClick={() => {
              titleCancelled.current = false;
              setTitleValue(form.getValues("title"));
              setIsEditingTitle(true);
            }}
            data-testid="text-task-title"
          >
            {titleText}
          </h2>
        )}
        {task?.isRecurring && (
          <span className="text-xs text-muted-foreground flex items-center gap-1"><RotateCcw className="h-3 w-3" />Recurring</span>
        )}
      </div>
    </div>
  );

  const originLine = "flex items-center gap-2 text-[13px] min-w-0";
  const origins = (fromMinute || bookedAgainstItem || sop) && (
    <div className="space-y-1.5">
      {fromMinute && (
        <div className={originLine}>
          <ClipboardList className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
          <span className="text-muted-foreground flex-shrink-0">Agreed in</span>
          <button type="button" className="font-medium hover:underline truncate text-left" onClick={() => leaveFor(`/minutes/${fromMinute.id}`)} data-testid="link-from-minute">
            {fromMinute.title}
          </button>
          {fromMinute.meetingDate && <span className="text-muted-foreground flex-shrink-0">· {auDate(fromMinute.meetingDate)}</span>}
        </div>
      )}
      {bookedAgainstItem && (
        <div className={originLine} data-testid="task-booked-against">
          <CalendarPlus className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
          <span className="text-muted-foreground flex-shrink-0">Booked against</span>
          <button
            type="button"
            className="font-medium hover:underline truncate text-left"
            onClick={() => {
              const pid = bookedAgainstItem.projectId || task?.projectId;
              if (pid) leaveFor(`/projects/${pid}/schedule`);
            }}
            data-testid="booked-against-link"
          >
            {bookedAgainstItem.name}
          </button>
          {bookedAgainstItem.startDate && (
            <span className="text-muted-foreground flex-shrink-0">
              · {auDate(bookedAgainstItem.startDate)}
              {bookedAgainstItem.endDate && auDate(bookedAgainstItem.endDate) !== auDate(bookedAgainstItem.startDate) && ` – ${auDate(bookedAgainstItem.endDate)}`}
            </span>
          )}
        </div>
      )}
      {sop && (
        <div className={originLine} data-testid="task-sop">
          <BookOpen className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
          <span className="text-muted-foreground flex-shrink-0">How to do it</span>
          <button type="button" className="font-medium hover:underline truncate text-left" onClick={() => leaveFor(`/systems?tab=library&doc=${sop.id}`)} data-testid="link-task-sop">
            View SOP: {sop.title || "Untitled"}
          </button>
          <span className="text-muted-foreground flex-shrink-0">{sop.currentVersion > 0 ? `· v${sop.currentVersion}` : "· not approved yet"}</span>
        </div>
      )}
    </div>
  );

  const main = (
    <>
      <div className="space-y-1.5">
        <h3 className={sectionLabel}>Description</h3>
        <Controller
          name="content"
          control={form.control}
          render={({ field }) => (
            <RichTextEditor
              key={descriptionVersion}
              content={field.value}
              onChange={handleDescriptionChange}
              placeholder="Add a description…"
              quiet
              data-testid="editor-description"
            />
          )}
        />
      </div>

      {/* Checklist: a linked checklist's items, or the task's own */}
      {linkedChecklistId ? (
        <div className="space-y-1.5">
          {checklistHeading("Linked checklist", linkedDone, linkedChecklistItems.length)}
          {isLoadingLinkedChecklist && <p className="text-xs text-muted-foreground py-2">Loading checklist…</p>}
          {isLinkedChecklistError && <p className="text-xs text-destructive py-2">Failed to load checklist items. Please try again later.</p>}
          {!isLoadingLinkedChecklist && !isLinkedChecklistError && linkedChecklistItems.map((item) => (
            <label key={item.id} className="flex items-start gap-2.5 py-1.5 font-normal cursor-pointer" data-testid={`linked-checklist-item-${item.id}`}>
              <Checkbox
                className={cn(CHECK, "mt-0.5")}
                checked={item.status === "completed"}
                onCheckedChange={(checked) => updateLinkedChecklistItemMutation.mutate({ itemId: item.id, status: checked ? "completed" : "pending" })}
                data-testid={`checkbox-linked-checklist-${item.id}`}
              />
              <span className="flex-1 min-w-0">
                <span className={cn("text-[13px] block break-words", item.status === "completed" && "text-muted-foreground")}>{item.description}</span>
                {item.groupName && <span className="text-xs text-muted-foreground">{item.groupName}</span>}
              </span>
            </label>
          ))}
          {!isLoadingLinkedChecklist && !isLinkedChecklistError && linkedChecklistItems.length === 0 && (
            <p className="text-xs text-muted-foreground py-2">No checklist items</p>
          )}
        </div>
      ) : (
        <div className="space-y-0.5">
          {checklistHeading("Checklist", checklistDone, checklistItems.length)}
          <DndContext sensors={checklistSensors} collisionDetection={closestCenter} onDragEnd={handleChecklistDragEnd}>
            <SortableContext items={checklistItems.map((item) => item.id || "")} strategy={verticalListSortingStrategy}>
              {checklistItems.map((item) => (
                <SortableChecklistItem
                  key={item.id}
                  item={item}
                  onToggle={handleToggleChecklistItem}
                  onRemove={handleRemoveChecklistItem}
                  onEdit={handleEditChecklistItem}
                  onAssigneeChange={handleChecklistAssigneeChange}
                  assignees={assignees}
                  getUserDisplayName={getUserDisplayName}
                />
              ))}
            </SortableContext>
          </DndContext>
          {showChecklistInput ? (
            <div className="flex items-center gap-2.5 h-8">
              <span className="h-4 w-4 rounded border-[1.5px] border-dashed border-[#CFCAC2] dark:border-[#5A554F] flex-shrink-0" aria-hidden />
              <Input
                ref={checklistInputRef}
                data-escape-cancels
                value={checklistInput}
                onChange={(e) => setChecklistInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") { e.preventDefault(); handleAddChecklistItem(); }
                  if (e.key === "Escape") {
                    setShowChecklistInput(false);
                    setChecklistInput("");
                  }
                }}
                onBlur={() => {
                  if (!checklistInput.trim()) {
                    setShowChecklistInput(false);
                    setChecklistInput("");
                  }
                }}
                placeholder="Checklist item"
                aria-label="New checklist item"
                className="h-7 border-0 bg-transparent p-0 text-base md:text-[13px] shadow-none focus-visible:ring-0"
                autoFocus
                data-testid="input-add-checklist-item"
              />
            </div>
          ) : (
            <button
              type="button"
              className="flex items-center gap-2.5 h-8 text-[13px] text-muted-foreground hover:text-foreground"
              onClick={() => setShowChecklistInput(true)}
              data-testid="button-add-checklist-item"
            >
              <Plus className="h-4 w-4" />Add item
            </button>
          )}
        </div>
      )}

      {task && taskReminders.length > 0 && (
        <div className="space-y-1.5">
          <h3 className={sectionLabel}>Reminders</h3>
          {taskReminders.map((reminder) => {
            const over = reminder.status === "completed" || reminder.status === "dismissed";
            return (
              <div key={reminder.id} className="flex items-center gap-2 py-1 text-[13px]">
                <Bell className={cn("h-3.5 w-3.5 flex-shrink-0", over ? "text-muted-foreground" : "text-amber-500")} />
                <span className={cn("flex-1 min-w-0 truncate", over && "line-through text-muted-foreground")}>{reminder.title}</span>
                <span className="text-xs text-muted-foreground whitespace-nowrap">{auDateTime(reminder.dueAt)}</span>
              </div>
            );
          })}
        </div>
      )}

      {(attachments.length > 0 || pendingAttachments.length > 0) && (
        <div className="space-y-1.5">
          <h3 className={sectionLabel}>
            Attachments {pendingAttachments.length > 0 && !task && `(${pendingAttachments.length} pending)`}
          </h3>
          {attachments.map((attachment: any) => (
            <div key={attachment.id} className="flex items-center gap-2 py-1 group" data-testid={`attachment-${attachment.id}`}>
              <FileText className="h-4 w-4 text-primary flex-shrink-0" />
              <span className="text-[13px] flex-1 truncate">{attachment.fileName}</span>
              <div className={cn("flex items-center gap-1", HOVER_ONLY)}>
                {attachment.webViewLink && (
                  <a
                    href={attachment.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1 hover:bg-muted rounded"
                    aria-label={`Open ${attachment.fileName}`}
                    data-testid={`button-open-attachment-${attachment.id}`}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachmentMutation.mutate(attachment.id)}
                  className="p-1 hover:bg-destructive/10 rounded"
                  aria-label={`Remove ${attachment.fileName}`}
                  data-testid={`button-remove-attachment-${attachment.id}`}
                >
                  <Trash2 className="h-3.5 w-3.5 text-destructive" />
                </button>
              </div>
            </div>
          ))}
          {pendingAttachments.map((attachment, index) => (
            <div key={`pending-${index}`} className="flex items-center gap-2 py-1 group" data-testid={`pending-attachment-${index}`}>
              <FileText className="h-4 w-4 text-muted-foreground flex-shrink-0" />
              <span className="text-[13px] flex-1 truncate text-muted-foreground">{attachment.name}</span>
              <Badge variant="secondary" className="text-xs">Pending</Badge>
              <button
                type="button"
                onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== index))}
                className="p-1 hover:bg-destructive/10 rounded"
                aria-label={`Remove ${attachment.name}`}
                data-testid={`button-remove-pending-${index}`}
              >
                <Trash2 className="h-3.5 w-3.5 text-destructive" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Comments, then the closed history (only once the task exists) */}
      {task?.id && <TaskComments key={task.id} taskId={task.id} users={users} currentUserId={user?.id} />}
    </>
  );

  const createFooter = !task && (
    <div className="flex items-center justify-end gap-2 px-4 md:px-8 py-3 border-t border-border flex-shrink-0">
      <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel">Cancel</Button>
      <Button onClick={form.handleSubmit(onSubmit)} disabled={saveTaskMutation.isPending} data-testid="button-save-task">
        {saveTaskMutation.isPending ? "Saving..." : "Create Task"}
      </Button>
    </div>
  );

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        hideCloseButton
        onOpenAutoFocus={(e) => {
          // Opening a task shouldn't put the cursor on its done box.
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus?.();
        }}
        onEscapeKeyDown={(e) => {
          // Escape in one of these backs out of that edit, not the whole task.
          if (document.activeElement?.closest("[data-escape-cancels]")) e.preventDefault();
        }}
        className={cn(
          "mdt-scope p-0 gap-0 overflow-hidden flex bg-card focus:outline-none",
          isMobile
            ? "flex-col w-full max-w-none h-[100dvh] max-h-[100dvh] rounded-none border-0"
            : "flex-col w-[calc(100vw-48px)] max-w-[960px] h-[700px] max-h-[90vh] rounded-xl border-border",
        )}
        onKeyDown={handleKeyDown}
        data-testid="task-modal-asana"
      >
        <DialogTitle className="sr-only">{task ? titleText : "New task"}</DialogTitle>
        <DialogDescription className="sr-only">Task details, assignee, due date and other properties</DialogDescription>
        <input
          type="file"
          ref={fileInputRef}
          className="hidden"
          multiple
          onChange={handleFileUpload}
          data-testid="file-input-upload"
        />

        {isMobile ? (
          <>
            <div className="h-[52px] flex items-center justify-between gap-2 pl-4 pr-2 border-b border-border flex-shrink-0">
              {crumbs}
              {actions}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 py-4 space-y-5">
              {titleRow}
              {origins}
              <div className="rounded-xl bg-background px-3 py-2" data-testid="task-properties">
                {assigneeField}
                {statusField}
                {priorityField}
                {dueField}
                {advancedToggle("Project, Labels, Time & Advanced")}
                {showAdvanced && <div>{projectField}{labelsField}{timeField}{advancedFields}</div>}
              </div>
              {main}
            </div>
            {createFooter}
          </>
        ) : (
          <div className="flex flex-1 min-h-0">
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="h-[52px] flex items-center px-8 flex-shrink-0">{crumbs}</div>
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-8 pt-2 pb-8 space-y-6">
                {titleRow}
                {origins}
                {main}
              </div>
              {createFooter}
            </div>
            <div className="w-[300px] lg:w-[360px] flex-shrink-0 flex flex-col bg-background border-l border-border">
              <div className="h-[52px] flex items-center justify-end px-4 flex-shrink-0">{actions}</div>
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pb-6" data-testid="task-properties">
                <h3 className="text-[11px] font-semibold text-muted-foreground tracking-[0.02em] h-7 flex items-center">Properties</h3>
                <div className="pl-1.5">
                  {projectField}
                  {assigneeField}
                  {statusField}
                  {priorityField}
                  {labelsField}
                  {dueField}
                  {timeField}
                </div>
                <div className="mt-2 pt-1.5 pl-1.5 border-t border-border">
                  {advancedToggle("Advanced")}
                  {showAdvanced && advancedFields}
                </div>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    <SetReminderDialog
      open={showReminderDialog}
      onOpenChange={setShowReminderDialog}
      linkedItemType="task"
      linkedItemId={task?.id}
      linkedItemTitle={task?.title || form.getValues("title")}
      projectId={projectId || task?.projectId}
      targetUserId={assigneeIds[0] || form.getValues("assigneeId") || task?.assigneeId || undefined}
      onPendingReminder={!task ? (data) => {
        setPendingReminder(data);
        toast({ title: "Reminder will be set when task is saved" });
      } : undefined}
    />

    <DriveFilePicker
      open={showDriveFilePicker}
      onOpenChange={setShowDriveFilePicker}
      onSelect={handleFilesSelected}
      projectId={projectId || task?.projectId}
      multiple={true}
      title="Attach File from Google Drive"
    />

    <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Task</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete "{task?.title}"? This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-cancel-delete">Cancel</AlertDialogCancel>
          <AlertDialogAction 
            onClick={() => {
              if (task && onDelete) {
                onDelete(task.id);
                setShowDeleteConfirm(false);
                onOpenChange(false);
              }
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            data-testid="button-confirm-delete"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
