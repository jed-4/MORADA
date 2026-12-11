import { Button } from "@/components/ui/button";
import { MoreVertical, X, Settings, GripVertical, Pencil } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Widget, WidgetAccent, WidgetTitleAction } from "@/types/widgets";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState, useRef, useCallback, useEffect, type ReactNode, type CSSProperties } from "react";
import { WidgetCard } from "@/components/ui/WidgetCard";
import { getDashboardWidgetDefinition, type DashboardVariant } from "./DashboardWidgetRegistry";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Shared grid-resize math (8-column grid, 16px gap, min height 150px)
// ---------------------------------------------------------------------------

const GRID_GAP = 16;
const GRID_COLUMNS = 8;
const MIN_WIDGET_HEIGHT = 150;

function getGridMetrics(gridContainer: HTMLElement) {
  const containerRect = gridContainer.getBoundingClientRect();
  const columnWidth = (containerRect.width - (GRID_COLUMNS - 1) * GRID_GAP) / GRID_COLUMNS;
  return { columnWidth, gap: GRID_GAP };
}

function snapToColumns(targetWidth: number, columnWidth: number, gap: number) {
  const columns = Math.round((targetWidth + gap) / (columnWidth + gap));
  return Math.max(1, Math.min(GRID_COLUMNS, columns));
}

// ---------------------------------------------------------------------------
// Props (discriminated union — one container, three dashboard variants)
// ---------------------------------------------------------------------------

interface ProjectVariantProps {
  variant: "project";
  widget: Widget;
  children: ReactNode;
  onUpdate?: (widget: Widget) => void;
  onRemove?: (widgetId: string) => void;
  onConfigure?: (widgetId: string) => void;
  isConfiguring?: boolean;
  headerActions?: ReactNode;
  titleAction?: WidgetTitleAction | null;
}

interface PersonalVariantProps {
  variant: "personal";
  title: string;
  icon?: ReactNode;
  accent?: WidgetAccent;
  children: ReactNode;
  /** Widget-supplied header buttons (matches the project variant). */
  headerActions?: ReactNode;
  titleAction?: WidgetTitleAction | null;
  onRemove?: () => void;
  onConfigure?: () => void;
  dragHandleProps?: Record<string, unknown>;
  onResizeEnd?: (columns: number, height: number) => void;
  dimensions?: { columns?: number; height?: number };
  isResizing?: boolean;
  setIsResizing?: (value: boolean) => void;
  themeClassName?: string;
  themeStyleOverride?: CSSProperties;
  locked?: boolean;
  lockedMessage?: string;
}

interface BusinessVariantProps {
  variant: "business";
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  onRemove?: () => void;
  onConfigure?: () => void;
  dragHandleProps?: Record<string, any>;
  dimensions?: { columns?: number; height?: number };
  isResizing?: boolean;
  setIsResizing?: (v: boolean) => void;
  onResizeEnd?: (columns: number, height: number) => void;
  themeClassName?: string;
  themeStyleOverride?: CSSProperties;
  accent?: WidgetAccent;
  locked?: boolean;
  lockedMessage?: string;
  headerExtra?: ReactNode;
  titleAction?: WidgetTitleAction | null;
  /**
   * Additional menu items rendered inside the ⋯ dropdown, immediately
   * before the Remove entry. Surrounding separators are added automatically.
   */
  extraMenuItems?: ReactNode;
  /** Shows "Rename" in the ⋮ menu; an empty name goes back to defaultTitle. */
  onRename?: (title: string) => void;
  defaultTitle?: string;
}

export type DashboardWidgetContainerProps =
  | ProjectVariantProps
  | PersonalVariantProps
  | BusinessVariantProps;

export default function DashboardWidgetContainer(props: DashboardWidgetContainerProps) {
  if (props.variant === "project") return <ProjectContainer {...props} />;
  if (props.variant === "personal") return <PersonalContainer {...props} />;
  return <BusinessContainer {...props} />;
}

// ---------------------------------------------------------------------------
// Project variant — self-sortable container with resize preview overlay
// ---------------------------------------------------------------------------

