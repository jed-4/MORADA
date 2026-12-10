import { usePeople } from "@/hooks/use-people";
import { useState, useEffect, useRef } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import TaskComments from "@/components/TaskComments";
import { type Task, type FieldCategoryWithOptions, type Project, type Reminder } from "@shared/schema";
import { MINUTE_ACTION_REFERENCE } from "@shared/minuteActionItems";
import { z } from "zod";
import { format, addDays } from "date-fns";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { RichTextEditor } from "@/components/RichTextEditor";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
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
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Calendar,
  X,
  Paperclip,
  MoreHorizontal,
  Plus,
  GripVertical,
  Bell,
  FileText,
  ExternalLink,
  Trash2,
  ChevronDown,
  ChevronRight,
  User,
  Flag,
  CircleDot,
  FolderOpen,
  Clock,
  RotateCcw,
  Settings2,
  Tag,
  Check,
  Upload,
  HardDrive,
  Lock,
  ClipboardList,
  BookOpen,
  Copy,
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

interface SortableChecklistItemProps {
  item: ChecklistItemData;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onEdit: (id: string, newText: string) => void;
  onAssigneeChange: (id: string, userId: string | undefined, userName: string | undefined) => void;
  assignees: any[];
  getUserDisplayName: (user: any) => string;
  getInitials: (name: string) => string;
}

