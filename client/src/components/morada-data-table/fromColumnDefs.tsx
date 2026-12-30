/**
 * Turn the old DataTable's column definitions (TanStack `ColumnDef` + our
 * `DataTableColumnMeta`) into MoradaDataTable columns, so a page can move over
 * by swapping the component, without rewriting its columns.
 *
 * Mapping:
 * - id: `id`, else `accessorKey`
 * - label: `meta.headerLabel`, else a string `header`, else the id
 * - width: `meta.defaultWidth` (default 150); `meta.flex` → the flex column
 * - `meta.align`, `meta.defaultHidden` → `align`, `hiddenByDefault`
 * - `meta.pinnedRight` or id "actions" → `pinRight`, not resizable
 * - sorting: the accessor's value, unless `enableSorting: false`
 * - cell: the old `cell` renderer, called with the parts of TanStack's cell
 *   context pages actually use (`row.original`, `row.index`, `row.id`,
 *   `getValue()`, `column.id`). Anything else (`table`, `row.getIsSelected`…)
 *   isn't there: check each page when it moves.
 *
 * Dropped: the old checkbox column (id "select"; the gutter does that now)
 * and expander columns (id "expander").
 */
import type { ColumnDef } from "@tanstack/react-table";
import type { MoradaColumn } from "./types";

const SKIP = new Set(["select", "expander"]);

type AnyDef<T> = ColumnDef<T, unknown> & {
  accessorKey?: string;
  accessorFn?: (row: T, index: number) => unknown;
};

/**
 * Table settings a page hangs on a TanStack column definition's `meta`
 * (widths, alignment, default-hidden). Read by fromColumnDefs. Kept from the
 * old DataTable, which is gone; the name stays so pages didn't need renaming.
 */
export interface DataTableColumnMeta {
  /** Default width in px when no persisted width exists. */
  defaultWidth?: number;
  /** Never narrower than this, even at a width someone saved earlier. */
  minWidth?: number;
  /**
   * Nominates this column to soak up leftover horizontal space, so the columns
   * reach the right edge instead of trailing off into the blank filler gap.
   * Every other column keeps its exact saved width. First match wins.
   */
  flex?: boolean;
  /** Right-aligned cell (numbers, totals). */
  align?: "left" | "right" | "center";
  /** Fixed (non-draggable, non-resizable, non-hideable) — e.g. checkbox col. */
  pinned?: boolean;
  /** Display label shown in context menu / column picker. */
  headerLabel?: string;
  /** Hidden by default on first load (when no persisted state exists). */
  defaultHidden?: boolean;
  /**
   * Pinned to the right edge of the table (sticky on horizontal scroll,
   * non-draggable, non-resizable, always last). Columns with id "actions"
   * are treated as pinned-right automatically.
   */
  pinnedRight?: boolean;
}

export function fromColumnDefs<T>(
  defs: ColumnDef<T, unknown>[],
  options: {
    /** Which column is the row's title (gets the hover pills, always shown). Default: the first. */
    primary?: string;
  } = {},
): MoradaColumn<T>[] {
  const out: MoradaColumn<T>[] = [];
  for (const raw of defs) {
    const def = raw as AnyDef<T>;
    const id = def.id ?? (def.accessorKey ? String(def.accessorKey) : undefined);
    if (!id || SKIP.has(id)) continue;
    const meta = (def.meta as DataTableColumnMeta | undefined) ?? {};
    const value = (row: T, index = 0): unknown => {
      if (def.accessorFn) return def.accessorFn(row, index);
      if (def.accessorKey) {
        // Dotted keys ("contact.name") the same way TanStack reads them.
        return String(def.accessorKey).split(".").reduce<unknown>((o, k) => (o == null ? o : (o as Record<string, unknown>)[k]), row);
      }
      return undefined;
    };
    const hasValue = !!(def.accessorFn || def.accessorKey);
    const pinRight = meta.pinnedRight === true || id === "actions";
    const label = meta.headerLabel ?? (typeof def.header === "string" ? def.header : id);
    out.push({
      id,
      label,
      width: meta.flex ? "flex" : meta.defaultWidth ?? 150,
      minWidth: meta.flex ? meta.defaultWidth : meta.minWidth,
      align: meta.align,
      hiddenByDefault: meta.defaultHidden,
      pinRight,
      resizable: !pinRight && !meta.pinned,
      sortValue: hasValue && def.enableSorting !== false && !pinRight
        ? (row) => {
            const v = value(row);
            return v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v instanceof Date
              ? (v as string | number | boolean | Date | null | undefined)
              : String(v);
          }
        : undefined,
      cell: (row) => {
        const render = def.cell;
        if (typeof render === "function") {
          const ctx = {
            row: { original: row, index: 0, id: "", getValue: () => value(row) },
            getValue: () => value(row),
            renderValue: () => value(row),
            column: { id },
          };
          return (render as (c: unknown) => React.ReactNode)(ctx);
        }
        if (typeof render === "string") return render;
        const v = value(row);
        return v === null || v === undefined ? "" : String(v);
      },
    });
  }
  const primaryId = options.primary ?? out[0]?.id;
  for (const c of out) if (c.id === primaryId) c.primary = true;
  return out;
}