// Resize overlay that shows during drag
function ResizeOverlay({
  columns,
  height,
  visible,
}: {
  columns: number;
  height: number;
  visible: boolean;
}) {
  if (!visible) return null;

  return (
    <div className="fixed inset-0 pointer-events-none z-[100]" style={{ cursor: "se-resize" }}>
      <div className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-primary text-primary-foreground px-3 py-1.5 rounded-md shadow-lg text-sm font-medium">
        {columns} col × {Math.round(height)}px
      </div>
    </div>
  );
}

// Resize handle component (project variant)
function ProjectResizeHandle({
  onResize,
  onResizeStart,
  onResizeEnd,
}: {
  onResize: (width: number, height: number, columns: number) => void;
  onResizeStart: () => void;
  onResizeEnd: (columns: number, height: number) => void;
}) {
  const [isResizing, setIsResizing] = useState(false);
  const [previewColumns, setPreviewColumns] = useState(4);
  const [previewHeight, setPreviewHeight] = useState(200);
  const startPosRef = useRef<{ x: number; y: number; width: number; height: number; columnWidth: number; gap: number } | null>(null);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();

      const parentCard = (e.target as HTMLElement).closest('[data-testid^="widget-"]') as HTMLElement;
      if (!parentCard) return;

      const gridContainer = parentCard.closest(".grid") as HTMLElement;
      if (!gridContainer) {
        console.warn("No grid container found - resize disabled");
        return;
      }

      const rect = parentCard.getBoundingClientRect();
      const { columnWidth, gap } = getGridMetrics(gridContainer);

      const initialColumns = Math.round((rect.width + gap) / (columnWidth + gap));
      setPreviewColumns(Math.max(1, Math.min(8, initialColumns)));
      setPreviewHeight(rect.height);

      setIsResizing(true);
      onResizeStart();

      startPosRef.current = {
        x: e.clientX,
        y: e.clientY,
        width: rect.width,
        height: rect.height,
        columnWidth,
        gap,
      };

      const handleMouseMove = (e: MouseEvent) => {
        if (!startPosRef.current) return;
        const { columnWidth, gap } = startPosRef.current;
        const deltaX = e.clientX - startPosRef.current.x;
        const deltaY = e.clientY - startPosRef.current.y;
        const targetWidth = startPosRef.current.width + deltaX;
        const snappedColumns = snapToColumns(targetWidth, columnWidth, gap);
        const snappedWidth = snappedColumns * columnWidth + (snappedColumns - 1) * gap;
        const newHeight = Math.max(MIN_WIDGET_HEIGHT, startPosRef.current.height + deltaY);

        setPreviewColumns(snappedColumns);
        setPreviewHeight(newHeight);
        onResize(snappedWidth, newHeight, snappedColumns);
      };

      const handleMouseUp = (e: MouseEvent) => {
        setIsResizing(false);
        if (startPosRef.current) {
          const { columnWidth, gap } = startPosRef.current;
          const deltaX = e.clientX - startPosRef.current.x;
          const deltaY = e.clientY - startPosRef.current.y;
          const targetWidth = startPosRef.current.width + deltaX;
          const snappedColumns = snapToColumns(targetWidth, columnWidth, gap);
          const finalHeight = Math.max(MIN_WIDGET_HEIGHT, startPosRef.current.height + deltaY);
          onResizeEnd(snappedColumns, finalHeight);
        }
        startPosRef.current = null;
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };

      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    },
    [onResize, onResizeStart, onResizeEnd],
  );

  return (
    <>
      <ResizeOverlay columns={previewColumns} height={previewHeight} visible={isResizing} />
      <div
        className={cn(
          "absolute bottom-0 right-0 z-10 h-5 w-5 cursor-se-resize opacity-0 transition-opacity group-hover:opacity-100",
          isResizing ? "bg-primary/30 opacity-100" : "hover:bg-primary/10",
        )}
        onMouseDown={handleMouseDown}
        data-testid="resize-handle"
      >
        <div
          className={cn(
            "absolute bottom-1 right-1 h-2.5 w-2.5 border-r-2 border-b-2 transition-colors",
            isResizing ? "border-primary" : "border-muted-foreground/50",
          )}
        />
      </div>
    </>
  );
}

