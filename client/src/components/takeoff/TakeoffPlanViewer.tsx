import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Page } from "react-pdf";
import { PdfDocument as Document } from "@/components/PdfDocument";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  ArrowLeft, Hand, MousePointer2, Ruler,
  ZoomIn, ZoomOut, Maximize2, RotateCw, Loader2,
  Type, Cloud, Brush, Trash2, X, Plus, AlertTriangle, Scissors,
} from "lucide-react";
import type {
  TakeoffPlan, TakeoffPlanPage, TakeoffMeasurement, TakeoffCategory, TakeoffMarkup,
} from "@shared/schema";
import { isLineTakeoffType, takeoffMarksSurvive, takeoffTypeLabel } from "@shared/takeoffTypes";
import TakeoffDrawingCanvas, { type DrawMode } from "./TakeoffDrawingCanvas";
import TakeoffScaleModal from "./TakeoffScaleModal";
import TakeoffMeasurementFormModal, {
  type MeasurementFormData, type MeasurementType,
  type FillPattern, type LineType,
} from "./TakeoffMeasurementFormModal";
import TakeoffMeasurementPanel from "./TakeoffMeasurementPanel";
import TakeoffMarkupCanvas, { type MarkupMode } from "./TakeoffMarkupCanvas";
import { LoadTemplateModal, SaveTemplateModal } from "./TakeoffTemplatesModal";
import TakeoffColorPicker, { MARKUP_COLORS } from "./TakeoffColorPicker";
import {
  computeQuantity, defaultUnitForType, pixelsToFractions,
  pointInPolygon, distanceToPolyline,
  normalizeEntries, entriesForPage, totalQuantity,
  unitForType, polygonSelfIntersects, canDeduct,
  type Point, type Shape,
} from "./useTakeoffGeometry";
import { useTakeoffScope, measurementsKey as scopedMeasurementsKey, pageMeasurementsKey as scopedPageMeasurementsKey } from "./takeoffScope";
import { useHealWallTotals } from "./useHealWallTotals";

import { pageImage, usePlanRenders } from "./usePlanRenders";

interface Props {
  plan: TakeoffPlan;
  initialPage: number;
  projectId: string;
  onClose: () => void;
}

const STANDARD_SCALES = [10, 20, 50, 100, 200];

/** The canvas tool that draws a type: a wall is traced with the line tool. */
const drawModeFor = (type: string): DrawMode => (isLineTakeoffType(type) ? "linear" : (type as DrawMode));