function SortableChecklistItem({ 
  item, 
  onToggle, 
  onRemove, 
  onEdit,
  onAssigneeChange,
  assignees,
  getUserDisplayName,
  getInitials,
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
      className="flex items-center gap-2 p-2 rounded-md hover:bg-muted/50 group"
      data-testid={`checklist-item-${item.id}`}
    >
      <div
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing touch-none"
      >
        <GripVertical className="h-3 w-3 text-muted-foreground opacity-0 group-hover:opacity-100" />
      </div>
      <Checkbox 
        className="h-4 w-4" 
        checked={item.completed}
        onCheckedChange={() => onToggle(item.id!)}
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
          className="h-6 flex-1 text-sm border-0 shadow-none p-0 focus-visible:ring-0"
          data-testid={`input-edit-checklist-${item.id}`}
        />
      ) : (
        <span
          className={`text-sm flex-1 cursor-text ${item.completed ? 'line-through text-muted-foreground' : ''}`}
          onDoubleClick={startEditing}
          data-testid={`text-checklist-${item.id}`}
        >
          {item.text}
        </span>
      )}
      
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="h-5 w-5 rounded-full hover:bg-muted flex items-center justify-center"
            data-testid={`button-assignee-checklist-${item.id}`}
          >
            {item.assigneeId ? (
              <Avatar className="h-5 w-5 border border-border/50">
                <AvatarFallback className="text-data">
                  {getInitials(item.assigneeName || "")}
                </AvatarFallback>
              </Avatar>
            ) : (
              <User className="h-3 w-3 text-muted-foreground" />
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => onAssigneeChange(item.id!, undefined, undefined)}>
            <span className="text-muted-foreground">Unassigned</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {assignees.length > 0 ? (
            assignees.map((user) => (
              <DropdownMenuItem
                key={user.id}
                onClick={() => onAssigneeChange(item.id!, user.id, getUserDisplayName(user))}
              >
                <Avatar className="h-4 w-4 mr-2">
                  <AvatarFallback className="text-data">
                    {getInitials(getUserDisplayName(user))}
                  </AvatarFallback>
                </Avatar>
                {getUserDisplayName(user)}
                {item.assigneeId === user.id && (
                  <Check className="h-3 w-3 ml-auto" />
                )}
              </DropdownMenuItem>
            ))
          ) : (
            <DropdownMenuItem disabled className="text-xs text-muted-foreground">
              Assign task users first
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      
      <button
        onClick={() => onRemove(item.id!)}
        className="p-1 hover:bg-destructive/10 rounded opacity-0 group-hover:opacity-100"
        data-testid={`button-remove-checklist-${item.id}`}
      >
        <X className="h-3 w-3 text-destructive" />
      </button>
    </div>
  );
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
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);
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

  const { data: fieldCategories = [] } = useQuery<FieldCategoryWithOptions[]>({
    queryKey: ["/api/field-categories"],
  });

  const peopleIncludingArchived = usePeople();

  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  // Fetch checklists for linking to tasks
  const { data: allChecklistGroups = [] } = useQuery<any[]>({
    queryKey: ["/api/checklist-instance-groups"],
  });

  const labelCategory = fieldCategories.find(cat => cat.key === "task.labels");
  const labelOptions = labelCategory?.options || [];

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
    enabled: !!task?.id,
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

  const statusCategory = fieldCategories.find(cat => cat.key === "task.status");
  const statusOptions = statusCategory?.options || [];
  const defaultStatusFromOptions = statusOptions.find(opt => opt.isDefault)?.key || statusOptions[0]?.key;
  const priorityCategory = fieldCategories.find(cat => cat.key === "task.priority");
  const priorityOptions = priorityCategory?.options || [];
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
      dueDate: sourceData?.dueDate ? format(new Date(sourceData.dueDate), "yyyy-MM-dd") : undefined,
      startTime: sourceData?.startTime || undefined,
      endTime: sourceData?.endTime || undefined,
      isRecurring: sourceData?.isRecurring || false,
      recurringType: (sourceData?.recurringType as any) || undefined,
      recurringDays: (sourceData?.recurringDays as number[]) || [],
      includeSaturday: sourceData?.includeSaturday || false,
      includeSunday: sourceData?.includeSunday || false,
      recurringStartDate: sourceData?.recurringStartDate ? format(new Date(sourceData.recurringStartDate), "yyyy-MM-dd") : undefined,
      recurringEndDate: sourceData?.recurringEndDate ? format(new Date(sourceData.recurringEndDate), "yyyy-MM-dd") : undefined,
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
    if (startTime === form.getValues("startTime")) return;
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
        dueDate: effectiveSourceData?.dueDate ? format(new Date(effectiveSourceData.dueDate), "yyyy-MM-dd") : undefined,
        startTime: effectiveSourceData?.startTime || undefined,
        endTime: effectiveSourceData?.endTime || undefined,
        isRecurring: effectiveSourceData?.isRecurring || false,
        recurringType: (effectiveSourceData?.recurringType as any) || undefined,
        recurringDays: (effectiveSourceData?.recurringDays as number[]) || [],
        includeSaturday: effectiveSourceData?.includeSaturday || false,
        includeSunday: effectiveSourceData?.includeSunday || false,
        recurringStartDate: effectiveSourceData?.recurringStartDate ? format(new Date(effectiveSourceData.recurringStartDate), "yyyy-MM-dd") : undefined,
        recurringEndDate: effectiveSourceData?.recurringEndDate ? format(new Date(effectiveSourceData.recurringEndDate), "yyyy-MM-dd") : undefined,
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
        const typingDate = document.activeElement?.getAttribute("data-testid") === "input-due-date";
        if (!typingDescription && newDefaults.content !== current.content) setDescriptionVersion((v) => v + 1);
        form.reset({
          ...newDefaults,
          content: typingDescription ? current.content : newDefaults.content,
          dueDate: typingDate ? current.dueDate : newDefaults.dueDate,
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
    enabled: !!linkedChecklistId,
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
    enabled: !!task?.id,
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

  const weekDays = [
    { label: "M", value: 1 },
    { label: "T", value: 2 },
    { label: "W", value: 3 },
    { label: "T", value: 4 },
    { label: "F", value: 5 },
    { label: "S", value: 6 },
    { label: "S", value: 0 },
  ];

  const selectedDays = form.watch("recurringDays");
  const toggleDay = (day: number) => {
    const current = selectedDays || [];
    if (current.includes(day)) {
      setFields({ recurringDays: current.filter(d => d !== day) });
    } else {
      setFields({ recurringDays: [...current, day] });
    }
  };

  const assigneeIds = form.watch("assigneeIds") || [];
  // Resolved against archived people too, so a task assigned to someone who has
  // since left still shows their name rather than nobody.
  const assignees = assigneeIds.map((id: string) => peopleIncludingArchived.byId.get(id)).filter(Boolean) as any[];
  const legacyAssigneeId = form.watch("assigneeId");
  const assignee = legacyAssigneeId ? peopleIncludingArchived.byId.get(legacyAssigneeId) : undefined; // Legacy fallback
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

  const getInitials = (name: string) => name?.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2) || '?';

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        onEscapeKeyDown={(e) => {
          // Escape in one of these backs out of that edit, not the whole task.
          if (document.activeElement?.closest("[data-escape-cancels]")) e.preventDefault();
        }}
        className="max-w-4xl p-0 gap-0 rounded-lg overflow-hidden flex flex-col max-h-[85vh]"
        onKeyDown={handleKeyDown}
        data-testid="task-modal-asana"
      >
        <DialogTitle className="sr-only">
          {task ? "Edit Task" : "Create Task"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Edit task details, assignee, due date, and other properties
        </DialogDescription>

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-3 border-b bg-muted/30">
          <div className="flex items-center gap-3">
            {task && (
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={isCompleted}
                  onCheckedChange={(checked) => handleDoneChange(!!checked)}
                  className="h-5 w-5"
                  data-testid="checkbox-complete-task"
                />
                {task.isRecurring && (
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <RotateCcw className="h-3 w-3" />
                    Recurring
                  </span>
                )}
              </div>
            )}
            <span className="text-sm font-medium text-muted-foreground">
              {task ? "Edit Task" : "New Task"}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setShowReminderDialog(true)}
              title={pendingReminder ? "Reminder pending" : "Set Reminder"}
              data-testid="button-set-reminder"
            >
              <Bell className={`h-4 w-4 ${pendingReminder ? "text-amber-500" : ""}`} />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Attach File"
                  data-testid="button-attach-file"
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem 
                  onClick={() => fileInputRef.current?.click()}
                  data-testid="menu-item-upload-file"
                >
                  <Upload className="h-4 w-4 mr-2" />
                  Upload File
                </DropdownMenuItem>
                <DropdownMenuItem 
                  onClick={() => setShowDriveFilePicker(true)}
                  data-testid="menu-item-google-drive"
                >
                  <HardDrive className="h-4 w-4 mr-2" />
                  From Google Drive
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <input
              type="file"
              ref={fileInputRef}
              className="hidden"
              multiple
              onChange={handleFileUpload}
              data-testid="file-input-upload"
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" data-testid="button-more-actions">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {task && (
                  <DropdownMenuItem onClick={() => setShowReminderDialog(true)} data-testid="menu-item-set-reminder">
                    <Bell className="h-4 w-4 mr-2" />
                    Set Reminder
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem 
                  onClick={() => {
                    if (task && onDuplicate) {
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
                      onOpenChange(false);
                      onDuplicate(duplicateData);
                    }
                  }}
                  data-testid="menu-item-duplicate"
                >
                  <Copy className="h-4 w-4 mr-2" />
                  Duplicate
                </DropdownMenuItem>
                {task && onDelete && (
                  <DropdownMenuItem 
                    className="text-destructive focus:text-destructive"
                    onClick={() => setShowDeleteConfirm(true)}
                    data-testid="menu-item-delete"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Origin of this task, when it came from somewhere else in Morada */}
        {fromMinute && (
          <div className="flex items-center gap-2 px-6 py-2 border-b bg-muted/10 text-sm">
            <ClipboardList className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            <span className="text-muted-foreground flex-shrink-0">Agreed in</span>
            <button
              type="button"
              className="font-medium hover:underline truncate text-left"
              onClick={() => {
                // Close before the route change: navigating first unmounts this
                // modal's parent mid-exit and leaves the dialog stranded over
                // the destination page.
                onOpenChange(false);
                setTimeout(() => navigate(`/minutes/${fromMinute.id}`), 0);
              }}
              data-testid="link-from-minute"
            >
              {fromMinute.title}
            </button>
            {fromMinute.meetingDate && (
              <span className="text-muted-foreground flex-shrink-0">
                · {format(new Date(fromMinute.meetingDate), "d MMM yyyy")}
              </span>
            )}
          </div>
        )}

        {sop && (
          <div className="flex items-center gap-2 px-6 py-2 border-b bg-muted/10 text-sm" data-testid="task-sop">
            <BookOpen className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            <span className="text-muted-foreground flex-shrink-0">How to do it</span>
            <button
              type="button"
              className="font-medium hover:underline truncate text-left"
              onClick={() => {
                // Same close-then-navigate order as the minutes link above.
                onOpenChange(false);
                setTimeout(() => navigate(`/systems?tab=library&doc=${sop.id}`), 0);
              }}
              data-testid="link-task-sop"
            >
              View SOP: {sop.title || "Untitled"}
            </button>
            {sop.currentVersion > 0 && (
              <span className="text-muted-foreground flex-shrink-0">· v{sop.currentVersion}</span>
            )}
            {sop.currentVersion === 0 && (
              <span className="text-muted-foreground flex-shrink-0">· not approved yet</span>
            )}
          </div>
        )}

        {/* Main Content - Two Columns */}
        <div className="flex flex-1 overflow-hidden">
          {/* Left Column - Main Content */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Task Title - Editable */}
            <div className="space-y-1">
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
                  className="text-xl md:text-xl font-semibold border-0 shadow-none p-0 h-auto leading-tight focus-visible:ring-0"
                  data-testid="input-task-title"
                />
              ) : (
                <h2
                  className={`text-xl font-semibold leading-tight cursor-pointer hover:text-primary ${isCompleted ? 'line-through text-muted-foreground' : ''}`}
                  onClick={() => {
                    titleCancelled.current = false;
                    setTitleValue(form.watch("title"));
                    setIsEditingTitle(true);
                  }}
                  data-testid="text-task-title"
                >
                  {form.watch("title") || "Untitled Task"}
                </h2>
              )}
            </div>

            {/* Description */}
            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Description</label>
              <Controller
                name="content"
                control={form.control}
                render={({ field }) => (
                  <RichTextEditor
                    key={descriptionVersion}
                    content={field.value}
                    onChange={handleDescriptionChange}
                    placeholder="Add a description..."
                    className="min-h-[120px]"
                    verticalToolbar
                    toolbarSide="right"
                    data-testid="editor-description"
                  />
                )}
              />
            </div>

            {/* Reminders linked to this task */}
            {task && taskReminders.length > 0 && (
              <div className="space-y-2">
                <label className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                  <Bell className="h-3.5 w-3.5" />
                  Reminders
                </label>
                <div className="space-y-1">
                  {taskReminders.map((reminder) => (
                    <div
                      key={reminder.id}
                      className="flex items-center gap-2 p-2 rounded-md bg-muted/30 text-sm"
                    >
                      <Bell className={`h-3.5 w-3.5 flex-shrink-0 ${
                        reminder.status === 'completed' || reminder.status === 'dismissed' 
                          ? 'text-muted-foreground' 
                          : 'text-amber-500'
                      }`} />
                      <span className={`flex-1 ${
                        reminder.status === 'completed' || reminder.status === 'dismissed' 
                          ? 'line-through text-muted-foreground' 
                          : ''
                      }`}>
                        {reminder.title}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {reminder.dueAt ? format(new Date(reminder.dueAt), "MMM d, h:mm a") : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Checklist - shows linked checklist items OR inline checklist */}
            <div className="space-y-3">
              {linkedChecklistId ? (
                <>
                  {/* Linked Checklist View */}
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                      <ClipboardList className="h-4 w-4" />
                      Linked Checklist
                    </label>
                    {!isLoadingLinkedChecklist && (
                      <span className="text-xs text-muted-foreground">
                        {linkedChecklistItems.filter(i => i.status === "completed").length}/{linkedChecklistItems.length}
                      </span>
                    )}
                  </div>
                  
                  <div className="space-y-1 max-h-[300px] overflow-y-auto">
                    {isLoadingLinkedChecklist ? (
                      <div className="flex items-center gap-2 py-4 justify-center text-muted-foreground">
                        <div className="animate-spin h-4 w-4 border-2 border-primary border-t-transparent rounded-full" />
                        <span className="text-xs">Loading checklist...</span>
                      </div>
                    ) : isLinkedChecklistError ? (
                      <div className="py-4 text-center">
                        <p className="text-xs text-destructive">Failed to load checklist items</p>
                        <p className="text-xs text-muted-foreground mt-1">Please try again later</p>
                      </div>
                    ) : (
                      <>
                        {linkedChecklistItems.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center gap-2 p-2 rounded-md hover:bg-muted/50 group"
                            data-testid={`linked-checklist-item-${item.id}`}
                          >
                            <Checkbox 
                              className="h-4 w-4" 
                              checked={item.status === "completed"}
                              onCheckedChange={(checked) => {
                                updateLinkedChecklistItemMutation.mutate({
                                  itemId: item.id,
                                  status: checked ? "completed" : "pending"
                                });
                              }}
                              data-testid={`checkbox-linked-checklist-${item.id}`}
                            />
                            <div className="flex-1 min-w-0">
                              <span className={`text-sm block ${item.status === "completed" ? 'line-through text-muted-foreground' : ''}`}>
                                {item.description}
                              </span>
                              {item.groupName && (
                                <span className="text-xs text-muted-foreground">{item.groupName}</span>
                              )}
                            </div>
                          </div>
                        ))}
                        
                        {linkedChecklistItems.length === 0 && (
                          <p className="text-xs text-muted-foreground italic py-2">No checklist items</p>
                        )}
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Inline Checklist View */}
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium text-muted-foreground">Checklist</label>
                    <div className="flex items-center gap-2">
                      {checklistItems.length > 0 && (
                        <span className="text-xs text-muted-foreground">
                          {checklistItems.filter(i => i.completed).length}/{checklistItems.length}
                        </span>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => setShowChecklistInput(true)}
                        data-testid="button-add-checklist-item"
                      >
                        <Plus className="h-3 w-3 mr-1" />
                        Add
                      </Button>
                    </div>
                  </div>
                  
                  {(checklistItems.length > 0 || showChecklistInput) && (
                    <div className="space-y-1">
                      <DndContext
                        sensors={checklistSensors}
                        collisionDetection={closestCenter}
                        onDragEnd={handleChecklistDragEnd}
                      >
                        <SortableContext
                          items={checklistItems.map(item => item.id || '')}
                          strategy={verticalListSortingStrategy}
                        >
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
                              getInitials={getInitials}
                            />
                          ))}
                        </SortableContext>
                      </DndContext>

                      {showChecklistInput && (
                        <div className="flex items-center gap-2 p-2">
                          <Input
                            ref={checklistInputRef}
                            data-escape-cancels
                            value={checklistInput}
                            onChange={(e) => setChecklistInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleAddChecklistItem();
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
                            placeholder="Checklist item..."
                            className="h-8 text-sm"
                            autoFocus
                            data-testid="input-add-checklist-item"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Attachments */}
            {(attachments.length > 0 || pendingAttachments.length > 0) && (
              <div className="space-y-3">
                <label className="text-sm font-medium text-muted-foreground">
                  Attachments {pendingAttachments.length > 0 && !task && `(${pendingAttachments.length} pending)`}
                </label>
                <div className="space-y-2">
                  {attachments.map((attachment: any) => (
                    <div
                      key={attachment.id}
                      className="flex items-center gap-2 p-2 rounded-md border hover:bg-muted/50 group"
                      data-testid={`attachment-${attachment.id}`}
                    >
                      <FileText className="h-4 w-4 text-primary flex-shrink-0" />
                      <span className="text-sm flex-1 truncate">{attachment.fileName}</span>
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100">
                        {attachment.webViewLink && (
                          <a
                            href={attachment.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1 hover:bg-muted rounded"
                            data-testid={`button-open-attachment-${attachment.id}`}
                          >
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          onClick={() => removeAttachmentMutation.mutate(attachment.id)}
                          className="p-1 hover:bg-destructive/10 rounded"
                          data-testid={`button-remove-attachment-${attachment.id}`}
                        >
                          <Trash2 className="h-3 w-3 text-destructive" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingAttachments.map((attachment, index) => (
                    <div
                      key={`pending-${index}`}
                      className="flex items-center gap-2 p-2 rounded-md border border-dashed hover:bg-muted/50 group"
                      data-testid={`pending-attachment-${index}`}
                    >
                      <FileText className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                      <span className="text-sm flex-1 truncate text-muted-foreground">{attachment.name}</span>
                      <Badge variant="secondary" className="text-xs">Pending</Badge>
                      <button
                        onClick={() => setPendingAttachments(prev => prev.filter((_, i) => i !== index))}
                        className="p-1 hover:bg-destructive/10 rounded opacity-0 group-hover:opacity-100"
                        data-testid={`button-remove-pending-${index}`}
                      >
                        <Trash2 className="h-3 w-3 text-destructive" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Comments thread (only for saved tasks) */}
            {task?.id && (
              <TaskComments taskId={task.id} users={users} currentUserId={user?.id} />
            )}
          </div>

          {/* Right Column - Properties Sidebar */}
          <div className="w-72 border-l bg-muted/20 overflow-y-auto">
            <div className="p-4 space-y-4">
              {/* Project / Business */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <FolderOpen className="h-3 w-3" />
                  Assign To
                </label>
                <Select
                  value={form.watch("scope") === "business" ? "business" : (form.watch("projectId") || "")}
                  onValueChange={(value) => {
                    if (value === "business") {
                      setFields({ scope: "business", projectId: undefined }, { scope: "business", projectId: null });
                    } else if (value) {
                      setFields({ scope: "project", projectId: value });
                    }
                  }}
                >
                  <SelectTrigger className="h-9" data-testid="select-project">
                    <SelectValue placeholder="Select project or business..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="business">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-primary" />
                        <span className="font-medium">{businessLabel}</span>
                      </div>
                    </SelectItem>
                    <div className="h-px bg-border my-1" />
                    {projects.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        <div className="flex items-center gap-2">
                          <div 
                            className="w-2 h-2 rounded-full" 
                            style={{ backgroundColor: project.color || '#6b7280' }}
                          />
                          {project.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Assignee */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <User className="h-3 w-3" />
                  Assignee
                </label>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      className="w-full justify-start h-9 font-normal"
                      data-testid="button-select-assignee"
                    >
                      {assignees.length > 0 ? (
                        <div className="flex items-center gap-2">
                          <div className="flex -space-x-2">
                            {assignees.slice(0, 3).map((user) => (
                              <Avatar key={user.id} className="h-5 w-5 border-2 border-background">
                                <AvatarFallback className="text-data">
                                  {getInitials(getUserDisplayName(user))}
                                </AvatarFallback>
                              </Avatar>
                            ))}
                            {assignees.length > 3 && (
                              <div className="h-5 w-5 rounded-full bg-muted flex items-center justify-center text-data border-2 border-background">
                                +{assignees.length - 3}
                              </div>
                            )}
                          </div>
                          <span className="truncate text-xs">
                            {assignees.length === 1 
                              ? getUserDisplayName(assignees[0]) 
                              : `${assignees.length} assigned`}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Unassigned</span>
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="w-56">
                    {users.map((user) => {
                      const isSelected = assigneeIds.includes(user.id);
                      return (
                        <DropdownMenuItem
                          key={user.id}
                          onClick={(e) => {
                            e.preventDefault();
                            const currentIds = form.watch("assigneeIds") || [];
                            let newIds: string[];
                            if (isSelected) {
                              newIds = currentIds.filter((id: string) => id !== user.id);
                            } else {
                              newIds = [...currentIds, user.id];
                            }
                            setAssignees(newIds);
                          }}
                        >
                          <Checkbox 
                            checked={isSelected} 
                            className="mr-2 pointer-events-none"
                          />
                          <Avatar className="h-5 w-5 mr-2">
                            <AvatarFallback className="text-data">
                              {getInitials(getUserDisplayName(user))}
                            </AvatarFallback>
                          </Avatar>
                          <span className="flex-1 truncate">{getUserDisplayName(user)}</span>
                          {/* A client is assignable on their own project, but
                              must never be mistaken for a staff member. */}
                          {user.isClient && (
                            <Badge variant="secondary" className="ml-2 text-[10px] px-1 py-0 h-4 flex-shrink-0">
                              Client
                            </Badge>
                          )}
                        </DropdownMenuItem>
                      );
                    })}
                    {assigneeIds.length > 0 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem 
                          onClick={() => {
                            setAssignees([]);
                          }}
                        >
                          <span className="text-muted-foreground">Clear All</span>
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {/* Status */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <CircleDot className="h-3 w-3" />
                  Status
                </label>
                <Select
                  value={form.watch("status")}
                  onValueChange={(value) => {
                    if (!value) return;
                    if (task) rememberOpenStatus(task.id, form.getValues("status"), statusOptions);
                    setFields({ status: value });
                  }}
                >
                  <SelectTrigger className="h-9" data-testid="select-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statusOptions.map((option) => (
                      <SelectItem key={option.key} value={option.key}>
                        <div className="flex items-center gap-2">
                          <div 
                            className="w-2 h-2 rounded-full" 
                            style={{ backgroundColor: option.color || '#6b7280' }}
                          />
                          {option.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Priority */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Flag className="h-3 w-3" />
                  Priority
                </label>
                <Select
                  value={form.watch("priority")}
                  onValueChange={(value) => value && setFields({ priority: value })}
                >
                  <SelectTrigger className="h-9" data-testid="select-priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {priorityOptions.map((option) => (
                      <SelectItem key={option.key} value={option.key}>
                        {option.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Labels */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Tag className="h-3 w-3" />
                  Labels
                </label>
                <div className="flex flex-wrap gap-2 mb-2">
                  {selectedLabels.map((name) => {
                    const label = labelOptions.find(l => l.name === name) ?? { id: name, name, color: null };
                    return (
                      <div key={label.id} className="flex items-center gap-0.5" data-testid={`label-tag-${label.id}`}>
                        <Badge variant="secondary">
                          <div className="w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: label.color || '#6b7280' }} />
                          {label.name}
                        </Badge>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setLabels(selectedLabels.filter(l => l !== name))}
                          data-testid={`button-remove-tag-${label.id}`}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <Select
                  value=""
                  onValueChange={(value) => {
                    const name = labelOptions.find(l => l.id === value)?.name;
                    if (name && !selectedLabels.includes(name)) setLabels([...selectedLabels, name]);
                  }}
                >
                  <SelectTrigger className="h-9" data-testid="select-labels">
                    <SelectValue placeholder="Add label..." />
                  </SelectTrigger>
                  <SelectContent>
                    {labelOptions.filter(l => l.isActive && !selectedLabels.includes(l.name)).length === 0 ? (
                      <div className="px-2 py-1.5 text-sm text-muted-foreground">No more labels available</div>
                    ) : (
                      labelOptions.filter(l => l.isActive && !selectedLabels.includes(l.name)).map((label) => (
                        <SelectItem key={label.id} value={label.id}>
                          <div className="flex items-center gap-2">
                            <div 
                              className="w-2 h-2 rounded-full" 
                              style={{ backgroundColor: label.color || '#6b7280' }}
                            />
                            {label.name}
                          </div>
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>

              {/* Due Date */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Calendar className="h-3 w-3" />
                  Due Date
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    type="date"
                    value={form.watch("dueDate") || ""}
                    onChange={(e) => {
                      const dueDate = e.target.value;
                      form.setValue("dueDate", dueDate, { shouldDirty: true, shouldTouch: true });
                      // Typing a year passes through 0002, 0020 and 0202; a part-typed
                      // date reads as "". Neither is a date to save.
                      if (dueDate && Number(dueDate.slice(0, 4)) >= 2000) persist({ dueDate });
                    }}
                    onBlur={(e) => {
                      if (!e.target.value && task?.dueDate) persist({ dueDate: null });
                    }}
                    className="h-9 flex-1"
                    data-testid="input-due-date"
                  />
                  <button
                    type="button"
                    className="h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 text-muted-foreground shrink-0"
                    onClick={() => setFields({ dueDate: format(new Date(), "yyyy-MM-dd") })}
                    data-testid="button-due-today"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className="h-7 px-2 text-xs border rounded-md hover-elevate active-elevate-2 text-muted-foreground shrink-0"
                    onClick={() => setFields({ dueDate: format(addDays(new Date(), 1), "yyyy-MM-dd") })}
                    data-testid="button-due-tomorrow"
                  >
                    Tmrw
                  </button>
                  {form.watch("dueDate") && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      onClick={() => setFields({ dueDate: "" }, { dueDate: null })}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Time Range */}
              <div className="space-y-2">
                <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                  <Clock className="h-3 w-3" />
                  Time
                </label>
                <div className="flex items-center gap-2">
                  <Controller
                    name="startTime"
                    control={form.control}
                    render={({ field }) => (
                      <TimeSelect
                        value={field.value}
                        onChange={handleStartTimeChange}
                        placeholder="Start"
                        className="flex-1"
                        data-testid="input-start-time"
                      />
                    )}
                  />
                  <span className="text-muted-foreground">-</span>
                  <Controller
                    name="endTime"
                    control={form.control}
                    render={({ field }) => (
                      <TimeSelect
                        value={field.value}
                        onChange={(endTime) => setFields({ endTime })}
                        placeholder="End"
                        className="flex-1"
                        data-testid="input-end-time"
                      />
                    )}
                  />
                  {(form.watch("startTime") || form.watch("endTime")) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="shrink-0"
                      title="Clear time"
                      onClick={() => setFields(
                        { startTime: undefined, endTime: undefined },
                        { startTime: null, endTime: null },
                      )}
                      data-testid="button-clear-time"
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  )}
                </div>
              </div>

              {/* Advanced Options - Collapsible */}
              <Collapsible open={showAdvanced} onOpenChange={setShowAdvanced}>
                <CollapsibleTrigger asChild>
                  <Button variant="ghost" className="w-full justify-between h-8 px-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Settings2 className="h-3 w-3" />
                      Advanced
                    </span>
                    {showAdvanced ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-4 pt-3">
                  {/* Private Task Toggle */}
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                      <Lock className="h-3 w-3" />
                      Private Task
                    </label>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={form.watch("isPrivate")}
                        onCheckedChange={(checked) => setFields({ isPrivate: checked })}
                        data-testid="switch-private-task"
                      />
                      <span className="text-xs text-muted-foreground">
                        {form.watch("isPrivate") ? "Only the people assigned, whoever created it and admins can see this task" : "Visible to all team members"}
                      </span>
                    </div>
                  </div>

                  {/* Linked Checklist */}
                  <div className="space-y-2">
                    <label className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                      <ClipboardList className="h-3 w-3" />
                      Linked Checklist
                    </label>
                    <Select
                      value={form.watch("checklistInstanceId") || "none"}
                      onValueChange={(value) => {
                        const checklistInstanceId = value === "none" ? null : value;
                        setFields({ checklistInstanceId }, {
                          checklistInstanceId,
                          checklistInstanceName: checklistGroups.find((g: any) => g.id === checklistInstanceId)?.name ?? null,
                        });
                      }}
                    >
                      <SelectTrigger className="h-9" data-testid="select-linked-checklist">
                        <SelectValue placeholder="Select checklist..." />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">
                          <span className="text-muted-foreground">None</span>
                        </SelectItem>
                        {checklistGroups.length > 0 && <div className="h-px bg-border my-1" />}
                        {checklistGroups.map((group) => (
                          <SelectItem key={group.id} value={group.id}>
                            <div className="flex items-center gap-2">
                              <ClipboardList className="h-3 w-3 text-muted-foreground" />
                              <span className="truncate">{group.instanceName} / {group.name}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Recurring */}
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        checked={form.watch("isRecurring")}
                        onCheckedChange={(checked) => setFields(checked
                          // "Weekly" is what the picker shows, so it has to be what's saved:
                          // a repeat with no type never repeated.
                          ? { isRecurring: true, recurringType: form.getValues("recurringType") ?? "weekly" }
                          : { isRecurring: false })}
                        data-testid="checkbox-repeats"
                      />
                      <label className="text-xs font-medium flex items-center gap-1.5">
                        <RotateCcw className="h-3 w-3" />
                        Repeats
                      </label>
                    </div>
                    
                    {form.watch("isRecurring") && (
                      <div className="space-y-3 pl-6">
                        <Select
                          value={form.watch("recurringType") || "weekly"}
                          onValueChange={(value) => value && setFields({ recurringType: value as any })}
                        >
                          <SelectTrigger >
                            <SelectValue placeholder="Weekly" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="daily">Daily</SelectItem>
                            <SelectItem value="weekly">Weekly</SelectItem>
                            <SelectItem value="monthly">Monthly</SelectItem>
                          </SelectContent>
                        </Select>

                        {/* Daily - Time and Include Weekends */}
                        {form.watch("recurringType") === "daily" && (
                          <div className="space-y-2">
                            <div className="flex items-end gap-3">
                              <div className="space-y-1">
                                <label className="text-data font-medium text-muted-foreground">Time</label>
                                <Controller
                                  name="startTime"
                                  control={form.control}
                                  render={({ field }) => (
                                    <TimeSelect
                                      value={field.value}
                                      onChange={handleStartTimeChange}
                                      placeholder="Time"
                                      className="h-8 text-xs w-28"
                                      showIcon={false}
                                      data-testid="input-daily-time"
                                    />
                                  )}
                                />
                              </div>
                              <div className="flex items-center gap-3 pb-1">
                                <div className="flex items-center gap-1.5">
                                  <Checkbox
                                    checked={form.watch("includeSaturday")}
                                    onCheckedChange={(checked) => setFields({ includeSaturday: !!checked })}
                                    data-testid="checkbox-include-saturday"
                                  />
                                  <label className="text-data text-muted-foreground">Inc. Sat</label>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <Checkbox
                                    checked={form.watch("includeSunday")}
                                    onCheckedChange={(checked) => setFields({ includeSunday: !!checked })}
                                    data-testid="checkbox-include-sunday"
                                  />
                                  <label className="text-data text-muted-foreground">Inc. Sun</label>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Weekly - Days and Time per day */}
                        {form.watch("recurringType") === "weekly" && (
                          <div className="space-y-2">
                            <div>
                              <label className="text-data font-medium text-muted-foreground">Days</label>
                              <div className="flex gap-1 mt-1">
                                {weekDays.map((day) => (
                                  <button
                                    key={day.value}
                                    type="button"
                                    onClick={() => toggleDay(day.value)}
                                    className={`h-6 w-6 rounded-full text-data font-medium transition-colors ${
                                      selectedDays?.includes(day.value)
                                        ? "bg-primary text-primary-foreground"
                                        : "bg-muted hover:bg-muted/80"
                                    }`}
                                    data-testid={`button-day-${day.value}`}
                                  >
                                    {day.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {selectedDays && selectedDays.length > 0 && (
                              <div className="space-y-1">
                                <label className="text-data font-medium text-muted-foreground">Start Times</label>
                                <div className="grid grid-cols-2 gap-1.5">
                                  {selectedDays.sort((a, b) => a - b).map((dayValue) => {
                                    const dayLabel = weekDays.find(d => d.value === dayValue)?.label || "";
                                    const schedule = form.watch("recurringSchedule")?.find((s: any) => s.dayOfWeek === dayValue);
                                    
                                    return (
                                      <div key={dayValue} className="flex items-center gap-1.5 px-2 py-1 bg-muted/30 rounded border">
                                        <span className="text-data font-medium w-6">{dayLabel}</span>
                                        <TimeSelect
                                          value={schedule?.startTime || ""}
                                          onChange={(value) => {
                                            const currentSchedule = form.watch("recurringSchedule") || [];
                                            const existing = currentSchedule.findIndex((s: any) => s.dayOfWeek === dayValue);
                                            let newSchedule;
                                            if (existing >= 0) {
                                              newSchedule = [...currentSchedule];
                                              newSchedule[existing] = { ...newSchedule[existing], startTime: value };
                                            } else {
                                              newSchedule = [...currentSchedule, { dayOfWeek: dayValue, startTime: value, duration: 60 }];
                                            }
                                            form.setValue("recurringSchedule", newSchedule, { shouldDirty: true, shouldTouch: true });
                                          }}
                                          placeholder="Time"
                                          className="h-7 text-data flex-1"
                                          showIcon={false}
                                          data-testid={`input-time-${dayLabel.toLowerCase()}`}
                                        />
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Monthly - Day of month and Time */}
                        {form.watch("recurringType") === "monthly" && (
                          <div className="flex items-end gap-3">
                            <div className="space-y-1">
                              <label className="text-data font-medium text-muted-foreground">Day of Month</label>
                              <Select
                                value={String(form.watch("dueDayOfMonth") || 1)}
                                onValueChange={(value) => form.setValue("dueDayOfMonth", parseInt(value), { shouldDirty: true, shouldTouch: true })}
                              >
                                <SelectTrigger className="w-20" data-testid="select-day-of-month">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent className="max-h-[200px]">
                                  {Array.from({ length: 31 }, (_, i) => (
                                    <SelectItem key={i + 1} value={String(i + 1)} className="text-xs">
                                      {i + 1}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <label className="text-data font-medium text-muted-foreground">Time</label>
                              <Controller
                                name="startTime"
                                control={form.control}
                                render={({ field }) => (
                                  <TimeSelect
                                    value={field.value}
                                    onChange={handleStartTimeChange}
                                    placeholder="Time"
                                    className="h-8 text-xs w-28"
                                    showIcon={false}
                                    data-testid="input-monthly-time"
                                  />
                                )}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>
        </div>

        {/* Footer - Sticky */}
        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t bg-muted/30">
          {task ? (
            <>
              <span className="mr-auto text-xs text-muted-foreground" data-testid="text-task-save-state">
                {saving ? "Saving…" : "Changes save automatically"}
              </span>
              <Button onClick={() => handleOpenChange(false)} data-testid="button-close-task">
                Close
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel">
                Cancel
              </Button>
              <Button
                onClick={form.handleSubmit(onSubmit)}
                disabled={saveTaskMutation.isPending}
                data-testid="button-save-task"
              >
                {saveTaskMutation.isPending ? "Saving..." : "Create Task"}
              </Button>
            </>
          )}
        </div>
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