function ProjectContainer({
  widget,
  children,
  onUpdate,
  onRemove,
  onConfigure,
  isConfiguring = false,
  headerActions,
  titleAction,
}: ProjectVariantProps) {
  const [isResizing, setIsResizing] = useState(false);
  const [currentDimensions, setCurrentDimensions] = useState(widget.dimensions);

  useEffect(() => {
    setCurrentDimensions(widget.dimensions);
  }, [widget.dimensions]);

  const definition = getDashboardWidgetDefinition("project", widget.type);
  const accent = definition?.accent ?? "purple";

  const sizeClasses = {
    sm: "col-span-2 md:col-span-2 lg:col-span-2",
    md: "col-span-2 md:col-span-4 lg:col-span-4",
    lg: "col-span-2 md:col-span-4 lg:col-span-6",
    xl: "col-span-2 md:col-span-4 lg:col-span-8",
  };

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: widget.id,
    disabled: isResizing,
  });

  const handleResize = useCallback((width: number, height: number, _columns: number) => {
    setCurrentDimensions({ width, height });
  }, []);

  const handleResizeStart = useCallback(() => {
    setIsResizing(true);
  }, []);

  const handleResizeEnd = useCallback(
    (columns: number, height: number) => {
      setIsResizing(false);
      if (columns && height && onUpdate) {
        const finalDimensions = { columns, height };
        setCurrentDimensions(finalDimensions);
        onUpdate({ ...widget, dimensions: finalDimensions });
      }
    },
    [onUpdate, widget],
  );

  const getWidthStyle = () => {
    if (!currentDimensions) return undefined;
    if (currentDimensions.columns) return undefined;
    if (currentDimensions.width) return `${currentDimensions.width}px`;
    return undefined;
  };

  const getColSpanClass = () => {
    if (!currentDimensions?.columns) return "";
    const colSpanMap: Record<number, string> = {
      1: "col-span-1",
      2: "col-span-2",
      3: "col-span-3",
      4: "col-span-4",
      5: "col-span-5",
      6: "col-span-6",
      7: "col-span-7",
      8: "col-span-8",
    };
    return colSpanMap[currentDimensions.columns] || "";
  };

  const DEFAULT_WIDGET_HEIGHT = 280;
  const heightValue = currentDimensions?.height || DEFAULT_WIDGET_HEIGHT;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition: isResizing ? "none" : transition,
    width: getWidthStyle(),
    height: `${heightValue}px`,
  };

  const headerLeft = (
    <div
      className="cursor-grab rounded p-0.5 flex-shrink-0 text-muted-foreground hover:bg-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity -ml-1 active:cursor-grabbing"
      data-testid={`button-drag-handle-${widget.id}`}
      aria-label="Reorder widget"
      {...attributes}
      {...listeners}
    >
      <GripVertical className="h-3.5 w-3.5" />
    </div>
  );

  const hasMenu = !!onConfigure || !!onRemove;
  const menuNode = hasMenu ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 flex-shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
          data-testid={`widget-menu-trigger-${widget.id}`}
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onConfigure && (
          <DropdownMenuItem onClick={() => onConfigure(widget.id)}>
            <Settings className="h-3.5 w-3.5 mr-2" />
            Configure
          </DropdownMenuItem>
        )}
        {onConfigure && onRemove && <DropdownMenuSeparator />}
        {onRemove && (
          <DropdownMenuItem onClick={() => onRemove(widget.id)} className="text-destructive">
            <X className="h-3.5 w-3.5 mr-2" />
            Remove
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;

  const headerRight = (headerActions || menuNode) ? (
    <>
      {headerActions}
      {menuNode}
    </>
  ) : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group relative",
        currentDimensions?.columns
          ? getColSpanClass()
          : currentDimensions?.width
            ? ""
            : sizeClasses[widget.size],
        isConfiguring && "ring-2 ring-primary rounded-md",
        isDragging && "opacity-50 z-50",
        isResizing && "select-none z-50",
      )}
      data-testid={`widget-${widget.type}-${widget.id}`}
    >
      <WidgetCard
        onTitleClick={titleAction?.onClick}
        titleActionLabel={titleAction?.label}
        title={widget.type === "programme" && /programme/i.test(widget.title) ? "Schedule" : widget.title}
        accent={accent}
        headerLeft={headerLeft}
        headerRight={headerRight}
        className="h-full"
      >
        {children}
      </WidgetCard>

      <ProjectResizeHandle
        onResize={handleResize}
        onResizeStart={handleResizeStart}
        onResizeEnd={handleResizeEnd}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Personal variant — presentational container, drag handled by parent