export default function TakeoffPlanViewer({ plan, initialPage, projectId, onClose }: Props) {
  const { toast } = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdfPageCount, setPdfPageCount] = useState(plan.pageCount || 1);
  const [currentPage, setCurrentPage] = useState(initialPage);
  const [openPages, setOpenPages] = useState<number[]>([initialPage]);
  const [pagesPopoverOpen, setPagesPopoverOpen] = useState(false);
  const [scalePopoverOpen, setScalePopoverOpen] = useState(false);
  const [toolbarScaleOpen, setToolbarScaleOpen] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  /**
   * The measurements panel's width, remembered per browser.
   *
   * Dragging writes to the ref on every mousemove and to state at the end:
   * setting state on each move re-renders the plan canvas under it, which
   * makes the drag stutter on a large plan.
   */
  const PANEL_MIN = 240;
  const PANEL_MAX = 720;
  const PANEL_WIDTH_KEY = "takeoff-panel-width";
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(PANEL_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= PANEL_MIN && saved <= PANEL_MAX) return saved;
    } catch {
      /* private window, blocked storage — fall through to the default */
    }
    return 288; // what w-72 was
  });
  const startPanelResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = panelWidth;
    let latest = startWidth;
    const onMove = (ev: MouseEvent) => {
      // Dragging the handle LEFT widens the panel, because it is on the panel's
      // left edge with the plan to its left.
      latest = Math.min(PANEL_MAX, Math.max(PANEL_MIN, startWidth - (ev.clientX - startX)));
      panelEl.current?.style.setProperty("width", `${latest}px`);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setPanelWidth(latest);
      try {
        localStorage.setItem(PANEL_WIDTH_KEY, String(latest));
      } catch {
        /* nothing to do — the width simply won't persist */
      }
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [panelWidth]);
  const panelEl = useRef<HTMLDivElement | null>(null);
  const [pdfReloadKey, setPdfReloadKey] = useState(0);

  // If parent navigates to a different starting page (new click from grid),
  // adopt it as the active tab and ensure it's in the open list.
  useEffect(() => {
    setCurrentPage(initialPage);
    setOpenPages((prev) =>
      prev.includes(initialPage) ? prev : [...prev, initialPage].sort((a, b) => a - b),
    );
  }, [initialPage]);

  // Switching pages should exit any in-progress drawing.
  useEffect(() => {
    setActiveMeasurementId(null);
    setDrawMode("select");
  }, [currentPage]);

  const openPage = (p: number) => {
    setOpenPages((prev) =>
      prev.includes(p) ? prev : [...prev, p].sort((a, b) => a - b),
    );
    setCurrentPage(p);
  };

  const closePage = (p: number) => {
    setOpenPages((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((x) => x !== p);
      if (currentPage === p) {
        const idx = prev.indexOf(p);
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        setCurrentPage(fallback);
      }
      return next;
    });
  };
  const [pageDims, setPageDims] = useState<{ width: number; height: number } | null>(null);
  const [pageWidthMm, setPageWidthMm] = useState<number>(420);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const [renderWidth, setRenderWidth] = useState(900);
  const [drawMode, setDrawMode] = useState<DrawMode>("select");
  const [markupMode, setMarkupMode] = useState<MarkupMode>(null);
  const [markupColor, setMarkupColor] = useState<string>(MARKUP_COLORS[0]);
  const [brushSize, setBrushSize] = useState<number>(4);
  const [brushOpacity, setBrushOpacity] = useState<number>(1);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingMeasurement, setEditingMeasurement] = useState<TakeoffMeasurement | null>(null);
  const [activeMeasurementId, setActiveMeasurementId] = useState<string | null>(null);
  /**
   * Scissors: what's traced next is cut OUT of the active item (a window out
   * of a wall) rather than added to it. Off again whenever the item changes,
   * so a deduction is never drawn on the wrong thing by accident.
   */
  const [deductForId, setDeductForId] = useState<string | null>(null);
  const deducting = !!activeMeasurementId && deductForId === activeMeasurementId;
  /** A wall opening's height; the last one used is the likeliest next one. */
  const [openingHeightMm, setOpeningHeightMm] = useState<number>(() => {
    const saved = Number(typeof localStorage !== "undefined" ? localStorage.getItem("takeoff-opening-height-mm") : NaN);
    return saved > 0 ? saved : 1200;
  });
  useEffect(() => {
    try { localStorage.setItem("takeoff-opening-height-mm", String(openingHeightMm)); } catch { /* private mode */ }
  }, [openingHeightMm]);
  /**
   * How strongly the plan PDF shows, 15–100%. Fading the drawing makes the
   * take-off marks stand out; the marks themselves never fade. Remembered per
   * browser, like the opening height above.
   */
  const [planOpacity, setPlanOpacity] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("takeoff-plan-opacity"));
      return saved >= 15 && saved <= 100 ? saved : 100;
    } catch { return 100; }
  });
  useEffect(() => {
    try { localStorage.setItem("takeoff-plan-opacity", String(planOpacity)); } catch { /* private mode */ }
  }, [planOpacity]);
  const [scaleModalOpen, setScaleModalOpen] = useState(false);
  const [calibrationPxLength, setCalibrationPxLength] = useState(0);
  const [loadTemplateOpen, setLoadTemplateOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Ready");
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [selection, setSelection] = useState<{ id: string; index: number; x: number; y: number } | null>(null);
  const [selectedMarkupId, setSelectedMarkupId] = useState<string | null>(null);
  /* One mark picked out of the list — hovering "Page 1 · 24.13 m²" in the panel
     points at the shape it came from. */
  const [highlightedShape, setHighlightedShape] =
    useState<{ measurementId: string; index: number } | null>(null);
  const deletingShapeRef = useRef(false);
  const panState = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  /** A drag that pans regardless of the tool in hand — Cmd-drag or middle button. */
  const forcePanRef = useRef(false);

  /**
   * Cmd or Ctrl with the wheel zooms the plan, at the cursor.
   *
   * It has to be a native listener: React's onWheel is registered passively, so
   * preventDefault there is ignored and the browser zooms the whole page
   * instead of the plan. A trackpad pinch arrives as a wheel event with
   * ctrlKey set, so pinching works through the same path without extra code.
   *
   * A plain wheel is left alone — scrolling a long plan is the other thing
   * people do constantly, and taking it over would be worse than the problem.
   */
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.metaKey && !e.ctrlKey) return;
      e.preventDefault();
      // Trackpads report small, frequent deltas; a mouse wheel reports ~100 at
      // a time. Scaling by the delta keeps both feeling proportional.
      const factor = Math.exp(-e.deltaY / 300);
      zoomAround(zoomRef.current * factor, e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const ZOOM_MIN = 0.25;
  const ZOOM_MAX = 4;

  /**
   * Zoom while keeping one point still.
   *
   * The plan is sized by multiplying its width by the zoom, so without this the
   * content grows from its top-left corner and whatever you were looking at
   * slides away — on a big plan, off the screen. Holding the point under the
   * cursor is what makes a wheel zoom feel like it is magnifying rather than
   * scrolling. The buttons use the middle of the viewport for the same reason.
   */
  const zoomAround = (next: number, clientX?: number, clientY?: number) => {
    const el = containerRef.current;
    const target = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(next.toFixed(4))));
    if (!el) { setZoom(target); return; }
    const rect = el.getBoundingClientRect();
    const ax = clientX === undefined ? rect.width / 2 : clientX - rect.left;
    const ay = clientY === undefined ? rect.height / 2 : clientY - rect.top;
    const prev = zoomRef.current;
    if (target === prev) return;
    const contentX = el.scrollLeft + ax;
    const contentY = el.scrollTop + ay;
    const k = target / prev;
    setZoom(target);
    // After the re-render has resized the plan, not before.
    requestAnimationFrame(() => {
      const again = containerRef.current;
      if (!again) return;
      again.scrollLeft = contentX * k - ax;
      again.scrollTop = contentY * k - ay;
    });
  };

  const pagesKey = ["/api/projects", projectId, "takeoff/plans", plan.id, "pages"];
  const { data: pages = [] } = useQuery<TakeoffPlanPage[]>({ queryKey: pagesKey });
  const currentPageData = pages.find((p) => p.pageNumber === currentPage);

  // All measurements across this plan — used to figure out which pages are
  // "active" (have a scale set or any measurement on them) so we can show
  // them as tabs automatically.
  // This estimate's measurements only: each estimate has its own take-off.
  const { estimateId, locked: scopeLocked } = useTakeoffScope();
  const allMeasurementsKey = scopedMeasurementsKey(projectId, estimateId);
  const { data: allMeasurements = [] } = useQuery<TakeoffMeasurement[]>({ queryKey: allMeasurementsKey });
  // A wall saved without its height applied is put right on sight.
  useHealWallTotals(projectId, allMeasurements, scopeLocked);
  const planMeasurements = useMemo(
    () => allMeasurements.filter((m) => m.planId === plan.id),
    [allMeasurements, plan.id],
  );
  const pageNumberById = useMemo(
    () => new Map(pages.map((p) => [p.id, p.pageNumber] as const)),
    [pages],
  );
  const activePageNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const p of pages) if (p.isScaled) set.add(p.pageNumber);
    // An item can be marked on several pages, so every page its shapes sit on
    // is active — not just the page the item happened to be created on.
    for (const m of planMeasurements) {
      for (const entry of normalizeEntries(m.geometry, m.pageId)) {
        const n = entry.pageId ? pageNumberById.get(entry.pageId) : undefined;
        if (n) set.add(n);
      }
      const home = pageNumberById.get(m.pageId);
      if (home) set.add(home);
    }
    return set;
  }, [pages, planMeasurements, pageNumberById]);
  const seenActivePagesRef = useRef<Set<number>>(new Set());
  // Reset the auto-tab dedup set when switching to a different plan so the new
  // plan's active pages get added as tabs.
  useEffect(() => {
    seenActivePagesRef.current = new Set();
  }, [plan.id]);
  useEffect(() => {
    const fresh: number[] = [];
    activePageNumbers.forEach((n) => {
      if (!seenActivePagesRef.current.has(n)) {
        seenActivePagesRef.current.add(n);
        fresh.push(n);
      }
    });
    if (fresh.length === 0) return;
    setOpenPages((prev) => {
      const merged = new Set([...prev, ...fresh]);
      return Array.from(merged).sort((a, b) => a - b);
    });
  }, [activePageNumbers]);

  const categoriesKey = ["/api/projects", projectId, "takeoff/categories"];
  const { data: categories = [] } = useQuery<TakeoffCategory[]>({ queryKey: categoriesKey });

  const pageMeasurementsKey = currentPageData
    ? scopedPageMeasurementsKey(projectId, currentPageData.id, estimateId)
    : null;
  // Measurements are read plan-wide (planMeasurements). This query is still
  // registered so the per-page cache is warm and invalidations below land
  // somewhere real — the Measurements tab reads it.
  useQuery<TakeoffMeasurement[]>({
    queryKey: pageMeasurementsKey ?? [],
    enabled: !!currentPageData,
  });

  const markupsKey = ["/api/projects", projectId, "takeoff/plans", plan.id, "markups", currentPage];
  const { data: markups = [] } = useQuery<TakeoffMarkup[]>({
    queryKey: markupsKey,
    queryFn: async () => {
      const res = await fetch(
        `/api/projects/${projectId}/takeoff/plans/${plan.id}/markups?page=${currentPage}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Failed to load markups");
      return res.json();
    },
  });

  const upsertPage = useMutation({
    mutationFn: async (data: Partial<TakeoffPlanPage> & { pageNumber: number }) =>
      apiRequest(`/api/projects/${projectId}/takeoff/plans/${plan.id}/pages`, "POST", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: pagesKey }),
    onError: (err: any) =>
      toast({ title: "Failed to save scale", description: err?.message, variant: "destructive" }),
  });

  const createMeasurement = useMutation({
    mutationFn: async (data: Partial<TakeoffMeasurement>) =>
      // Drawn onto the estimate whose take-off is open.
      apiRequest(`/api/projects/${projectId}/takeoff/measurements`, "POST", { ...data, estimateId }),
    onSuccess: () => {
      if (pageMeasurementsKey) queryClient.invalidateQueries({ queryKey: pageMeasurementsKey });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurements"] });
      toast({ title: "Measurement saved" });
    },
    onError: (err: any) =>
      toast({ title: "Failed to save measurement", description: err?.message, variant: "destructive" }),
  });

  const updateMeasurement = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<TakeoffMeasurement> }) =>
      apiRequest(`/api/projects/${projectId}/takeoff/measurements/${id}`, "PATCH", data),
    onSuccess: () => {
      if (pageMeasurementsKey) queryClient.invalidateQueries({ queryKey: pageMeasurementsKey });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurements"] });
      // Estimate lines can be built on this measurement, and the server has
      // just re-priced them. Queries hold their data forever (staleTime
      // Infinity), so without this the grid behind the take-off tab would keep
      // showing the old quantity until a reload. Only the lines and totals —
      // not the estimates list, groups, versions and the rest that a bare
      // ["/api/estimates"] prefix would drag in with them.
      queryClient.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === "/api/estimates"
          && (q.queryKey[2] === "items" || q.queryKey[2] === "summary"),
      });
    },
  });

  const deleteMeasurement = useMutation({
    mutationFn: async (id: string) =>
      apiRequest(`/api/projects/${projectId}/takeoff/measurements/${id}`, "DELETE"),
    onSuccess: () => {
      if (pageMeasurementsKey) queryClient.invalidateQueries({ queryKey: pageMeasurementsKey });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurements"] });
      setSelection(null);
      toast({ title: "Deleted" });
    },
  });

  const createMarkup = useMutation({
    mutationFn: async (data: Partial<TakeoffMarkup>) =>
      apiRequest(`/api/projects/${projectId}/takeoff/plans/${plan.id}/markups`, "POST", {
        ...data,
        pageNumber: currentPage,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: markupsKey }),
  });

  const updateMarkup = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<TakeoffMarkup> }) =>
      apiRequest(`/api/projects/${projectId}/takeoff/markups/${id}`, "PATCH", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: markupsKey }),
  });

  const deleteMarkup = useMutation({
    mutationFn: async (id: string) =>
      apiRequest(`/api/projects/${projectId}/takeoff/markups/${id}`, "DELETE"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: markupsKey }),
  });

  // Fit-to-container width for the rendered PDF page.
  useEffect(() => {
    const update = () => {
      if (!containerRef.current) return;
      const cw = containerRef.current.clientWidth - 24;
      setRenderWidth(Math.max(400, cw));
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const isScaled = currentPageData?.isScaled === true;
  const finalRenderWidth = renderWidth * zoom;

  // §4.6: the server's pre-rendered image of this page shows straight away
  // while pdf.js loads the PDF. It's only a stand-in — measuring waits for
  // pdf.js (pageDims / pageWidthMm come from the PDF), so scale is untouched.
  const renders = usePlanRenders(projectId, plan.id);
  const preview = pageImage(renders, currentPage, "preview");
  const previewPlaceholder = preview ? (
    <img
      src={preview.path}
      alt=""
      decoding="async"
      style={{ width: finalRenderWidth, height: (preview.height / preview.width) * finalRenderWidth, display: "block" }}
      data-testid="img-plan-preview"
    />
  ) : null;
  const finalRenderHeight = pageDims ? (pageDims.height / pageDims.width) * finalRenderWidth : 0;

  const ensurePageRow = async (): Promise<TakeoffPlanPage> => {
    if (currentPageData) return currentPageData;
    return await upsertPage.mutateAsync({ pageNumber: currentPage, isScaled: false });
  };

  /**
   * Re-measure everything drawn on one page after its scale changes.
   *
   * Each shape stores what it measured at the scale in force when it was
   * drawn — that is the only way an item can span pages at different scales.
   * The flip side is that changing a page's scale has to walk that page's
   * shapes and price them again, or the row keeps quoting the old scale.
   */
  const recomputePageQuantities = async (page: TakeoffPlanPage) => {
    const affected = planMeasurements.filter(
      (m) =>
        m.measurementType !== "manual" &&
        m.measurementType !== "count" &&
        entriesForPage(normalizeEntries(m.geometry, m.pageId), page.id).length > 0,
    );
    for (const m of affected) {
      const entries = normalizeEntries(m.geometry, m.pageId).map((entry) => {
        if (entry.pageId !== page.id) return entry;
        const { quantity } = computeQuantity(
          [entry.points], m.measurementType, page,
          finalRenderWidth, finalRenderHeight, pageWidthMm,
        );
        return { ...entry, qty: quantity };
      });
      await updateMeasurement.mutateAsync({
        id: m.id,
        data: {
          geometry: entries as any,
          quantity: totalQuantity(entries, m.measurementType, (m as any).heightMm ?? null),
        } as any,
      });
    }
  };

  const handleStandardScale = async (ratio: number) => {
    const page = await upsertPage.mutateAsync({
      pageNumber: currentPage, isScaled: true, scaleRatio: ratio,
      calibrationPixelLength: null as any, calibrationRealDistance: null as any,
    });
    await recomputePageQuantities(page as TakeoffPlanPage);
    toast({ title: `Scale set to 1:${ratio}` });
  };

  const handleStartCalibration = async () => {
    await ensurePageRow();
    setMarkupMode(null);
    setActiveMeasurementId(null);
    setDrawMode("calibrate");
    setStatusMessage("Click to place start point, then click again to place end point");
  };

  const handleCalibrateComplete = (a: Point, b: Point) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    setCalibrationPxLength(Math.sqrt(dx * dx + dy * dy));
    setScaleModalOpen(true);
    setActiveMeasurementId(null);
    setDrawMode("select");
  };

  const handleSaveCalibration = async (data: {
    calibrationPixelLength: number; calibrationRealDistance: number;
    calibrationUnit: "mm" | "cm" | "m";
  }) => {
    const fractionOfWidth =
      finalRenderWidth > 0 ? data.calibrationPixelLength / finalRenderWidth : 0;
    const page = await upsertPage.mutateAsync({
      pageNumber: currentPage, isScaled: true, scaleRatio: null as any,
      calibrationPixelLength: fractionOfWidth,
      calibrationRealDistance: data.calibrationRealDistance,
      calibrationUnit: data.calibrationUnit,
    });
    await recomputePageQuantities(page as TakeoffPlanPage);
    setScaleModalOpen(false);
    toast({ title: "Scale calibrated" });
  };

  const beginCreate = () => {
    if (!isScaled) {
      toast({
        title: "Set a scale first",
        description: "Choose a standard scale or calibrate from a known dimension.",
        variant: "destructive",
      });
      return;
    }
    setMarkupMode(null);
    setCreateOpen(true);
  };

  const activeMeasurement = activeMeasurementId
    ? planMeasurements.find((m) => m.id === activeMeasurementId) ?? null
    : null;

  const handleFormSubmit = async (data: MeasurementFormData) => {
    if (editingMeasurement) {
      // Height is part of the sum (a wall run x its height), so changing it
      // re-totals the item there and then — without anything being redrawn.
      const entries = normalizeEntries(editingMeasurement.geometry, editingMeasurement.pageId);
      /* 🚨 The TYPE has to travel, and the quantity has to be totalled under
         the NEW one.
         It was left out deliberately while the form locked Type on every edit:
         it could not change, so sending it was pointless. Now that an undrawn
         measurement can change type (#324), leaving it out means the change is
         silently dropped — you set Area to Linear, save, and the item carries
         on being an area and drawing as a filled polygon. Which is the shape
         of the complaint: lineal metres rendering as an infilled square. */
      const nextType = data.measurementType ?? editingMeasurement.measurementType;
      /* Switching between Area and Linear/Vertical wall is allowed after
         drawing (the form says so and warns first), but the marks were measured
         as the OLD type and can't be re-read as the new one — a polygon's area
         is not a length. They are cleared, and the item is redrawn. Linear and
         Vertical wall are both lengths, so swapping those keeps the marks. */
      const clearsMarks = !takeoffMarksSurvive(editingMeasurement.measurementType, nextType);
      const keptEntries = clearsMarks ? [] : entries;
      await updateMeasurement.mutateAsync({
        id: editingMeasurement.id,
        data: {
          name: data.name,
          categoryId: data.categoryId,
          color: data.color,
          measurementType: nextType,
          ...(clearsMarks && entries.length > 0 ? { geometry: [] as any } : {}),
          multiplier: data.multiplier,
          wastePercent: data.wastePercent,
          heightMm: data.heightMm,
          quantity: totalQuantity(
            keptEntries,
            nextType,
            data.heightMm,
          ),
          // Always a unit that fits the type, so a type change can never
          // again leave an area labelled "lm" (or the reverse).
          unit: unitForType(
            nextType,
            data.unit === "__blank__" ? "" : data.unit,
            data.heightMm,
          ),
          fillPattern: data.fillPattern,
          lineType: data.lineType,
          lineSize: data.lineSize,
        } as any,
      });
      setEditingMeasurement(null);
      setCreateOpen(false);
      setStatusMessage(
        clearsMarks && entries.length > 0
          ? `${data.name} is now ${takeoffTypeLabel(nextType)} — its old marks were cleared, so draw it again`
          : `Updated ${data.name}`,
      );
      return;
    }

    setCreateOpen(false);
    const page = await ensurePageRow();
    const unitToSave =
      data.unit === "__blank__"
        ? ""
        : data.unit ||
          (data.measurementType === "manual" ? "" : defaultUnitForType(data.measurementType));
    const created = (await createMeasurement.mutateAsync({
      planId: plan.id, pageId: page.id, categoryId: data.categoryId,
      name: data.name, measurementType: data.measurementType, color: data.color,
      geometry: [] as any, quantity: 0, heightMm: data.heightMm,
      unit: unitForType(data.measurementType, unitToSave, data.heightMm),
      multiplier: data.multiplier, wastePercent: data.wastePercent,
      fillPattern: data.fillPattern,
      lineType: data.lineType,
      lineSize: data.lineSize,
    } as any)) as TakeoffMeasurement;

    if (data.measurementType === "manual") {
      setStatusMessage("Saved");
      return;
    }
    setMarkupMode(null);
    setActiveMeasurementId(created.id);
    setDrawMode(drawModeFor(data.measurementType));
    setStatusMessage(
      data.measurementType === "count"
        ? `Drawing ${data.name} — click to drop markers, click another row or tool to finish`
        : `Drawing ${data.name} — click to add points, double-click to finish`,
    );
  };

  /**
   * Remove ONE mark from an item — the way to fix a mis-drawn square without
   * losing the other two. The item's quantity is re-totalled from what is left.
   */
  const handleDeleteShape = async (m: TakeoffMeasurement, index: number) => {
    // One at a time. Each delete rewrites the whole geometry from the copy it
    // can see, so two in flight together would have the second one working
    // from a list the first has already changed — and take the wrong mark with
    // it.
    if (deletingShapeRef.current) return;
    const entries = normalizeEntries(m.geometry, m.pageId);
    if (index < 0 || index >= entries.length) return;
    deletingShapeRef.current = true;
    const next = entries.filter((_, i) => i !== index);
    setHighlightedShape(null);
    try {
      await updateMeasurement.mutateAsync({
        id: m.id,
        data: {
          geometry: next as any,
          quantity: totalQuantity(next, m.measurementType, (m as any).heightMm ?? null),
        } as any,
      });
    } finally {
      deletingShapeRef.current = false;
    }
    setStatusMessage(
      next.length === 0
        ? `Removed the last mark from ${m.name}`
        : `Removed a mark from ${m.name} — ${next.length} left`,
    );
  };

  /** Jump to the page a mark is on, so it can actually be looked at. */
  const handleShowShape = (m: TakeoffMeasurement, index: number) => {
    const entries = normalizeEntries(m.geometry, m.pageId);
    const entry = entries[index];
    const pageNumber = entry?.pageId ? pageNumberById.get(entry.pageId) : undefined;
    if (pageNumber && pageNumber !== currentPage) openPage(pageNumber);
    setHighlightedShape({ measurementId: m.id, index });
  };

  const handleEditMeasurement = (m: TakeoffMeasurement) => {
    setEditingMeasurement(m);
    setCreateOpen(true);
  };

  const handleActivateMeasurement = (m: TakeoffMeasurement) => {
    // Picking an item (or putting it down) always starts in "add" mode.
    setDeductForId(null);
    if (m.measurementType === "manual") {
      toast({ title: "Manual measurements aren't drawn", description: "Edit the quantity directly on the row." });
      return;
    }
    if (activeMeasurementId === m.id) {
      setActiveMeasurementId(null);
      setDrawMode("select");
      setStatusMessage("Ready");
      return;
    }
    if (!isScaled) {
      toast({ title: "Set a scale first", variant: "destructive" });
      return;
    }
    setMarkupMode(null);
    setSelection(null);
    setActiveMeasurementId(m.id);
    setDrawMode(drawModeFor(m.measurementType));
    setStatusMessage(
      m.measurementType === "count"
        ? `Drawing ${m.name} — click to drop markers, click another row or tool to finish`
        : `Drawing ${m.name} — click to add points, double-click to finish`,
    );
  };

  /**
   * The unit an item reports once it has been measured. A user-chosen unit
   * (ft², "pcs") is kept as long as it fits the type.
   */
  const unitFor = (m: TakeoffMeasurement, type: MeasurementType): string => {
    const heightMm = (m as { heightMm?: number | null }).heightMm ?? null;
    return unitForType(type, m.unit || defaultUnitForType(type), heightMm);
  };

  const finishGeometry = async (geometryPx: Point[], type: MeasurementType) => {
    const target = activeMeasurement;
    if (!target) return;
    const page = await ensurePageRow();
    const points = pixelsToFractions(geometryPx, finalRenderWidth, finalRenderHeight);
    const entries = normalizeEntries(target.geometry, target.pageId);

    // Each shape remembers the page it was drawn on and what it measured
    // there, so one item can be marked up across as many pages as it takes and
    // the row shows the sum. Count markers on a page share one entry.
    let nextEntries: Shape[];
    if (type === "count") {
      const idx = entries.findIndex((e) => e.pageId === page.id);
      nextEntries =
        idx >= 0
          ? entries.map((e, i) =>
              i === idx
                ? { ...e, points: [...e.points, ...points], qty: e.points.length + points.length }
                : e,
            )
          : [...entries, { pageId: page.id, points, qty: points.length }];
    } else {
      // Priced at THIS page's scale, now, because a later page may be at a
      // different scale and this shape can never be re-measured from there.
      const { quantity: shapeQty } = computeQuantity(
        [points], type, page, finalRenderWidth, finalRenderHeight, pageWidthMm,
      );
      const shape: Shape = { pageId: page.id, points, qty: shapeQty };
      if (deducting && canDeduct(type)) {
        shape.deduct = true;
        if (type === "wall" && openingHeightMm > 0) shape.heightMm = openingHeightMm;
      }
      nextEntries = [...entries, shape];
    }

    await updateMeasurement.mutateAsync({
      id: target.id,
      data: {
        geometry: nextEntries as any,
        quantity: totalQuantity(nextEntries, type, (target as any).heightMm ?? null),
        unit: unitFor(target, type),
      } as any,
    });
    if (type === "count") {
      // Stay in count mode for more clicks.
      return;
    }
    // An area outline that crosses itself measures close to nothing — its
    // halves cancel — and is nearly always a line clicked on an Area item.
    // Say so now, rather than let "0.04" go into a quote.
    if (type === "area" && polygonSelfIntersects(geometryPx)) {
      toast({
        title: "That outline crosses itself",
        description: `So its area is wrong (it came to ${
          nextEntries[nextEntries.length - 1]?.qty ?? 0
        } m²). Click AROUND the area, not along it. If ${target.name} is a length, edit it and set Type to Linear.`,
        variant: "destructive",
      });
    }
    // For area/linear: keep the row active so the user can immediately add another sub-shape.
    setStatusMessage(
      deducting
        ? `Cut an opening out of ${target.name} — trace the next one, or click the scissors to go back to adding`
        : `Added shape to ${target.name} — keep drawing or click another row / tool to finish`,
    );
  };

  const formatDimensionLabel = (a: Point, b: Point): string => {
    const page = currentPageData;
    if (!page || !page.isScaled) {
      const px = Math.hypot(b.x - a.x, b.y - a.y);
      return `${Math.round(px)}px`;
    }
    const { quantity, unit } = computeQuantity(
      pixelsToFractions([a, b], finalRenderWidth, finalRenderHeight),
      "dimension", page, finalRenderWidth, finalRenderHeight, pageWidthMm,
    );
    if (!unit) return "—";
    if (unit === "lm") return `${quantity.toFixed(2)} m`;
    return `${quantity} ${unit}`;
  };

  /**
   * Hit-testing for the Select tool. Returns the topmost mark under p (px) —
   * BOTH the measurement it belongs to and which of its marks it is.
   *
   * It used to return only the measurement and throw the index away, which is
   * why the toolbar's delete took the whole item: by the time it ran, nothing
   * remembered which shape had been clicked.
   *
   * The index counts into the measurement's FULL geometry, not the marks on
   * this page, because that is what a delete rewrites. Filtering to the page
   * first renumbers them, and on page two that silently deletes the wrong mark.
   */
  const hitTest = (p: Point): { measurement: TakeoffMeasurement; index: number } | null => {
    const tolerance = 8;
    const pageId = currentPageData?.id;
    if (!pageId) return null;
    for (let i = planMeasurements.length - 1; i >= 0; i--) {
      const m = planMeasurements[i];
      if (!m.isVisible) continue;
      const all = normalizeEntries(m.geometry, m.pageId);
      // Openings first: a window sits inside the wall it's cut from, and a
      // click on it means the window. Indexes stay the stored ones.
      const order = all.map((_, i) => i).sort((a, b) => Number(!!all[b].deduct) - Number(!!all[a].deduct));
      for (const index of order) {
        const entry = all[index];
        if (entry.pageId !== pageId) continue;
        if (m.measurementType === "count") {
          for (const pp of entry.points) {
            const px = { x: pp.x * finalRenderWidth, y: pp.y * finalRenderHeight };
            if (Math.hypot(px.x - p.x, px.y - p.y) <= 8) return { measurement: m, index };
          }
          continue;
        }
        const pts = entry.points.map((pp) => ({ x: pp.x * finalRenderWidth, y: pp.y * finalRenderHeight }));
        if (m.measurementType === "area" && pts.length >= 3 && pointInPolygon(p, pts)) return { measurement: m, index };
        if (isLineTakeoffType(m.measurementType) && pts.length >= 2 && distanceToPolyline(p, pts) <= tolerance) return { measurement: m, index };
      }
    }
    return null;
  };

  const handleSelectClick = (e: React.MouseEvent) => {
    if (drawMode !== "select" || markupMode) return;
    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const hit = hitTest(p);
    if (hit) {
      setSelection({ id: hit.measurement.id, index: hit.index, x: e.clientX, y: e.clientY });
      setHighlightedId(hit.measurement.id);
      // Highlight the mark that was clicked, not every mark on the item, so
      // what the toolbar is about to act on is the thing lit up.
      setHighlightedShape({ measurementId: hit.measurement.id, index: hit.index });
      setSelectedMarkupId(null);
    } else {
      setSelection(null);
      setHighlightedShape(null);
      setSelectedMarkupId(null);
    }
  };

  const documentFile = useMemo(
    () => ({ url: plan.objectPath, withCredentials: true } as any),
    [plan.objectPath],
  );

  const scaleChip = useMemo(() => {
    if (!isScaled || !currentPageData) return "Not scaled";
    if (currentPageData.scaleRatio) return `1:${currentPageData.scaleRatio}`;
    if (currentPageData.calibrationPixelLength && currentPageData.calibrationRealDistance) {
      return `Calibrated (${currentPageData.calibrationRealDistance} ${currentPageData.calibrationUnit})`;
    }
    return "Scaled";
  }, [isScaled, currentPageData]);

  const selectedMeasurement = selection ? planMeasurements.find((m) => m.id === selection.id) ?? null : null;

  /**
   * The scissors. With an item being drawn they flip it between adding and
   * cutting out. With a mark selected (Select tool) they start cutting out of
   * that mark's item.
   */
  const toggleDeduct = () => {
    const target = activeMeasurement ?? selectedMeasurement;
    if (!target || !canDeduct(target.measurementType)) {
      toast({
        title: "Pick what to cut out of first",
        description: "Click an area, linear or wall item in the list (or one of its marks), then the scissors, then trace the opening.",
      });
      return;
    }
    if (!activeMeasurement) {
      handleActivateMeasurement(target);
      setSelection(null);
      setDeductForId(target.id);
      setStatusMessage(`Cutting openings out of ${target.name} — trace each one, double-click to finish`);
      return;
    }
    const next = !deducting;
    setDeductForId(next ? activeMeasurement.id : null);
    setStatusMessage(
      next
        ? `Cutting openings out of ${target.name} — trace each one, double-click to finish`
        : `Drawing ${target.name} — click to add points, double-click to finish`,
    );
  };

  const setMeasureMode = (mode: DrawMode) => {
    setMarkupMode(null);
    setDrawMode(mode);
    if (mode === "select" || mode === "pan") {
      setActiveMeasurementId(null);
      setStatusMessage("Ready");
    }
  };
  const setMarkup = (mode: MarkupMode) => {
    setDrawMode("select");
    setActiveMeasurementId(null);
    setMarkupMode(mode);
    setStatusMessage(
      mode === "text" ? "Click on the plan to drop a text label" :
      mode === "brush" ? "Click and drag to freehand draw" :
      mode === "cloud" ? "Click to add cloud points — double-click to close" :
      mode === "dimension" ? "Click two points for a dimension line — double-click to finish" :
      "Ready",
    );
  };

  return (
    /* h-full, not h-screen: the viewer opens INSIDE the project shell, ~163px
       down the window. A screen-height box there hangs that far below the
       viewport, taking the status bar and the last stretch of the plan with
       it — the scroll area's own bottom was off-screen, so the bottom of the
       PDF could never be scrolled into view. min-h-0 keeps the flex children
       (the scrolling plan area) free to shrink inside it. */
    <div className="flex flex-col h-full min-h-0 bg-background">
      <div className="h-12 flex items-center justify-between px-3 border-b border-border bg-background gap-3">
        <Button variant="ghost" size="sm" onClick={onClose} data-testid="button-close-viewer">
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <div className="text-sm font-medium truncate flex-1 text-center">{plan.name}</div>
        <Badge variant={isScaled ? "secondary" : "outline"} data-testid="badge-scale">
          <Ruler className="h-3 w-3 mr-1" /> {scaleChip}
        </Badge>
      </div>

      {/* Everything below the title bar is a ROW, not a stack: the page tabs
          and the drawing toolbar belong to the plan, so the measurement list
          beside them starts at the top instead of 80px down it. The list is
          read far more often than those two strips are looked at, and on a
          laptop they were costing it a quarter of its height. */}
      <div className="flex-1 flex min-h-0">
      <div className="flex-1 flex flex-col min-w-0 min-h-0">

      <div className="h-9 flex items-center gap-1 px-3 border-b border-border overflow-x-auto bg-background">
        {openPages.map((p) => (
          <div
            key={p}
            className={`flex items-center text-xs h-7 rounded-md pl-3 pr-1 gap-1 ${
              currentPage === p
                ? "bg-primary/10 text-primary font-medium"
                : "text-muted-foreground hover-elevate"
            }`}
            data-testid={`tab-page-${p}`}
          >
            <button
              onClick={() => setCurrentPage(p)}
              className="cursor-pointer"
              data-testid={`button-page-${p}`}
            >
              Page {p}
            </button>
            {openPages.length > 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  closePage(p);
                }}
                className="ml-1 p-0.5 rounded hover-elevate"
                aria-label={`Close page ${p}`}
                data-testid={`button-close-tab-${p}`}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ))}
        {pdfPageCount > 1 && (
          <Popover open={pagesPopoverOpen} onOpenChange={setPagesPopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                data-testid="button-add-page-tab"
              >
                <Plus className="h-3 w-3 mr-1" /> Pages
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              className="w-[420px] max-h-[480px] overflow-auto p-3"
            >
              <div className="text-xs text-muted-foreground mb-2">
                Click any page to open it in a new tab
              </div>
              <Document file={documentFile} loading={null} error={null}>
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: pdfPageCount }, (_, i) => i + 1).map((p) => {
                    const isOpen = openPages.includes(p);
                    return (
                      <button
                        key={p}
                        onClick={() => {
                          openPage(p);
                          setPagesPopoverOpen(false);
                        }}
                        className={`relative border rounded-md p-1 hover-elevate text-left ${
                          isOpen ? "border-primary" : "border-border"
                        }`}
                        data-testid={`thumb-page-${p}`}
                      >
                        <div className="overflow-hidden rounded bg-muted/30 flex items-center justify-center" style={{ height: 140 }}>
                          {(() => {
                            const thumb = pageImage(renders, p, "thumb");
                            return thumb ? (
                              <img src={thumb.path} alt="" loading="lazy" decoding="async" className="max-w-full max-h-full object-contain" style={{ width: 120 }} />
                            ) : (
                              <Page
                                pageNumber={p}
                                width={120}
                                renderTextLayer={false}
                                renderAnnotationLayer={false}
                              />
                            );
                          })()}
                        </div>
                        <div className="text-[11px] mt-1 flex items-center justify-between">
                          <span>Page {p}</span>
                          {isOpen && <span className="text-primary">Open</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Document>
            </PopoverContent>
          </Popover>
        )}
      </div>

      {/* Wraps rather than overflowing: with the brush settings open the
          tools no longer fit one row on a laptop, and the zoom buttons used
          to spill over the measurement panel. */}
      <div className="min-h-11 py-1 flex flex-wrap items-center gap-1 px-3 border-b border-border bg-background">
        <ToolBtn active={drawMode === "select" && !markupMode} onClick={() => setMeasureMode("select")} label="Select" testId="tool-select">
          <MousePointer2 className="h-4 w-4" />
        </ToolBtn>
        <ToolBtn active={drawMode === "pan"} onClick={() => setMeasureMode("pan")} label="Pan" testId="tool-pan">
          <Hand className="h-4 w-4" />
        </ToolBtn>
        <ToolBtn
          active={deducting}
          onClick={toggleDeduct}
          label={deducting
            ? "Cutting out — click to go back to adding"
            : "Deduct — cut an opening (window, door, void) out of the item"}
          testId="tool-deduct"
        >
          <Scissors className={`h-4 w-4 ${deducting ? "text-destructive" : ""}`} />
        </ToolBtn>
        {deducting && activeMeasurement?.measurementType === "wall" && (
          <label className="flex items-center gap-1.5 text-xs pl-1" data-testid="opening-height-control">
            <span className="text-muted-foreground whitespace-nowrap">Opening height</span>
            <Input
              type="number"
              min={1}
              step={50}
              value={openingHeightMm || ""}
              onChange={(e) => setOpeningHeightMm(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              className="h-7 w-20 text-xs tabular-nums"
              aria-label="Opening height in millimetres"
              data-testid="input-opening-height"
            />
            <span className="text-muted-foreground">mm</span>
          </label>
        )}
        <Divider />
        <ToolBtn active={markupMode === "dimension"} onClick={() => setMarkup("dimension")} label="Dimension" testId="tool-dim">
          <Ruler className="h-4 w-4" />
        </ToolBtn>
        <ToolBtn active={markupMode === "cloud"} onClick={() => setMarkup("cloud")} label="Cloud" testId="tool-cloud">
          <Cloud className="h-4 w-4" />
        </ToolBtn>
        <ToolBtn active={markupMode === "text"} onClick={() => setMarkup("text")} label="Text" testId="tool-text">
          <Type className="h-4 w-4" />
        </ToolBtn>
        <ToolBtn active={markupMode === "brush"} onClick={() => setMarkup("brush")} label="Brush" testId="tool-brush">
          <Brush className="h-4 w-4" />
        </ToolBtn>
        <TakeoffColorPicker
          color={markupColor} onChange={setMarkupColor}
          palette={MARKUP_COLORS} testId="markup-color"
        />
        {markupMode === "brush" && (
          <>
            <Divider />
            <div className="flex items-center gap-1.5 text-xs" data-testid="brush-size-control">
              <span className="text-muted-foreground">Size</span>
              <input
                type="range"
                min={1}
                max={20}
                step={1}
                value={brushSize}
                onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
                className="w-20 accent-[hsl(var(--primary))]"
                aria-label="Brush size"
                data-testid="input-brush-size"
              />
              <span className="tabular-nums w-5 text-right">{brushSize}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs" data-testid="brush-opacity-control">
              <span className="text-muted-foreground">Opacity</span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={Math.round(brushOpacity * 100)}
                onChange={(e) => setBrushOpacity(parseInt(e.target.value, 10) / 100)}
                className="w-20 accent-[hsl(var(--primary))]"
                aria-label="Brush opacity"
                data-testid="input-brush-opacity"
              />
              <span className="tabular-nums w-9 text-right">{Math.round(brushOpacity * 100)}%</span>
            </div>
          </>
        )}
        <Divider />
        <Popover open={toolbarScaleOpen} onOpenChange={setToolbarScaleOpen}>
          <PopoverTrigger asChild>
            <Button
              variant={isScaled ? "secondary" : "outline"}
              size="sm"
              data-testid="button-scale-badge"
              title="Click to set or change scale"
            >
              <Ruler className="h-3.5 w-3.5 mr-1.5" />
              {isScaled ? scaleChip : <span className="text-muted-foreground">No scale</span>}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-3">
            <div className="text-sm font-semibold mb-1">Set scale</div>
            <div className="text-xs text-muted-foreground mb-3">
              Pick a standard architect's scale, or calibrate against a known dimension on the plan.
            </div>
            <div className="grid grid-cols-3 gap-2 mb-3">
              {STANDARD_SCALES.map((r) => (
                <Button
                  key={r}
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    await handleStandardScale(r);
                    setToolbarScaleOpen(false);
                  }}
                  data-testid={`button-toolbar-scale-${r}`}
                >
                  1:{r}
                </Button>
              ))}
            </div>
            <Button
              variant="default"
              size="sm"
              className="w-full"
              onClick={() => {
                setToolbarScaleOpen(false);
                handleStartCalibration();
              }}
              data-testid="button-toolbar-calibrate"
            >
              <Ruler className="h-4 w-4 mr-1" /> Calibrate from a plan dimension
            </Button>
          </PopoverContent>
        </Popover>
        <div className="flex-1" />
        <div
          className="flex items-center gap-1.5 text-xs mr-1"
          data-testid="plan-fade-control"
          title="Fade the plan so the take-off marks stand out"
        >
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setPlanOpacity(100)}
            title="Show the plan at full strength"
            data-testid="button-plan-fade-reset"
          >
            Plan
          </button>
          <input
            type="range"
            min={15}
            max={100}
            step={5}
            value={planOpacity}
            onChange={(e) => setPlanOpacity(parseInt(e.target.value, 10))}
            className="w-20 accent-[hsl(var(--primary))]"
            aria-label="Plan visibility"
            data-testid="input-plan-opacity"
          />
          <span className="tabular-nums w-9 text-right">{planOpacity}%</span>
        </div>
        <Button size="icon" variant="ghost" onClick={() => zoomAround(zoom - 0.25)} data-testid="button-zoom-out" title="Zoom out — or hold ⌘ and scroll">
          <ZoomOut className="h-4 w-4" />
        </Button>
        <span className="text-xs tabular-nums w-12 text-center">{Math.round(zoom * 100)}%</span>
        <Button size="icon" variant="ghost" onClick={() => zoomAround(zoom + 0.25)} data-testid="button-zoom-in" title="Zoom in — or hold ⌘ and scroll">
          <ZoomIn className="h-4 w-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          onClick={() => {
            // Fit the page to the space, rather than jumping to 100% — on a
            // large sheet 100% is not a useful place to land.
            const el = containerRef.current;
            if (!el || renderWidth <= 0) { zoomAround(1); return; }
            const usable = el.clientWidth - 24; // the container's own padding
            zoomAround(usable / renderWidth);
            requestAnimationFrame(() => {
              const again = containerRef.current;
              if (again) { again.scrollLeft = 0; again.scrollTop = 0; }
            });
          }}
          data-testid="button-fit"
          title="Fit the page to the window"
        >
          <Maximize2 className="h-4 w-4" />
        </Button>
        <Button
          size="icon" variant="ghost"
          onClick={() => setRotation((r) => ((r + 90) % 360) as 0 | 90 | 180 | 270)}
          title={`Rotate (currently ${rotation}°)`} data-testid="button-rotate"
        >
          <RotateCw className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 flex overflow-hidden min-h-0">
        <div
          ref={containerRef}
          className="flex-1 overflow-auto bg-muted/30 relative p-3"
          style={{ cursor: drawMode === "pan" ? (panState.current ? "grabbing" : "grab") : undefined }}
          onMouseDown={(e) => {
            if (!containerRef.current) return;
            // Cmd (or Ctrl) and the middle button pan whatever tool is in hand,
            // so moving around the plan no longer means putting the pen down,
            // switching to Pan, and switching back to carry on drawing.
            const forced = e.metaKey || e.ctrlKey || e.button === 1;
            if (!forced && drawMode !== "pan") return;
            e.preventDefault();
            forcePanRef.current = forced;
            panState.current = {
              x: e.clientX, y: e.clientY,
              left: containerRef.current.scrollLeft, top: containerRef.current.scrollTop,
            };
          }}
          onMouseMove={(e) => {
            if (!panState.current || !containerRef.current) return;
            if (!forcePanRef.current && drawMode !== "pan") return;
            const s = panState.current;
            containerRef.current.scrollLeft = s.left - (e.clientX - s.x);
            containerRef.current.scrollTop = s.top - (e.clientY - s.y);
          }}
          onMouseUp={() => { panState.current = null; forcePanRef.current = false; }}
          onMouseLeave={() => { panState.current = null; forcePanRef.current = false; }}
        >
          {!isScaled && (
            <div
              className="sticky top-0 z-50 -mx-3 -mt-3 mb-3 px-4 py-2 flex items-center gap-3 text-white"
              style={{ backgroundColor: "#DA988A" }}
              data-testid="banner-not-scaled"
            >
              <AlertTriangle className="h-4 w-4 flex-shrink-0" />
              <span className="text-sm flex-1">
                This plan is not scaled — select a scale or calibrate before measuring
              </span>
              <Popover open={scalePopoverOpen} onOpenChange={setScalePopoverOpen}>
                <PopoverTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    className="bg-white/15 border-white/40 text-white hover:bg-white/25"
                    data-testid="button-open-set-scale"
                  >
                    <Ruler className="h-4 w-4 mr-1" /> Set Scale
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3">
                  <div className="text-sm font-semibold mb-1">Set scale</div>
                  <div className="text-xs text-muted-foreground mb-3">
                    Pick a standard architect's scale, or calibrate against a known dimension on the plan.
                  </div>
                  <div className="grid grid-cols-3 gap-2 mb-3">
                    {STANDARD_SCALES.map((r) => (
                      <Button
                        key={r}
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          await handleStandardScale(r);
                          setScalePopoverOpen(false);
                        }}
                        data-testid={`button-scale-${r}`}
                      >
                        1:{r}
                      </Button>
                    ))}
                  </div>
                  <Button
                    variant="default"
                    size="sm"
                    className="w-full"
                    onClick={() => {
                      setScalePopoverOpen(false);
                      handleStartCalibration();
                    }}
                    data-testid="button-calibrate-from-plan"
                  >
                    <Ruler className="h-4 w-4 mr-1" /> Calibrate from a plan dimension
                  </Button>
                </PopoverContent>
              </Popover>
            </div>
          )}
          <div
            className="mx-auto bg-white shadow-sm relative"
            style={{
              width: finalRenderWidth,
              transform: `rotate(${rotation}deg)`,
              transformOrigin: "center center",
            }}
            onClick={handleSelectClick}
          >
            <Document
              key={`main-${pdfReloadKey}`}
              file={documentFile}
              onLoadSuccess={({ numPages }) => setPdfPageCount(numPages)}
              loading={
                previewPlaceholder ?? (
                  <div className="p-8 text-sm text-muted-foreground flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading PDF…
                  </div>
                )
              }
              error={
                <div className="p-8 flex flex-col items-start gap-3">
                  <div className="text-sm text-destructive">
                    The plan couldn't be loaded. This is usually a temporary
                    network hiccup — try again.
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPdfReloadKey((k) => k + 1)}
                    data-testid="button-retry-pdf"
                  >
                    <RotateCw className="h-4 w-4" />
                    Try again
                  </Button>
                </div>
              }
            >
              {/* Only the PDF fades — the drawing and mark-up canvases are
                  siblings outside this wrapper, so they stay at full strength. */}
              <div style={{ opacity: planOpacity / 100 }} data-testid="plan-page-fade">
              <Page
                pageNumber={currentPage}
                width={finalRenderWidth}
                renderTextLayer={false}
                renderAnnotationLayer={false}
                loading={previewPlaceholder ?? undefined}
                onLoadSuccess={(page: any) => {
                  // We need the *rendered* (rotation-aware) page width in PDF
                  // user units so scaled measurements line up with what the
                  // user actually sees on screen.
                  //
                  // pdf.js's getViewport({scale:1}).width is the canonical
                  // source — it applies the page's internal /Rotate. The
                  // react-pdf `originalWidth` / `view` properties are taken
                  // from the unrotated MediaBox, so for landscape A-series
                  // paper (√2 aspect ratio) using them gives an 18.055m line
                  // reading as 12.77m (= 18055 / √2).
                  let widthPt = 0;
                  try {
                    if (typeof page.getViewport === "function") {
                      const vp = page.getViewport({ scale: 1 });
                      if (vp && typeof vp.width === "number") widthPt = vp.width;
                    }
                  } catch {/* fall through to manual calc */}
                  if (widthPt <= 0 && Array.isArray(page.view) && page.view.length === 4) {
                    let w = page.view[2] - page.view[0];
                    let h = page.view[3] - page.view[1];
                    const rot = ((page.rotate ?? 0) % 360 + 360) % 360;
                    if (rot === 90 || rot === 270) [w, h] = [h, w];
                    widthPt = w;
                  }
                  if (widthPt > 0) {
                    const userUnit = typeof page.userUnit === "number" && page.userUnit > 0 ? page.userUnit : 1;
                    setPageWidthMm(widthPt * userUnit * (25.4 / 72));
                  }
                }}
                onRenderSuccess={(page: any) =>
                  setPageDims({ width: page.width, height: page.height })
                }
              />
              </div>
            </Document>
            {pageDims && (
              <>
                <TakeoffDrawingCanvas
                  width={finalRenderWidth}
                  height={finalRenderHeight}
                  highlightedShape={highlightedShape}
                  drawMode={markupMode ? "select" : drawMode}
                  selectedColor={activeMeasurement?.color ?? "#A890D4"}
                  selectedFillPattern={(activeMeasurement?.fillPattern as FillPattern) || "solid"}
                  selectedLineType={(activeMeasurement?.lineType as LineType) || "solid"}
                  selectedLineSize={activeMeasurement?.lineSize ?? 2}
                  measurements={planMeasurements}
                  deducting={deducting}
                  pageId={currentPageData?.id ?? null}
                  highlightedId={highlightedId}
                  onAreaComplete={(pts) => finishGeometry(pts, "area")}
                  onLinearComplete={(pts) =>
                    finishGeometry(pts, activeMeasurement?.measurementType === "wall" ? "wall" : "linear")}
                  onCountClick={async (p) => {
                    if (!activeMeasurement) return;
                    await finishGeometry([p], "count");
                  }}
                  onCalibrateComplete={handleCalibrateComplete}
                />
                <TakeoffMarkupCanvas
                  width={finalRenderWidth}
                  height={finalRenderHeight}
                  markupMode={markupMode}
                  selectedColor={markupColor}
                  brushSize={brushSize}
                  brushOpacity={brushOpacity}
                  selectMode={drawMode === "select" && !markupMode}
                  selectedMarkupId={selectedMarkupId}
                  onSelectMarkup={setSelectedMarkupId}
                  markups={markups}
                  visible={true}
                  formatDimensionLabel={formatDimensionLabel}
                  onCreate={(d) => createMarkup.mutate(d as any)}
                  onUpdate={(id, data) => updateMarkup.mutate({ id, data })}
                  onDelete={(id) => deleteMarkup.mutate(id)}
                />
              </>
            )}
          </div>

          {selectedMeasurement && selection && (
            <SelectionToolbar
              key={selectedMeasurement.id}
              x={selection.x}
              y={selection.y}
              measurement={selectedMeasurement}
              markCount={normalizeEntries(selectedMeasurement.geometry, selectedMeasurement.pageId).length}
              onClose={() => { setSelection(null); setHighlightedShape(null); }}
              onChange={(data) => updateMeasurement.mutate({ id: selectedMeasurement.id, data })}
              onDeleteMark={() => {
                handleDeleteShape(selectedMeasurement, selection.index);
                setSelection(null);
              }}
              onDeleteItem={() => {
                deleteMeasurement.mutate(selectedMeasurement.id);
                setSelection(null);
              }}
            />
          )}

          {panelCollapsed && (
            <div className="sticky bottom-6 flex justify-end pr-2 mt-2 z-20 pointer-events-none">
              <Button
                size="sm"
                className="pointer-events-auto rounded-full shadow-md"
                onClick={beginCreate}
                data-testid="fab-add-measurement"
              >
                <Plus className="h-4 w-4 mr-1" /> Add measurement
              </Button>
            </div>
          )}
        </div>
      </div>{/* end canvas row */}
      </div>{/* end left column — page tabs, toolbar, canvas */}

        {panelCollapsed ? (
          <div className="flex-shrink-0 w-8 border-l border-border bg-card flex flex-col items-center pt-2">
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setPanelCollapsed(false)}
              title="Show measurements panel"
              data-testid="button-expand-panel"
            >
              <ArrowLeft className="h-4 w-4 rotate-180" />
            </Button>
          </div>
        ) : (
          <div ref={panelEl} className="flex-shrink-0 flex" style={{ width: panelWidth }}>
            {/* Drag to widen. The panel was a fixed w-72 (288px), which cannot
                hold a real item name — "Waterproofing — Bath 2 walls" truncates
                at any font size — and a take-off list is read far more often
                than the plan beside it is wide. */}
            <div
              className="w-1.5 -mr-1.5 z-20 cursor-col-resize group/resize flex-shrink-0"
              onMouseDown={startPanelResize}
              title="Drag to resize the panel"
              data-testid="handle-panel-resize"
            >
              <div className="w-px h-full mx-auto bg-border/0 group-hover/resize:bg-border transition-colors" />
            </div>
            <div className="flex-1 min-w-0">
            <TakeoffMeasurementPanel
              projectId={projectId}
              plan={plan}
              measurements={planMeasurements}
              currentPageId={currentPageData?.id ?? null}
              pageNumberById={pageNumberById}
              categories={categories}
              highlightedId={highlightedId}
              onHighlight={setHighlightedId}
              onAddClick={beginCreate}
              onEditClick={handleEditMeasurement}
              activeDrawingId={activeMeasurementId}
              onActivateDrawing={handleActivateMeasurement}
              highlightedShape={highlightedShape}
              onHighlightShape={setHighlightedShape}
              onShowShape={handleShowShape}
              onDeleteShape={handleDeleteShape}
              onCollapse={() => setPanelCollapsed(true)}
              onLoadTemplate={() => setLoadTemplateOpen(true)}
              onSaveTemplate={() => setSaveTemplateOpen(true)}
            />
            </div>
          </div>
        )}
      </div>{/* end content row — left column + measurement panel */}

      <div className="h-8 flex items-center px-3 text-xs bg-[#3d3d3d] text-[#cccccc]">
        <span data-testid="status-message">{statusMessage}</span>
        {activeMeasurement && (
          <span className="ml-3 opacity-80">
            Drawing: <span className="font-medium">{activeMeasurement.name}</span> ({takeoffTypeLabel(activeMeasurement.measurementType)})
          </span>
        )}
        {markupMode && (
          <span className="ml-3 opacity-80">
            Markup: <span className="font-medium">{markupMode}</span>
          </span>
        )}
      </div>

      <TakeoffMeasurementFormModal
        open={createOpen}
        onOpenChange={(o) => {
          setCreateOpen(o);
          if (!o) setEditingMeasurement(null);
        }}
        projectId={projectId}
        categories={categories}
        editing={editingMeasurement}
        onSubmit={handleFormSubmit}
      />

      <TakeoffScaleModal
        open={scaleModalOpen}
        onOpenChange={setScaleModalOpen}
        pixelLength={calibrationPxLength}
        onSave={handleSaveCalibration}
      />

      <LoadTemplateModal
        open={loadTemplateOpen}
        onOpenChange={setLoadTemplateOpen}
        projectId={projectId}
        plans={[{ id: plan.id }]}
        categories={categories}
        targetPageNumber={currentPage}
        onSuccess={() => {
          // Always refetch pages so currentPageData becomes available when the
          // page row was lazily created during import (pages query drives the
          // pageMeasurementsKey derivation and its enabled flag).
          queryClient.invalidateQueries({ queryKey: pagesKey });
          if (pageMeasurementsKey) {
            queryClient.invalidateQueries({ queryKey: pageMeasurementsKey });
          }
        }}
      />

      <SaveTemplateModal
        open={saveTemplateOpen}
        onOpenChange={setSaveTemplateOpen}
        measurements={planMeasurements}
        categories={categories}
      />
    </div>
  );
}

function SelectionToolbar({
  x, y, measurement, markCount, onClose, onChange, onDeleteMark, onDeleteItem,
}: {
  x: number; y: number;
  measurement: TakeoffMeasurement;
  /** How many marks the item has in total, across every page. */
  markCount: number;
  onClose: () => void;
  onChange: (data: Partial<TakeoffMeasurement>) => void;
  onDeleteMark: () => void;
  onDeleteItem: () => void;
}) {
  const [name, setName] = useState(measurement.name);
  return (
    <div
      className="fixed z-50 bg-card border border-border rounded-md shadow-lg p-2 flex items-center gap-2"
      style={{ left: x + 10, top: y + 10 }}
      data-testid="selection-toolbar"
    >
      <TakeoffColorPicker
        color={measurement.color}
        onChange={(c) => onChange({ color: c } as any)}
        testId={`sel-color-${measurement.id}`}
      />
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name !== measurement.name && onChange({ name } as any)}
        className="h-7 w-40 text-xs"
      />
      <span className="text-xs text-muted-foreground tabular-nums">
        {Math.round((measurement.quantity ?? 0) * 100) / 100} {measurement.unit}
      </span>
      {/* Deletes the mark that was clicked. This button used to delete the whole
          item — every mark on it, on every page — which is not what clicking
          one shape and pressing a bin asks for. Removing the item outright is
          still here, said out loud, and only offered when there is more than
          one mark to distinguish it from. */}
      <Button
        size="icon"
        variant="ghost"
        onClick={onDeleteMark}
        aria-label={markCount > 1 ? "Delete this mark" : "Delete this mark (the item's last one)"}
        title={markCount > 1 ? `Delete this mark — ${markCount - 1} would be left` : "Delete this mark — it is the item's last one"}
        data-testid="selection-delete-mark"
      >
        <Trash2 className="h-4 w-4 text-destructive" />
      </Button>
      {markCount > 1 && (
        <Button
          size="sm"
          variant="ghost"
          onClick={onDeleteItem}
          className="h-7 px-2 text-xs text-destructive"
          title={`Delete ${measurement.name} and all ${markCount} of its marks`}
          data-testid="selection-delete-item"
        >
          All {markCount}
        </Button>
      )}
      <Button size="icon" variant="ghost" onClick={onClose} aria-label="Close">
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}

function ToolBtn({
  children, active, onClick, disabled, label, testId,
}: {
  children: React.ReactNode;
  active?: boolean;
  onClick: () => void;
  disabled?: boolean;
  label: string;
  testId: string;
}) {
  return (
    <Button
      size="sm"
      variant={active ? "secondary" : "ghost"}
      onClick={onClick}
      disabled={disabled}
      title={label}
      data-testid={`button-${testId}`}
    >
      {children}
    </Button>
  );
}

function Divider() {
  return <span className="h-5 w-px bg-border mx-1" />;
}
