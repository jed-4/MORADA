/**
 * What the estimate's Client tab mirrors: the proposal quoting this estimate,
 * or — with none — the default proposal settings.
 *
 * Nothing here is saved. The Show chips and the proposal picked are for the
 * person looking, for as long as the page is open; the settings themselves live
 * on the proposal and are changed there.
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProposalItem, ProposalSection } from "@shared/schema";
import {
  DEFAULT_PREVIEW_ALLOWANCES,
  DEFAULT_PREVIEW_CONTENT,
  proposalsForEstimate,
  resolveEstimateToggles,
  type MirrorProposal,
  type PricingMode,
} from "@shared/proposalEstimateModel";
import { frozenPdfHref } from "@/components/proposals/frozenPdf";
import { useFrozenPdfText } from "@/components/proposals/frozenPdfText";

export type ClientMirrorProposal = MirrorProposal & { sentPdfPath?: string | null; hasSentPdf?: boolean; name?: string | null; projectId?: string | null; layoutSettings?: unknown };

export interface ClientShow {
  groupTotals: boolean;
  lineItems: boolean;
  descriptions: boolean;
  quantities: boolean;
  allowancePricing: boolean;
}

export interface ClientSettings {
  pricingMode: PricingMode;
  showGst: boolean;
  content: Record<string, unknown>;
  /** The estimate section itself, for its intro text. */
  section: ProposalSection | null;
  /** Null when the proposal leaves the Allowances page out. */
  allowances: { content: Record<string, unknown>; sectionId?: string; section: ProposalSection | null } | null;
  typedAllowances: ProposalItem[];
}

const asContent = (s: ProposalSection | null | undefined) => (s?.content as Record<string, unknown> | null) ?? {};

/** A proposal's own settings, or the defaults when there is no proposal. */
export function clientSettings(
  proposal: ClientMirrorProposal | null,
  sections: ProposalSection[],
  typedAllowances: ProposalItem[],
  estimateId: string | null | undefined,
): ClientSettings {
  if (!proposal) {
    return {
      pricingMode: "itemised",
      showGst: true,
      content: DEFAULT_PREVIEW_CONTENT,
      section: null,
      allowances: { content: DEFAULT_PREVIEW_ALLOWANCES, section: null },
      typedAllowances: [],
    };
  }
  const layout = (proposal.layoutSettings ?? null) as { pricingMode?: PricingMode; showGst?: boolean } | null;
  const enabled = sections.filter((s) => s.isEnabled !== false).sort((a, b) => a.order - b.order);
  const estimateSections = enabled.filter((s) => s.sectionType === "estimate");
  // A document can quote more than one estimate; take the section for this one.
  const section =
    estimateSections.find((s) => (asContent(s).estimateId ?? proposal.estimateId) === estimateId) ?? estimateSections[0] ?? null;
  const schedule = enabled.find((s) => s.sectionType === "allowances") ?? null;
  return {
    pricingMode: layout?.pricingMode ?? "itemised",
    showGst: layout?.showGst ?? true,
    content: asContent(section),
    section,
    allowances: schedule ? { content: asContent(schedule), sectionId: schedule.id, section: schedule } : null,
    typedAllowances,
  };
}

/** The Show chips as the settings have them, before anyone touches one. */
export function showFromSettings(s: ClientSettings): ClientShow {
  const { toggles, hideLineItems } = resolveEstimateToggles(s.content, s.pricingMode, s.showGst);
  return {
    groupTotals: toggles.showSubtotals !== false,
    lineItems: !hideLineItems,
    descriptions: !!toggles.description,
    quantities: !!toggles.quantity,
    allowancePricing: !!toggles.allowancePricing,
  };
}

/** The settings with the chips applied — for this preview only. */
export function applyShow(s: ClientSettings, show: Partial<ClientShow>): ClientSettings {
  if (Object.keys(show).length === 0) return s;
  const now = { ...showFromSettings(s), ...show };
  const own = s.content;
  // Switched from Section totals to lines: start from what itemised prints.
  const base = resolveEstimateToggles(own, "itemised", s.showGst);
  const columnToggles: Record<string, boolean> = {
    ...base.toggles,
    showSubtotals: now.groupTotals,
    description: show.descriptions ?? (s.pricingMode === "itemised" ? now.descriptions : base.toggles.description),
    quantity: now.quantities,
    unit: show.quantities ?? !!base.toggles.unit,
    allowancePricing: show.allowancePricing ?? (s.pricingMode === "itemised" ? now.allowancePricing : base.toggles.allowancePricing),
  };
  return {
    ...s,
    pricingMode: now.lineItems ? "itemised" : now.groupTotals ? "section_totals" : "lump_sum",
    content: { ...own, visibleColumns: undefined, columnToggles, subtotalBasis: base.subtotalBasis },
  };
}

/**
 * The stored PDF whose order the Allowances follow, if there is one: the client
 * is holding that document, and the two should read the same line by line.
 */
export function mirroredPdfHref(proposal: ClientMirrorProposal | null, settings: ClientSettings): string | null {
  if (!proposal || !settings.allowances) return null;
  return frozenPdfHref({ id: proposal.id, status: proposal.status ?? "draft", sentPdfPath: proposal.sentPdfPath ?? null, hasSentPdf: proposal.hasSentPdf });
}

export function useClientMirror(args: {
  estimateId: string | null | undefined;
  proposals: ClientMirrorProposal[] | undefined;
  /** Only read a proposal once the Client tab has been opened. */
  enabled: boolean;
}) {
  const { estimateId, proposals, enabled } = args;
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [show, setShow] = useState<Partial<ClientShow>>({});

  const linked = useMemo(() => proposalsForEstimate(proposals, estimateId), [proposals, estimateId]);
  const proposal = linked.find((p) => p.id === pickedId) ?? linked[0] ?? null;

  // Chips belong to the settings they were switched against.
  useEffect(() => setShow({}), [estimateId, proposal?.id]);

  const { data: sections, isError: sectionsError } = useQuery<ProposalSection[]>({
    queryKey: ["/api/proposals", proposal?.id, "sections"],
    enabled: enabled && !!proposal,
  });
  const { data: typed } = useQuery<ProposalItem[]>({
    queryKey: ["/api/proposals", proposal?.id, "items"],
    enabled: enabled && !!proposal,
  });

  const base = useMemo(
    () => clientSettings(proposal, sections ?? [], typed ?? [], estimateId),
    [proposal, sections, typed, estimateId],
  );
  const settings = useMemo(() => applyShow(base, show), [base, show]);
  const baseShow = useMemo(() => showFromSettings(base), [base]);
  const printed = useFrozenPdfText(enabled ? mirroredPdfHref(proposal, base) : null);

  return {
    linked,
    proposal,
    pick: setPickedId,
    /** The stored PDF's words, for the order it lists things in. */
    printed,
    settings,
    show: { ...baseShow, ...show } as ClientShow,
    overridden: (Object.keys(show) as (keyof ClientShow)[]).some((k) => show[k] !== baseShow[k]),
    toggle: (key: keyof ClientShow) => setShow((s) => ({ ...s, [key]: !({ ...baseShow, ...s } as ClientShow)[key] })),
    reset: () => setShow({}),
    /** The list, or the mirrored proposal's own settings, are still on their way. */
    loading: proposals === undefined || (!!proposal && !sections && !sectionsError),
    failed: !!proposal && sectionsError,
  };
}

export type ClientMirror = ReturnType<typeof useClientMirror>;