// ---------------------------------------------------------------------------

function PersonalResizeHandle({
  onResize,
  onResizeStart,
  onResizeEnd,
}: {
  onResize: (width: number, height: number) => void;
  onResizeStart: () => void;
  onResizeEnd: (columns: number, height: number) => void;
}) {
  const [isResizing, setIsResizing] = useState(false);
  const startPosRef = useRef<{ x: number; y: number; width: number; height: number; columnWidth: number; gap: number } | null>(null);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    const parentCard = (e.target as HTMLElement).closest('[data-personal-widget="true"]') as HTMLElement;
    if (!parentCard) return;

    const gridContainer = parentCard.closest('.grid') as HTMLElement;
    if (!gridContainer) return;

    const rect = parentCard.getBoundingClientRect();
    const { columnWidth, gap } = getGridMetrics(gridContainer);

    setIsResizing(true);
    onResizeStart();

    startPosRef.current = {
      x: e.clientX,
      y: e.clientY,
      width: rect.width,
      height: rect.height,
      columnWidth,
      gap,
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!startPosRef.current) return;
      const { columnWidth, gap } = startPosRef.current;
      const deltaX = e.clientX - startPosRef.current.x;
      const deltaY = e.clientY - startPosRef.current.y;
      const targetWidth = startPosRef.current.width + deltaX;
      const snappedColumns = snapToColumns(targetWidth, columnWidth, gap);
      const snappedWidth = snappedColumns * columnWidth + (snappedColumns - 1) * gap;
      const newHeight = Math.max(MIN_WIDGET_HEIGHT, startPosRef.current.height + deltaY);
      onResize(snappedWidth, newHeight);
    };

    const handleMouseUp = (e: MouseEvent) => {
      setIsResizing(false);
      if (startPosRef.current) {
        const { columnWidth, gap } = startPosRef.current;
        const deltaX = e.clientX - startPosRef.current.x;
        const deltaY = e.clientY - startPosRef.current.y;
        const targetWidth = startPosRef.current.width + deltaX;
        const snappedColumns = snapToColumns(targetWidth, columnWidth, gap);
        const finalHeight = Math.max(MIN_WIDGET_HEIGHT, startPosRef.current.height + deltaY);
        onResizeEnd(snappedColumns, finalHeight);
      }
      startPosRef.current = null;
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [onResize, onResizeStart, onResizeEnd]);

  return (
    <div
      className={cn(
        "absolute bottom-0 right-0 z-10 h-4 w-4 cursor-se-resize group",
        isResizing ? "bg-primary/20" : "hover:bg-primary/10",
      )}
      onMouseDown={handleMouseDown}
      data-testid="resize-handle"
    >
      <div className="absolute bottom-1 right-1 h-2 w-2 border-b-2 border-r-2 border-muted-foreground/50 group-hover:border-primary" />
    </div>
  );
}

