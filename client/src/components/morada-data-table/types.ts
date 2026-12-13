/**
 * MoradaDataTable — the Notion/ClickUp-style list table (Task templates first;
 * Tasks, Bills, POs, Variations, RFIs and Defects next).
 *
 * A page passes column definitions, the group-by and sort choices, row actions
 * and bulk actions. The table owns the look: collapsible groups, hover-reveal
 * gutter and menu, the floating bulk bar, the Properties / Group & sort panels
 * and the phone card view.
 */
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface MoradaColumn<T> {
  id: string;
  /** Header text, also used in Properties. */
  label: string;
  icon?: LucideIcon;
  /**
   * Default width in px, or "flex" to take the remaining space (one column).
   * People can drag a column's edge to resize it; their width is saved and
   * kept exactly. A flex column's saved width becomes its least width.
   */
  width: number | "flex";
  /** For a flex column: the least it may shrink to. */
  minWidth?: number;
  /** Drag-to-resize. On by default. */
  resizable?: boolean;
  /**
   * The value to sort by when someone clicks this column's header. Leave out
   * and the header isn't clickable.
   */
  sortValue?: (row: T) => string | number | boolean | Date | null | undefined;
  /** Stick to the right edge (e.g. a page's own actions column), like the ⋮ menu. */
  pinRight?: boolean;
  align?: "left" | "right" | "center";
  cell: (row: T) => ReactNode;
  /** The row's title column: it carries the hover Open / Run pills. Always shown. */
  primary?: boolean;
  /**
   * Starts under Properties → Hidden. Each page decides this per column: the
   * table never hides a column just because it is empty today (on a new
   * project every column is empty).
   */
  hiddenByDefault?: boolean;
  /** Small note in Properties, e.g. "Empty on all 71 templates". Worked out when isEmpty is set. */
  hint?: string;
  /**
   * The group-by option this column repeats (e.g. a Category column for
   * Group: Category). While the table is grouped by it, the group rows already
   * say it, so the column steps out; under any other grouping it comes back.
   */
  groupedBy?: string;
}

export interface MoradaGroupOption<T> {
  id: string;
  label: string;
  icon?: LucideIcon;
  /** The group a row belongs to. */
  key: (row: T) => string;
  /** The group header text. */
  groupLabel: (key: string) => string;
  /** Pill colour (any CSS colour). Leave out for a neutral pill. */
  tone?: (key: string) => string | undefined;
  /** Every group in display order, including ones with no rows (Show empty groups). */
  allKeys?: () => string[];
  /**
   * The groups are records of their own (a cost category you just made, with
   * no codes in it yet): show every one of allKeys even when it's empty, so it
   * can be found and filled.
   */
  keepEmpty?: boolean;
  /** The group's own ⋮ menu items (Edit category, Archive…). Return null for none. */
  menu?: (key: string) => ReactNode;
}

export interface MoradaSortOption<T> {
  id: string;
  label: string;
  icon?: LucideIcon;
  compare: (a: T, b: T) => number;
  /** The column whose header shows the sort arrow. */
  columnId?: string;
  /** Arrow points down (largest / newest first). */
  descending?: boolean;
}

export interface MoradaBulkAction<T> {
  id: string;
  label: string;
  icon?: LucideIcon;
  destructive?: boolean;
  /** A plain action. */
  run?: (rows: T[]) => void;
  /** Or a small picker that opens above the bar (Category, Assignee). */
  renderPicker?: (rows: T[], close: () => void) => ReactNode;
}

export interface MoradaMobileCard<T> {
  icon?: (row: T) => ReactNode;
  title: (row: T) => ReactNode;
  /** Second line: avatar + who / when / steps. */
  meta?: (row: T) => ReactNode;
  /** Right side of line 1, e.g. the live switch. */
  trailing?: (row: T) => ReactNode;
}

export interface MoradaViewTab {
  id: string;
  label: string;
  count?: number;
  hint?: string;
}