function PersonalContainer({
  title,
  icon,
  accent = "purple",
  children,
  headerActions,
  titleAction,
  onRemove,
  onConfigure,
  dragHandleProps,
  onResizeEnd,
  dimensions,
  isResizing: externalIsResizing,
  setIsResizing: externalSetIsResizing,
  themeClassName,
  themeStyleOverride,
  locked,
  lockedMessage,
}: PersonalVariantProps) {
  const [currentDimensions, setCurrentDimensions] = useState(dimensions);

  useEffect(() => {
    setCurrentDimensions(dimensions);
  }, [dimensions]);

  const handleResize = useCallback((width: number, height: number) => {
    setCurrentDimensions(prev => ({ ...prev, width, height }));
  }, []);

  const handleResizeStart = useCallback(() => {
    externalSetIsResizing?.(true);
  }, [externalSetIsResizing]);

  const handleResizeEnd = useCallback((columns: number, height: number) => {
    externalSetIsResizing?.(false);
    setCurrentDimensions({ columns, height });
    onResizeEnd?.(columns, height);
  }, [externalSetIsResizing, onResizeEnd]);

  const DEFAULT_WIDGET_HEIGHT = 280;
  const heightValue = currentDimensions?.height || DEFAULT_WIDGET_HEIGHT;

  const headerRight = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 flex-shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
          data-testid="widget-menu-trigger"
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onConfigure && (
          <>
            <DropdownMenuItem onClick={onConfigure} data-testid="widget-configure">
              <Settings className="h-4 w-4 mr-2" />
              Configure
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {onRemove && (
          <DropdownMenuItem onClick={onRemove} className="text-destructive" data-testid="widget-remove">
            <X className="h-4 w-4 mr-2" />
            Remove
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // Grip only — the per-widget icon was decoration that the title already says
  // in words, and it pushed the title away from the card's edge.
  void icon;
  const titleNode = (
    <button
      type="button"
      {...dragHandleProps}
      className="-ml-1 cursor-grab rounded p-0.5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 hover:bg-muted active:cursor-grabbing"
      data-testid="widget-drag-handle"
      aria-label="Drag widget"
    >
      <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
    </button>
  );

  return (
    <div
      data-personal-widget="true"
      data-testid={`personal-widget-${title.toLowerCase().replace(/\s+/g, '-')}`}
      className={cn(
        "group relative widget-animate-in",
        externalIsResizing && "z-50 select-none",
        themeClassName,
      )}
      style={{ height: `${heightValue}px`, ...themeStyleOverride }}
    >
      <WidgetCard
        onTitleClick={titleAction?.onClick}
        titleActionLabel={titleAction?.label}
        title={title}
        accent={accent}
        locked={locked}
        lockedMessage={lockedMessage}
        headerLeft={titleNode}
        headerRight={
          <div className="flex items-center gap-1">
            {headerActions}
            {headerRight}
          </div>
        }
        className="h-full"
        contentClassName="overflow-auto"
      >
        {children}
        {onResizeEnd && (
          <PersonalResizeHandle
            onResize={handleResize}
            onResizeStart={handleResizeStart}
            onResizeEnd={handleResizeEnd}
          />
        )}
      </WidgetCard>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Business variant — presentational container with headerExtra + extra menu
// ---------------------------------------------------------------------------

function BusinessContainer({
  title,
  icon,
  children,
  onRemove,
  onConfigure,
  dragHandleProps,
  dimensions,
  isResizing,
  setIsResizing,
  onResizeEnd,
  themeClassName,
  themeStyleOverride,
  accent = "purple",
  locked = false,
  lockedMessage = "You don't have permission to view this content.",
  headerExtra,
  titleAction,
  extraMenuItems,
  onRename,
  defaultTitle,
}: BusinessVariantProps) {
  void icon;
  void isResizing;
  const [renaming, setRenaming] = useState<string | null>(null);
  const hasMenu = !!onConfigure || !!onRemove || !!extraMenuItems || !!onRename;
  const headerLeft = dragHandleProps ? (
    <div
      {...dragHandleProps}
      className="cursor-grab rounded p-0.5 flex-shrink-0 text-bp-muted hover-elevate opacity-0 group-hover:opacity-100 transition-opacity -ml-1"
      data-testid="widget-drag-handle"
    >
      <GripVertical className="h-3.5 w-3.5" />
    </div>
  ) : null;
  const headerRight = (
    <>
      {headerExtra}
      {hasMenu && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-6 w-6 flex-shrink-0">
              <MoreVertical className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onRename && (
              <DropdownMenuItem onClick={() => setRenaming(title)} data-testid="widget-rename">
                <Pencil className="h-3.5 w-3.5 mr-2" />
                Rename
              </DropdownMenuItem>
            )}
            {onConfigure && (
              <DropdownMenuItem onClick={onConfigure}>
                <Settings className="h-3.5 w-3.5 mr-2" />
                Configure
              </DropdownMenuItem>
            )}
            {extraMenuItems && (
              <>
                {(onConfigure || onRename) && <DropdownMenuSeparator />}
                {extraMenuItems}
              </>
            )}
            {onRemove && (
              <>
                {(onConfigure || extraMenuItems || onRename) && <DropdownMenuSeparator />}
                <DropdownMenuItem onClick={onRemove} className="text-destructive">
                  <X className="h-3.5 w-3.5 mr-2" />
                  Remove
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );

  return (
    <div
      className={cn("group relative h-full", themeClassName)}
      style={{
        height: dimensions?.height ? `${dimensions.height}px` : undefined,
        ...themeStyleOverride,
      }}
      data-testid={`widget-${title.toLowerCase().replace(/\s+/g, "-")}`}
    >
      <WidgetCard
        onTitleClick={titleAction?.onClick}
        titleActionLabel={titleAction?.label}
        title={title}
        accent={accent}
        locked={locked}
        lockedMessage={lockedMessage}
        headerLeft={headerLeft}
        headerRight={headerRight}
        className="h-full"
      >
        {children}
      </WidgetCard>

      {onRename && (
        <RenameWidgetDialog
          value={renaming}
          defaultTitle={defaultTitle}
          onChange={setRenaming}
          onSave={(t) => {
            onRename(t.trim() || defaultTitle || title);
            setRenaming(null);
          }}
        />
      )}

      {onResizeEnd && setIsResizing && (
        <div
          className="absolute bottom-0 right-0 w-5 h-5 cursor-se-resize hover:bg-primary/10 z-10 opacity-0 group-hover:opacity-100 transition-opacity"
          onMouseDown={(e) => {
            e.preventDefault();
            setIsResizing(true);
            const card = (e.currentTarget as HTMLElement).parentElement as HTMLElement;
            if (!card) return;
            const grid = card.closest(".grid") as HTMLElement;
            if (!grid) return;
            const rect = card.getBoundingClientRect();
            const { columnWidth, gap } = getGridMetrics(grid);
            const startX = e.clientX;
            const startY = e.clientY;
            const startWidth = rect.width;
            const startHeight = rect.height;

            const handleMouseMove = (moveE: MouseEvent) => {
              const deltaY = moveE.clientY - startY;
              const newHeight = Math.max(MIN_WIDGET_HEIGHT, startHeight + deltaY);
              card.style.height = `${newHeight}px`;
            };

            const handleMouseUp = (upE: MouseEvent) => {
              setIsResizing(false);
              const deltaX = upE.clientX - startX;
              const deltaY = upE.clientY - startY;
              const targetWidth = startWidth + deltaX;
              const snappedColumns = snapToColumns(targetWidth, columnWidth, gap);
              const finalHeight = Math.max(MIN_WIDGET_HEIGHT, startHeight + deltaY);
              onResizeEnd(snappedColumns, finalHeight);
              document.removeEventListener("mousemove", handleMouseMove);
              document.removeEventListener("mouseup", handleMouseUp);
            };

            document.addEventListener("mousemove", handleMouseMove);
            document.addEventListener("mouseup", handleMouseUp);
          }}
          data-testid="resize-handle"
        >
          <div className="absolute bottom-1 right-1 w-2.5 h-2.5 border-r-2 border-b-2 border-bp-muted/50 hover:border-primary" />
        </div>
      )}
    </div>
  );
}

export type { DashboardVariant };

function RenameWidgetDialog({
  value,
  defaultTitle,
  onChange,
  onSave,
}: {
  value: string | null;
  defaultTitle?: string;
  onChange: (v: string | null) => void;
  onSave: (v: string) => void;
}) {
  return (
    <Dialog open={value !== null} onOpenChange={(o) => !o && onChange(null)}>
      <DialogContent className="sm:max-w-[380px]">
        <DialogHeader>
          <DialogTitle>Rename widget</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (value !== null) onSave(value);
          }}
          className="space-y-2"
        >
          <Input
            autoFocus
            value={value ?? ""}
            maxLength={60}
            placeholder={defaultTitle}
            onChange={(e) => onChange(e.target.value)}
            data-testid="widget-rename-input"
          />
          {defaultTitle && (
            <p className="text-xs text-muted-foreground">
              Leave blank to go back to “{defaultTitle}”.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onChange(null)}>
              Cancel
            </Button>
            <Button type="submit" data-testid="widget-rename-save">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
