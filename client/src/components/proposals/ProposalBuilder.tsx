import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '@/hooks/use-auth';
import { pdf } from '@react-pdf/renderer';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { useToast } from '@/hooks/use-toast';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Archive, ArchiveRestore, GripVertical, Plus, Download, Eye, EyeOff, Loader2, Trash2, Copy, History, FileText, ArrowRight, ArrowLeft, Send, CheckCircle, XCircle, FileCheck, MoreHorizontal, Lock, LockOpen, BellRing, CheckCircle2, LayoutTemplate, CornerDownRight, AlertCircle, Link2, SlidersHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useLocation } from 'wouter';
import { format as formatDate } from 'date-fns';
import type { Proposal, ProposalSection, Project, ProposalPaymentMilestone, ProposalAcceptance, ProposalItem, Contact, Estimate, EstimateGroup, EstimateItem, InsertProposal } from '@shared/schema';
import { ProposalDocument } from './pdf/ProposalDocument';
import { PDFPreview } from './PDFPreview';
import { useProposalPdf, useProposalEstimates } from './useProposalPdf';
import { ProposalSectionList } from './ProposalSectionList';
import { ProposalSidePanel, type SidePanelTab } from './ProposalSidePanel';
import { ProposalInfoSheet } from './ProposalInfoSheet';
import { ProposalStatusChip, RevisionChip } from './ProposalStatusChip';
import { useLinkedEstimate, proposalDisplayTotalCents, formatProposalDate, frozenPdfHref } from './proposalFacts';
import { proposalActions, patchProposalList } from './proposalActions';
import { ProposalDecisionDialog, type DecisionDetails, type ProposalDecision } from './ProposalDecisionDialog';
import { blobToBase64 } from './blobToBase64';
import { displayStatus } from '@shared/proposalExpiry';
import { AllowanceColumnsEditor, EstimateEditor, TermsTemplatePicker, TextStyleEditor } from './SectionEditor';
import { ImportedPdfEditor } from './ImportedPdfEditor';
import { CoverTemplatePicker } from './CoverTemplatePicker';
import { RichTextEditor } from '@/components/RichTextEditor';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PROPOSAL_PLACEHOLDER_TOKENS } from './pdf/placeholders';
import { SendProposalDialog } from './SendProposalDialog';
import { MarkProposalSentDialog } from './MarkProposalSentDialog';
import { isProposalEditable } from '@shared/proposalLock';
import { ProposalRemindersDialog } from './ProposalRemindersDialog';
import { useQuery, useMutation } from '@tanstack/react-query';
import { apiRequest, queryClient } from '@/lib/queryClient';
import { cn } from '@/lib/utils';
import { revisionLabel, proposalFileName } from '@/components/proposals/proposalDisplay';
import { summaryHasContent } from '@/components/proposals/pdf/sections/SummarySection';
import { ProposalDetailsCard } from '@/components/proposals/ProposalDetailsCard';
import { documentToTemplatePayload, type ProposalDocumentSource } from '@/components/proposals/proposalDocumentSource';
import {
  readTemplateStamp,
  sectionsWithLocalEdits,
  templateHasMovedOn,
  withTemplateStamp,
} from '@/components/proposals/templateProvenance';
import { PDF_COLORS } from '@/components/pdf/shared/pdfTokens';
import { buildDefaultSections, type CompanySettingsForSections } from '@/components/proposals/defaultSections';
import { mergeImportedPages, importedSectionsInOrder } from '@/components/proposals/pdf/mergeImportedPages';
import { buildProposalPlaceholderContext } from '@/components/proposals/pdf/proposalContext';
import { substitutePlaceholders } from '@/components/proposals/pdf/placeholders';

const PROPOSAL_PLACEHOLDERS = PROPOSAL_PLACEHOLDER_TOKENS;

/** Sentinel for the built-in structure, which is not a saved template. */
const STANDARD_STRUCTURE = '__standard__';

/**
 * Sections whose whole body is prose. The generic "Intro text" field earns its
 * place above a table — a lead-in over the estimate or the payment schedule —
 * but above a cover letter it is only the first paragraph with extra steps, in
 * a second editor that formats differently from the one below it. These two get
 * one field; existing intro text is offered for merging rather than stranded.
 */
const PROSE_BODY_KEY: Record<string, string> = {
  cover_letter: 'letterText',
  scope: 'scopeText',
  summary: 'summaryText',
  closing: 'closingText',
  estimate: 'estimateDescriptionHtml',
};

/** True when rich text holds something other than empty markup. */
function hasRichText(html: string | null | undefined): boolean {
  if (!html) return false;
  return html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim().length > 0;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const SECTION_TYPE_LABELS: Record<string, string> = {
  cover_page: "Cover Page",
  imported_pdf: "Imported PDF",
  cover_letter: "Cover Letter",
  scope: "Scope of Work",
  estimate: "Estimate",
  summary: "Summary",
  allowances: "Allowances",
  inclusions_exclusions: "Inclusions & Exclusions",
  closing: "Closing",
  closing_letter: "Closing Letter",
  attachments: "Attachments",
  terms_conditions: "Terms & Conditions",
  payment_schedule: "Payment Schedule",
  signature: "Signature",
  custom: "Custom Section",
};

interface SectionEditorProps {
  section: ProposalSection;
  onSectionUpdate: (sectionId: string, updates: Partial<ProposalSection>) => void;
  /** Back to the list. */
  onBack: () => void;
  projectId: string;
  project?: Project;
  client?: Contact;
  /** Whether a payment schedule is in the document — it carries the totals. */
  hasPaymentSchedule?: boolean;
  /** False for the first row and for the cover page, which always stands alone. */
  canJoinPrevious?: boolean;
  /** Named in the hint, so "continues under…" says under what. */
  previousSectionName?: string;
  /** True when this section is set to continue the sheet above it. */
  joinsPrevious?: boolean;
  /** True when the section is enabled but has nothing to render. */
  printsNothing?: boolean;
  /** The company-wide masthead setting, which still picks the default cover. */
  documentStyle?: 'style1' | 'style2';
  /** False in a template, which has no proposal to hang milestones from. */
  canMilestones?: boolean;
}

/**
 * One section's editor, across the full height of the side panel.
 *
 * This used to accordion-open inside its row in the list, which squeezed a
 * rich-text editor between two neighbours in a 340px column. It now replaces
 * the list while open, with the way back pinned at the top.
 */
function SectionEditor({ section, onSectionUpdate, onBack, projectId, project, client, hasPaymentSchedule, canJoinPrevious, previousSectionName, joinsPrevious, printsNothing, documentStyle, canMilestones = true }: SectionEditorProps) {
  const [localName, setLocalName] = useState(section.name);
  const sectionDescriptionHtml = (section as ProposalSection & { descriptionHtml?: string | null }).descriptionHtml;
  const [localDescriptionHtml, setLocalDescriptionHtml] = useState<string>(
    sectionDescriptionHtml || section.description || "",
  );
  const [localDescriptionText, setLocalDescriptionText] = useState<string>(section.description || "");
  const [localContent, setLocalContent] = useState<Record<string, any>>(section.content || {});
  const [localIsEnabled, setLocalIsEnabled] = useState(section.isEnabled !== false);

  // Only reset local state when the section ID changes (switching to a different section)
  // This prevents infinite loops while still allowing updates from the server
  useEffect(() => {
    const html = (section as ProposalSection & { descriptionHtml?: string | null }).descriptionHtml;
    setLocalName(section.name);
    setLocalDescriptionHtml(html || section.description || "");
    setLocalDescriptionText(section.description || "");
    setLocalContent(section.content || {});
    setLocalIsEnabled(section.isEnabled !== false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section.id]);

  const handleToggleEnabled = (enabled: boolean) => {
    setLocalIsEnabled(enabled);
    onSectionUpdate(section.id, { isEnabled: enabled });
  };

  /**
   * Autosave.
   *
   * These fields used to live in local state behind a per-section "Save
   * Changes" button, next to the page's own Save. Collapse the accordion or
   * leave the page without pressing the inner one and the text was gone, with
   * no warning and no way back — the outer Save did not cover it.
   *
   * Edits now persist on their own a beat after you stop typing, and any
   * pending edit is flushed on unmount, which is what navigating away and
   * closing the accordion both do.
   */
  const pending = useRef<Partial<ProposalSection> | null>(null);
  const firstRun = useRef(true);
  const onSectionUpdateRef = useRef(onSectionUpdate);
  onSectionUpdateRef.current = onSectionUpdate;

  useEffect(() => {
    // Skip the mount pass, and the re-seed when switching section, or every
    // section would write itself back to the server just for being rendered.
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    pending.current = {
      name: localName,
      description: localDescriptionText,
      descriptionHtml: localDescriptionHtml,
      content: localContent,
    } as Partial<ProposalSection>;

    const t = setTimeout(() => {
      if (!pending.current) return;
      onSectionUpdateRef.current(section.id, pending.current);
      pending.current = null;
    }, 700);
    return () => clearTimeout(t);
  }, [localName, localDescriptionText, localDescriptionHtml, localContent, section.id]);

  // Flush whatever the debounce still holds when this row goes away.
  useEffect(() => () => {
    if (pending.current) {
      onSectionUpdateRef.current(section.id, pending.current);
      pending.current = null;
    }
  }, [section.id]);

  const sectionTypeLabel = SECTION_TYPE_LABELS[section.sectionType || "custom"] || "Section";

  // Prose-only sections hide the intro editor. Anything already in it is
  // surfaced for merging instead of quietly becoming uneditable.
  const proseBodyKey = PROSE_BODY_KEY[section.sectionType || ""];
  const [bodyEpoch, setBodyEpoch] = useState(0);

  /**
   * An imported PDF is not a page Morada draws — it IS the uploaded design, and
   * ProposalDocument renders nothing of its own for it (see the reserved-slot
   * branch there). So the two controls that style and add Morada's own prose
   * have nothing to act on, and offering them meant you could type an intro,
   * be told the section saved, and never find the words anywhere in the
   * document. Text goes onto these pages one way: a merge field, stamped on
   * top of the design.
   */
  const drawsOwnPage = section.sectionType !== "imported_pdf";
  const strandedIntro =
    !!proseBodyKey &&
    (hasRichText(localDescriptionHtml) || !!localDescriptionText?.trim());

  const mergeIntroIntoBody = () => {
    if (!proseBodyKey) return;
    const intro = hasRichText(localDescriptionHtml)
      ? localDescriptionHtml
      : localDescriptionText?.trim()
      ? `<p>${escapeHtml(localDescriptionText.trim())}</p>`
      : "";
    const body = String((localContent as Record<string, unknown>)[proseBodyKey] ?? "");
    setLocalContent({ ...localContent, [proseBodyKey]: `${intro}${body}` });
    setLocalDescriptionHtml("");
    setLocalDescriptionText("");
    // RichTextEditor only pushes a new `content` prop into TipTap when its
    // isInternalChange guard happens to be clear, so a programmatic rewrite can
    // be swallowed — the text persists but the box still shows the old copy,
    // which reads as "the merge deleted my letter". Bumping the key remounts
    // the editor on the new content instead of hoping the sync lands.
    setBodyEpoch((n) => n + 1);
  };

  return (
    <div className="flex flex-col" data-testid={`section-editor-${section.id}`}>
        <div className="sticky top-0 z-10 -mx-3 flex h-10 items-center gap-2 border-b border-[#EFECE7] bg-card px-3 dark:border-[#36332F]">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline"
            data-testid="button-back-to-sections"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Sections
          </button>
          <div className="flex-1" />
          {printsNothing && (
            <span className="text-[9px] font-medium uppercase tracking-wide text-amber">Not printing</span>
          )}
          {joinsPrevious && (
            <CornerDownRight className="h-3 w-3 text-muted-foreground/60" aria-label="Continues on the previous page" />
          )}
          <span className="text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
            {sectionTypeLabel}
          </span>
          <Switch
            checked={localIsEnabled}
            onCheckedChange={handleToggleEnabled}
            className="scale-90"
            aria-label={localIsEnabled ? 'Leave this section out' : 'Include this section'}
            data-testid={`switch-section-enabled-${section.id}`}
          />
        </div>
          <div className="space-y-4 pt-4">
            <div className="space-y-2">
              <Label htmlFor={`section-name-${section.id}`}>Section title</Label>
              <Input
                id={`section-name-${section.id}`}
                value={localName}
                onChange={(e) => setLocalName(e.target.value)}
                placeholder="Enter section name"
              />
            </div>

            {/* Section-wide, so it sits above the fields it governs rather than
                inside one of them. */}
            {drawsOwnPage && (
              <TextStyleEditor content={localContent} setContent={setLocalContent} />
            )}

            {!proseBodyKey && drawsOwnPage && (
              <div className="space-y-2">
                {/* Named for where it lands. It used to be "Description", which
                    said nothing about what it does — and on the Estimate section
                    sat directly above a second field with the identical label. */}
                <Label htmlFor={`section-description-${section.id}`}>Intro text</Label>
                <p className="text-xs text-muted-foreground">
                  Appears under the section heading in the document.
                </p>
                <RichTextEditor
                  content={localDescriptionHtml}
                  onChange={(html, text) => {
                    setLocalDescriptionHtml(html);
                    setLocalDescriptionText(text);
                  }}
                  placeholder="Optional — a line or two introducing this section"
                  placeholders={PROPOSAL_PLACEHOLDERS}
                  data-testid={`richtext-section-description-${section.id}`}
                />
              </div>
            )}

            {/* Said here rather than left to be discovered: the field a section
                normally offers is missing on purpose, and the thing that
                replaces it is a button further down. */}
            {!drawsOwnPage && (
              <p className="text-xs text-muted-foreground">
                This section is the uploaded design itself. Text goes on these pages with
                <span className="font-medium text-foreground"> Add merge fields</span> below.
              </p>
            )}

            {strandedIntro && (
              <div className="rounded-md border border-amber/40 bg-amber-light p-2.5 space-y-2">
                <p className="text-xs text-foreground">
                  This section has leftover intro text from when it had two separate
                  fields. It still prints above the body.
                </p>
                <div className="rounded border bg-card px-2 py-1.5 text-xs text-muted-foreground max-h-24 overflow-auto">
                  {localDescriptionText?.trim() ||
                    localDescriptionHtml.replace(/<[^>]*>/g, " ").trim()}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={mergeIntroIntoBody}
                  data-testid={`button-merge-intro-${section.id}`}
                >
                  <ArrowRight className="w-3 h-3 mr-1" />
                  Move to the top of the {section.sectionType === "scope" ? "scope" : "letter"}
                </Button>
              </div>
            )}

            {/* Section-specific content editors */}
            {section.sectionType === "cover_letter" && (
              <div className="space-y-2">
                <Label>Letter Content</Label>
                <RichTextEditor
                  key={`letter-${bodyEpoch}`}
                  content={localContent.letterText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, letterText: html })}
                  placeholder="Enter your cover letter text..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {(section.sectionType === "cover_letter" || section.sectionType === "scope") && (
              <div className="space-y-1.5">
                <Label>Price summary</Label>
                <p className="text-xs text-muted-foreground">
                  A small block with the proposal number, project, validity and total.
                  The price otherwise appears once, on the Payment Schedule.
                </p>
                <Select
                  value={(localContent.summaryPlacement as string) || "none"}
                  onValueChange={(v) => setLocalContent({ ...localContent, summaryPlacement: v })}
                >
                  <SelectTrigger className="h-8 text-xs" data-testid={`select-summary-placement-${section.id}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" className="text-xs">Don&apos;t show it</SelectItem>
                    <SelectItem value="top" className="text-xs">Above the text</SelectItem>
                    <SelectItem value="bottom" className="text-xs">Below the text</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            {section.sectionType === "scope" && (
              <div className="space-y-2">
                <Label>Scope of Work</Label>
                <RichTextEditor
                  key={`scope-${bodyEpoch}`}
                  content={localContent.scopeText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, scopeText: html })}
                  placeholder="Describe the scope of work..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {(section.sectionType === "closing_letter" || section.sectionType === "closing") && (
              <div className="space-y-2">
                <Label>Closing Content</Label>
                <RichTextEditor
                  content={localContent.closingText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, closingText: html })}
                  placeholder="Enter your closing text..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {section.sectionType === "summary" && (
              <div className="space-y-2">
                <Label>Summary Content</Label>
                {/* Says where the figures went, so their absence reads as a
                    decision rather than a bug. */}
                {hasPaymentSchedule && (
                  <p className="text-xs text-muted-foreground">
                    The totals print on the Payment Schedule, above the milestones they
                    are divided into. Turn that section off and they come back here.
                  </p>
                )}
                <RichTextEditor
                  content={localContent.summaryText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, summaryText: html })}
                  placeholder="Enter project summary..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {section.sectionType === "allowances" && (
              <div className="space-y-2">
                <Label>Allowances Notes</Label>
                <RichTextEditor
                  content={localContent.allowancesText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, allowancesText: html })}
                  placeholder="Optional notes on allowances..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {section.sectionType === "inclusions_exclusions" && (
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label>Inclusions</Label>
                  <RichTextEditor
                    content={localContent.inclusionsText || ""}
                    onChange={(html) => setLocalContent({ ...localContent, inclusionsText: html })}
                    placeholder="What is included..."
                    placeholders={PROPOSAL_PLACEHOLDERS}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Exclusions</Label>
                  <RichTextEditor
                    content={localContent.exclusionsText || ""}
                    onChange={(html) => setLocalContent({ ...localContent, exclusionsText: html })}
                    placeholder="What is excluded..."
                    placeholders={PROPOSAL_PLACEHOLDERS}
                  />
                </div>
              </div>
            )}

            {section.sectionType === "terms_conditions" && (
              <div className="space-y-2">
                <Label>Terms &amp; Conditions</Label>
                {/* The company already keeps its T&C somewhere — Settings →
                    Terms Templates. Without this the only way to get them into
                    a proposal was to find them and paste them, which is how
                    two proposals end up quoting different terms. Loading one
                    copies it in, so a proposal can still deviate. */}
                <TermsTemplatePicker
                  onPick={(text) => setLocalContent({ ...localContent, termsText: text })}
                  hasContent={!!(localContent.termsText || "").replace(/<[^>]*>/g, "").trim()}
                />
                <RichTextEditor
                  content={localContent.termsText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, termsText: html })}
                  placeholder="Enter terms and conditions..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {section.sectionType === "custom" && (
              <div className="space-y-2">
                <Label>Content</Label>
                <RichTextEditor
                  content={localContent.customText || ""}
                  onChange={(html) => setLocalContent({ ...localContent, customText: html })}
                  placeholder="Enter section content..."
                  placeholders={PROPOSAL_PLACEHOLDERS}
                />
              </div>
            )}

            {section.sectionType === "estimate" && (
              <div className="space-y-3">
                {/* Per-section estimate revision selector removed — the
                    proposal-level toolbar selector now drives every estimate
                    section's linked revision in one place. */}
                <EstimateEditor content={localContent} setContent={setLocalContent} />
              </div>
            )}

            {section.sectionType === "imported_pdf" && (
              <ImportedPdfEditor content={localContent} setContent={setLocalContent} />
            )}

            {section.sectionType === "allowances" && (
              <AllowanceColumnsEditor content={localContent} setContent={setLocalContent} />
            )}

            {section.sectionType === "payment_schedule" && (
              canMilestones ? (
                <PaymentScheduleEditor proposalId={section.proposalId} />
              ) : (
                /* Milestones are rows against a real proposal and a real
                   contract price, neither of which a template has. The
                   SECTION still belongs in the template — where it sits in
                   the document is part of the structure being designed — so
                   the section stays and only its figures are deferred. */
                <p className="text-xs text-muted-foreground">
                  The schedule itself is set on each proposal, where there is a
                  contract price to divide. This section reserves its place in
                  the document.
                </p>
              )
            )}

            {section.sectionType === "cover_page" && (
              <div className="space-y-4">
                <CoverTemplatePicker
                  section={section}
                  content={localContent}
                  setContent={setLocalContent}
                  documentStyle={documentStyle}
                />
                <div className="space-y-2">
                  <Label htmlFor={`project-title-${section.id}`}>Project Title</Label>
                  <Input
                    id={`project-title-${section.id}`}
                    value={localContent.projectTitle || ""}
                    onChange={(e) => setLocalContent({ ...localContent, projectTitle: e.target.value })}
                    placeholder={project?.name || "Enter project title"}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`client-name-${section.id}`}>Client Name</Label>
                  <Input
                    id={`client-name-${section.id}`}
                    value={localContent.clientName || ""}
                    onChange={(e) => setLocalContent({ ...localContent, clientName: e.target.value })}
                    placeholder={client?.name || "Enter client name"}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor={`subtitle-${section.id}`}>Subtitle</Label>
                  <Input
                    id={`subtitle-${section.id}`}
                    value={localContent.subtitle || ""}
                    onChange={(e) => setLocalContent({ ...localContent, subtitle: e.target.value })}
                    placeholder="Optional subtitle"
                  />
                </div>
                {/* Off by default: whether the price belongs on page one or
                    after the scope is a judgement call, not a default. */}
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label htmlFor={`show-price-${section.id}`}>Show the total</Label>
                    <p className="text-xs text-muted-foreground">
                      Puts the contract price on the cover, not ten pages in
                    </p>
                  </div>
                  <Switch
                    id={`show-price-${section.id}`}
                    checked={localContent.showPrice === true}
                    onCheckedChange={(v) => setLocalContent({ ...localContent, showPrice: v })}
                    data-testid={`switch-cover-show-price-${section.id}`}
                  />
                </div>
              </div>
            )}

            {/* Page furniture, at the foot of every section's editor. */}
            <div className="rounded-md border border-[#E9E9E7] bg-[#F6F3EE]/60 px-3 py-2.5 space-y-3 dark:border-[#36332F] dark:bg-[#24221F]" data-testid={`box-section-options-${section.id}`}>
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Show / hide options</p>
            {canJoinPrevious && (
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <Label htmlFor={`new-page-${section.id}`} className="text-xs">Start on a new page</Label>
                  <p className="text-xs text-muted-foreground">
                    {localContent.startOnNewPage === false
                      ? `Continues under ${previousSectionName ?? 'the section above'}, if there is room`
                      : 'Off lets it fill the space left on the previous page'}
                  </p>
                </div>
                <Switch
                  id={`new-page-${section.id}`}
                  checked={localContent.startOnNewPage !== false}
                  onCheckedChange={(v) => setLocalContent({ ...localContent, startOnNewPage: v })}
                  data-testid={`switch-section-new-page-${section.id}`}
                />
              </div>
            )}

            {/* Undefined means "whatever Layout says"; the switch sets an
                explicit override. A joined section shares the sheet's footer,
                so the setting belongs to whichever section opened it. */}
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor={`show-footer-${section.id}`} className="text-xs">Show footer</Label>
                <p className="text-xs text-muted-foreground">
                  {localContent.startOnNewPage === false
                    ? 'Set by the section that starts this page'
                    : localContent.showFooter === undefined
                    ? 'Following the document default'
                    : 'Overriding the document default'}
                </p>
              </div>
              <Switch
                id={`show-footer-${section.id}`}
                disabled={localContent.startOnNewPage === false}
                checked={localContent.showFooter !== false}
                onCheckedChange={(v) => setLocalContent({ ...localContent, showFooter: v })}
                data-testid={`switch-section-footer-${section.id}`}
              />
            </div>
            </div>

            {/* No Save button — edits persist on their own. See the autosave
                effect above for why this used to lose work. */}
          </div>
    </div>
  );
}

interface ProposalBuilderProps {
  /**
   * Where this document lives, and what it can do.
   *
   * The builder edits a document — sections and a layout. A real proposal
   * keeps that in proposal_sections; a template keeps it in one
   * proposal_templates row. Everything in between is identical and has to
   * stay identical, so there is one builder and the storage is a parameter.
   * See proposalDocumentSource.ts.
   */
  source: ProposalDocumentSource;
  proposal: Proposal;
  sections: ProposalSection[];
  project?: Project;
  onSectionsReorder: (sections: ProposalSection[]) => void;
  onSectionUpdate: (sectionId: string, updates: Partial<ProposalSection>) => void;
  onAddSection: () => void;
  companyLogo?: string;
  companyName?: string;
  primaryColor?: string;
  brandColor?: string;
  /** The company's accent, when this proposal has not overridden it. */
  companySecondaryColor?: string;
  documentStyle?: 'style1' | 'style2';
  /**
   * Optional DOM element to portal the proposal toolbar into (e.g. the page
   * header next to the Save button). When omitted, the toolbar renders
   * inline at the top of the builder.
   */
  toolbarSlot?: HTMLElement | null;
  /** Separate slot for the overflow menu, so it sits last in the header row. */
  menuSlot?: HTMLElement | null;
  projects?: Project[];
  lockProject?: boolean;
  onProposalUpdate?: (updates: Partial<InsertProposal>) => void;
  companySettings?: CompanySettingsForSections | null;
  /**
   * Called when the user picks an estimate revision from the toolbar
   * selector. The page-level handler is responsible for cascading the new
   * estimateId into all estimate sections AND persisting it on the
   * proposal in a single batched flow (one toast, optimistic refresh).
   */
  onEstimateRevisionPick?: (estimateId: string) => void;
}

/*
 * Stable empties for the queries that only a real proposal runs.
 *
 * `const { data: x = [] } = useQuery(...)` mints a NEW array on every render
 * whenever `data` is undefined — which is exactly what a disabled query
 * returns. Those arrays are dependencies of the PDF effect, so on a template
 * the effect re-ran every render, and since each run cancels the previous one
 * the preview never finished: "Generating PDF…" forever. It never showed up
 * on a proposal because there the queries resolve and react-query hands back
 * the same cached array each time.
 */
const NO_MILESTONES: ProposalPaymentMilestone[] = [];
const NO_PROPOSAL_ITEMS: ProposalItem[] = [];

// --- Proposal Template (full proposal) ---
type ProposalTemplate = {
  id: string;
  name: string;
  sections: Array<{
    sectionType: string;
    name: string;
    order: number;
    content?: any;
    description?: string | null;
    descriptionHtml?: string | null;
    isEnabled?: boolean;
  }>;
  layoutSettings?: Record<string, any>;
  /** Needed to tell whether the template has moved on since it was applied. */
  updatedAt?: string | Date | null;
};

interface ProposalTemplateBarProps {
  proposal: Proposal;
  sections: ProposalSection[];
  /**
   * 'picker' is the labelled select in the Details card — choosing the
   * structure is part of setting a proposal up. 'menu' is the toolbar icon,
   * which only saves the current proposal as a new template.
   */
  mode?: 'picker' | 'menu';
  /** For 'picker': rebuilds the standard structure. */
  onApplyStandard?: () => void;
  applyingStandard?: boolean;
}

function ProposalTemplateBar({ proposal, sections, mode = 'menu', onApplyStandard, applyingStandard }: ProposalTemplateBarProps) {
  const { toast } = useToast();
  const [templateName, setTemplateName] = useState('');
  const [showSave, setShowSave] = useState(false);
  const [showUpdate, setShowUpdate] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ title: string; description?: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);

  /* Templates are rows now, not a jsonb array on company_settings — see
     migration 0079. The array is still populated on older records and is
     deliberately left alone; nothing reads it any more. */
  const { data: templates = [] } = useQuery<ProposalTemplate[]>({
    queryKey: ['/api/proposal-templates'],
  });

  const applyMutation = useMutation({
    mutationFn: async (templateId: string) => {
      const tpl = templates.find((t) => t.id === templateId);
      if (!tpl) throw new Error('Template not found');

      // Insert template sections first (use a temporary order offset so they
      // don't collide with existing sections), then delete the originals.
      // If insertion fails midway we abort and roll back the partial inserts
      // so the proposal is never left in a half-rebuilt state.
      const orderOffset = sections.length + 1000;
      const createdIds: string[] = [];
      try {
        for (const ts of tpl.sections) {
          const created = (await apiRequest(
            `/api/proposals/${proposal.id}/sections`,
            'POST',
            {
              sectionType: ts.sectionType,
              name: ts.name,
              order: orderOffset + ts.order,
              content: ts.content ?? {},
              description: ts.description ?? null,
              descriptionHtml: ts.descriptionHtml ?? null,
              isEnabled: ts.isEnabled !== false,
            },
          )) as { id?: string } | null;
          if (created?.id) createdIds.push(created.id);
        }
      } catch (err) {
        await Promise.all(
          createdIds.map((id) =>
            apiRequest(`/api/proposal-sections/${id}`, 'DELETE').catch(() => undefined),
          ),
        );
        throw err;
      }

      // All template sections inserted — now remove the originals and renumber.
      // We surface any cleanup failures via toast/onError so a partial apply
      // is never silently accepted.
      const deleteResults = await Promise.allSettled(
        sections.map((s) => apiRequest(`/api/proposal-sections/${s.id}`, 'DELETE')),
      );
      const renumberResults = await Promise.allSettled(
        createdIds.map((id, i) =>
          apiRequest(`/api/proposal-sections/${id}`, 'PATCH', {
            order: tpl.sections[i]?.order ?? i,
          }),
        ),
      );
      const cleanupFailures =
        deleteResults.filter((r) => r.status === 'rejected').length +
        renumberResults.filter((r) => r.status === 'rejected').length;
      if (cleanupFailures > 0) {
        throw new Error(
          `Template applied but ${cleanupFailures} cleanup operation(s) failed; please refresh and review the section list.`,
        );
      }

      /* Layout settings, plus a note of where this document came from.
         Always PATCHed, even when the template carries no layout of its own:
         the stamp is the whole point, and skipping the write because
         `tpl.layoutSettings` happened to be empty would leave the proposal
         unable to tell you the template had moved on. */
      await apiRequest(`/api/proposals/${proposal.id}`, 'PATCH', {
        layoutSettings: withTemplateStamp(
          (tpl.layoutSettings as Record<string, unknown> | null) ??
            (proposal.layoutSettings as Record<string, unknown> | null),
          { id: tpl.id, name: tpl.name, at: new Date().toISOString() },
        ),
      });
      return tpl;
    },
    onSuccess: (tpl) => {
      queryClient.invalidateQueries({ queryKey: ['/api/proposals', proposal.id, 'sections'] });
      queryClient.invalidateQueries({ queryKey: ['/api/proposals', proposal.id] });
      queryClient.invalidateQueries({ queryKey: ['/api/proposals'] });
      toast({ title: 'Template applied', description: `Loaded "${tpl.name}".` });
    },
    onError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : 'Could not apply template';
      toast({ title: 'Error', description: msg, variant: 'destructive' });
    },
  });

  const documentAsTemplate = () =>
    documentToTemplatePayload(sections, proposal.layoutSettings as Record<string, unknown> | null);

  const updateMutation = useMutation({
    mutationFn: async (templateId: string) =>
      apiRequest(`/api/proposal-templates/${templateId}`, 'PATCH', documentAsTemplate()),
    onSuccess: (_res, templateId) => {
      queryClient.invalidateQueries({ queryKey: ['/api/proposal-templates'] });
      const name = templates.find((t) => t.id === templateId)?.name ?? 'the template';
      toast({ title: 'Template updated', description: `"${name}" now matches this proposal.` });
      setShowUpdate(false);
    },
    onError: () => {
      toast({ title: 'Could not update the template', variant: 'destructive' });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async (name: string) => {
      return await apiRequest('/api/proposal-templates', 'POST', {
        name,
        ...documentAsTemplate(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/proposal-templates'] });
      toast({ title: 'Template saved' });
      setTemplateName('');
      setShowSave(false);
    },
    onError: () => {
      toast({ title: 'Could not save template', variant: 'destructive' });
    },
  });

  if (mode === 'picker') {
    /* What this proposal was built from, and whether that has since changed.
       Both come off the proposal itself — see templateProvenance. */
    const stamp = readTemplateStamp(proposal);
    const sourceTemplate = stamp ? templates.find((t) => t.id === stamp.id) : undefined;
    const movedOn = templateHasMovedOn(stamp, sourceTemplate);

    /**
     * Say what will be lost, not just how much.
     *
     * The old confirm said "this will replace all 10 section(s)", which is true
     * and useless: it counts the sections rather than naming the work. Anything
     * that still matches the template is replaced by an identical copy and
     * costs nothing; what matters is the handful you have since typed into.
     */
    const run = (label: string, go: () => void, againstTemplate?: ProposalTemplate) => {
      if (sections.length === 0) { go(); return; }
      const edited = againstTemplate ? sectionsWithLocalEdits(sections, againstTemplate) : [];
      const listed = edited.slice(0, 6).join(', ');
      const more = edited.length > 6 ? ` and ${edited.length - 6} more` : '';
      setConfirmAction({
        title: `Apply "${label}"?`,
        description: againstTemplate
          ? edited.length > 0
            ? `All ${sections.length} sections are replaced with the template's. You have edited ${edited.length} of them since — ${listed}${more} — and those changes go.`
            : `All ${sections.length} sections are replaced with the template's. Nothing here differs from it, so nothing is lost.`
          : `This will replace all ${sections.length} current section(s).`,
        confirmLabel: 'Apply',
        destructive: edited.length > 0,
        run: go,
      });
    };
    return (
      <>
        {/* Said where the decision is made. A proposal is a SNAPSHOT of the
            template — deliberately, so a sent document cannot change under the
            client — but nothing ever said so, and a template finished after
            the proposal was built simply never arrived. */}
        {movedOn && (
          <div
            className="rounded-md border border-amber/50 bg-amber-light px-2.5 py-2 space-y-1"
            data-testid="text-template-moved-on"
          >
            <p className="flex items-center gap-1.5 text-xs font-medium text-[#8A5A12] dark:text-amber">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              Template changed
            </p>
            <p className="text-xs text-[#8A5A12]/90 dark:text-amber/90">
              "{stamp?.name}" was updated
              {sourceTemplate?.updatedAt ? ` on ${formatDate(new Date(sourceTemplate.updatedAt), 'd MMM yyyy')}` : ''}
              {' '}after this proposal was created. This draft keeps its current sections unless
              you pick the template again below.
            </p>
          </div>
        )}
        {stamp?.name && !movedOn && (
          <p className="text-[11px] text-muted-foreground" data-testid="text-template-built-from">
            Built from "{stamp.name}"
          </p>
        )}
        <Select
          // Deliberately uncontrolled: this is a chooser, not a stored value.
          // The proposal does record which template built it (the stamp above),
          // but showing that here would read as "currently set to", and picking
          // the same entry again is a re-apply, not a no-op.
          value=""
          disabled={applyMutation.isPending || !!applyingStandard}
          onValueChange={(id) => {
            if (id === STANDARD_STRUCTURE) {
              run('Standard structure', () => onApplyStandard?.());
              return;
            }
            const tpl = templates.find((t) => t.id === id);
            if (tpl) run(tpl.name, () => applyMutation.mutate(id), tpl);
          }}
        >
          <SelectTrigger className="h-7 text-xs" data-testid="select-apply-proposal-template">
            <SelectValue
              placeholder={
                applyMutation.isPending || applyingStandard ? 'Applying…' : 'Choose a structure…'
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={STANDARD_STRUCTURE} className="text-xs">
              Standard structure
            </SelectItem>
            {templates.map((t) => (
              <SelectItem key={t.id} value={t.id} className="text-xs">
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ConfirmDialog
          open={!!confirmAction}
          onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
          title={confirmAction?.title ?? ''}
          description={confirmAction?.description}
          confirmLabel={confirmAction?.confirmLabel ?? 'Confirm'}
          destructive={confirmAction?.destructive}
          onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
        />
      </>
    );
  }

  return (
    <>
      {/* Templates are an occasional action, not part of building a proposal,
          so they live behind one icon rather than a select plus a button
          taking a row each above the section list. */}
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button
                className="h-6 w-6 text-xs border border-border/50 text-muted-foreground rounded-md hover-elevate active-elevate-2 flex items-center justify-center flex-shrink-0"
                aria-label="Templates"
                data-testid="button-proposal-templates"
              >
                {applyMutation.isPending || saveMutation.isPending ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LayoutTemplate className="w-3 h-3" />
                )}
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">Templates</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem
            disabled={sections.length === 0}
            // Keeps the menu open: the name field renders in its place.
            onSelect={(e) => { e.preventDefault(); setShowSave(true); }}
            data-testid="button-toggle-save-proposal-template"
          >
            <Plus className="w-4 h-4 mr-2" />
            Save as template
          </DropdownMenuItem>
          {showSave && (
            <div className="flex gap-1 p-1.5 pt-1">
              <Input
                placeholder="Template name"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && templateName.trim()) saveMutation.mutate(templateName.trim());
                }}
                className="h-7 text-xs"
                autoFocus
                data-testid="input-proposal-template-name"
              />
              <Button
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={!templateName.trim() || saveMutation.isPending}
                onClick={() => saveMutation.mutate(templateName.trim())}
                data-testid="button-save-proposal-template"
              >
                {saveMutation.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
                Save
              </Button>
            </div>
          )}

          {/* Refining the wording on a live proposal and wanting it to become
              the house standard is the common case. Without this you get
              "Standard Reno", "Standard Reno v2" and "Standard Reno FINAL". */}
          <DropdownMenuItem
            disabled={sections.length === 0 || templates.length === 0}
            onSelect={(e) => { e.preventDefault(); setShowUpdate(true); }}
            data-testid="button-toggle-update-proposal-template"
          >
            <ArrowRight className="w-4 h-4 mr-2" />
            Update a template
          </DropdownMenuItem>
          {showUpdate && (
            <div className="p-1.5 pt-1">
              <Select
                value=""
                disabled={updateMutation.isPending}
                onValueChange={(id) => {
                  const tpl = templates.find((t) => t.id === id);
                  if (!tpl) return;
                  setConfirmAction({
                    title: `Replace "${tpl.name}"?`,
                    description:
                      'Its sections, wording and layout are replaced with this proposal\'s. Proposals already built from it are not affected.',
                    confirmLabel: 'Replace',
                    destructive: true,
                    run: () => updateMutation.mutate(id),
                  });
                }}
              >
                <SelectTrigger className="h-7 text-xs" data-testid="select-update-proposal-template">
                  <SelectValue placeholder={updateMutation.isPending ? 'Updating…' : 'Which template?'} />
                </SelectTrigger>
                <SelectContent>
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={t.id} className="text-xs">
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={!!confirmAction}
        onOpenChange={(o) => { if (!o) setConfirmAction(null); }}
        title={confirmAction?.title ?? ''}
        description={confirmAction?.description}
        confirmLabel={confirmAction?.confirmLabel ?? 'Confirm'}
        destructive={confirmAction?.destructive}
        onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
      />
    </>
  );
}

export function ProposalBuilder({
  source,
  proposal,
  sections,
  project,
  onSectionsReorder,
  onSectionUpdate,
  onAddSection,
  companyLogo,
  companyName,
  primaryColor,
  brandColor,
  companySecondaryColor,
  documentStyle,
  toolbarSlot,
  menuSlot,
  projects = [],
  lockProject,
  onProposalUpdate,
  companySettings,
  onEstimateRevisionPick,
}: ProposalBuilderProps) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [sidebarTab, setSidebarTab] = useState<'sections' | 'layout'>('sections');
  const [showPreview, setShowPreview] = useState(true);
  /*
   * What this document can do.
   *
   * A template is not an unsent proposal — it has no project, client or
   * estimate, so sending, revising and scheduling payments against it are not
   * features that are missing, they are features that do not apply. Hidden
   * rather than disabled: a greyed-out Send on a template invites the reader
   * to work out why, and there is no answer that helps them.
   *
   * It also gates the three queries below. `proposal.id` is truthy for a
   * template — it is the template's own id — so enabling on that alone fired
   * /api/proposals/<template-id>/milestones, which 404s, retries, and hands
   * back a new array identity each time. That restarted the PDF effect on
   * every retry, and since each run cancels the last, the preview sat on
   * "Generating PDF…" forever.
   */
  const can = source.can;

  const [isRevisionHistoryOpen, setIsRevisionHistoryOpen] = useState(false);
  const [isSendOpen, setIsSendOpen] = useState(false);
  const [isMarkSentOpen, setIsMarkSentOpen] = useState(false);
  const [isRemindersOpen, setIsRemindersOpen] = useState(false);

  // Sibling revisions for the toolbar's "Revision history" drawer.
  const revisionParentId = proposal.parentProposalId || proposal.id;
  const { data: revisionSiblings = [] } = useQuery<Proposal[]>({
    queryKey: ['/api/proposals', 'revisions', revisionParentId],
    queryFn: async () => {
      const res = await fetch(`/api/proposals?parentId=${encodeURIComponent(revisionParentId)}`);
      if (!res.ok) return [];
      const all = (await res.json()) as Proposal[];
      return all.filter((p) => p.id === revisionParentId || p.parentProposalId === revisionParentId);
    },
  });

  /* Put a change on screen at once — this page and every proposals list — then
     let the refetch confirm it. The lists' Active count is worked out from
     these rows, so it moves with the click. */
  const applyToCaches = (changes: Partial<Proposal>) => {
    queryClient.setQueryData<Proposal>(['/api/proposals', proposal.id], (old) => (old ? { ...old, ...changes } : old));
    queryClient.setQueryData<Proposal[]>(['/api/proposals'], (old) => patchProposalList(old, proposal.id, changes));
    queryClient.setQueriesData<Proposal[]>(
      { queryKey: ['/api/proposals'], predicate: (q) => typeof q.queryKey[1] === 'object' },
      (old) => patchProposalList(old, proposal.id, changes),
    );
    queryClient.invalidateQueries({ queryKey: ['/api/proposals'] });
  };

  const [decision, setDecision] = useState<ProposalDecision | null>(null);
  const decisionMutation = useMutation({
    mutationFn: async ({ kind, details }: { kind: ProposalDecision; details: DecisionDetails }): Promise<Proposal> => {
      if (kind === 'accepted') {
        const res = (await apiRequest(`/api/proposals/${proposal.id}/accept`, 'POST', {
          signedByName: details.signedByName,
          signedByEmail: details.signedByEmail,
        })) as { proposal: Proposal };
        return res.proposal;
      }
      return (await apiRequest(`/api/proposals/${proposal.id}/reject`, 'POST', {
        rejectionReason: details.rejectionReason || undefined,
        signedByName: client?.name || undefined,
      })) as Proposal;
    },
    onSuccess: (updated, { kind }) => {
      applyToCaches(updated);
      setDecision(null);
      toast({ title: kind === 'accepted' ? 'Marked as accepted' : 'Marked as declined' });
    },
    onError: (e: unknown) => {
      toast({ title: 'Could not record it', description: e instanceof Error ? e.message : 'Try again in a moment.', variant: 'destructive' });
    },
  });

  const [confirming, setConfirming] = useState<'archive' | 'delete' | null>(null);
  const archiveMutation = useMutation({
    mutationFn: async (isArchived: boolean): Promise<Proposal> =>
      (await apiRequest(`/api/proposals/${proposal.id}`, 'PATCH', { isArchived })) as Proposal,
    onSuccess: (updated) => {
      applyToCaches(updated);
      toast({
        title: updated.isArchived ? 'Proposal archived' : 'Proposal restored',
        description: updated.isArchived ? 'It is under Archived in the proposals list.' : undefined,
      });
    },
    onError: (e: unknown) => {
      toast({ title: 'Could not update it', description: e instanceof Error ? e.message : 'Try again in a moment.', variant: 'destructive' });
    },
  });
  const deleteMutation = useMutation({
    mutationFn: async () => apiRequest(`/api/proposals/${proposal.id}`, 'DELETE'),
    onSuccess: () => {
      const gone = new Set([proposal.id, ...revisionSiblings.map((p) => p.id)]);
      setLocation(lockProject && proposal.projectId ? `/projects/${proposal.projectId}/proposals` : '/proposals');
      queryClient.setQueryData<Proposal[]>(['/api/proposals'], (old) => old?.filter((p) => !gone.has(p.id)));
      queryClient.invalidateQueries({ queryKey: ['/api/proposals'], predicate: (q) => !gone.has(String(q.queryKey[1])) });
      toast({ title: 'Proposal deleted' });
    },
    onError: (e: unknown) => {
      toast({ title: 'Could not delete it', description: e instanceof Error ? e.message : 'Try again in a moment.', variant: 'destructive' });
    },
  });

  const readyMutation = useMutation({
    // The document is stored with the lock, so Ready opens on a file instead of
    // rebuilding one every visit.
    mutationFn: async (): Promise<Proposal> => {
      const pdfBase64 = await blobToBase64(await getPdf());
      return (await apiRequest(`/api/proposals/${proposal.id}/ready`, 'POST', { pdfBase64 })) as Proposal;
    },
    onSuccess: (locked) => {
      applyToCaches(locked);
      toast({ title: 'Locked and ready to send', description: 'The PDF is saved as it stands. Unlock it if you need to change anything.' });
    },
    onError: (e: unknown) => {
      toast({ title: 'Could not lock it', description: e instanceof Error ? e.message : 'Try again in a moment.', variant: 'destructive' });
    },
  });

  const unlockMutation = useMutation({
    mutationFn: async (): Promise<Proposal> =>
      (await apiRequest(`/api/proposals/${proposal.id}/unlock`, 'POST', {})) as Proposal,
    onSuccess: (draft) => {
      applyToCaches(draft);
      toast({ title: 'Unlocked', description: 'Back to draft — you can edit it again.' });
    },
    onError: (e: unknown) => {
      toast({ title: 'Error', description: e instanceof Error ? e.message : 'Could not unlock it', variant: 'destructive' });
    },
  });

  const newRevisionMutation = useMutation({
    mutationFn: async (): Promise<Proposal> => {
      const newProposal = await apiRequest(`/api/proposals/${proposal.id}/new-revision`, 'POST', {});
      return newProposal as Proposal;
    },
    onSuccess: (newProposal) => {
      queryClient.invalidateQueries({ queryKey: ['/api/proposals'] });
      toast({ title: 'Revision created', description: `v${newProposal.version} is ready to edit.` });
      if (newProposal?.id) {
        const path = newProposal.projectId
          ? `/projects/${newProposal.projectId}/proposals/${newProposal.id}`
          : `/proposals/${newProposal.id}`;
        setLocation(path);
      }
    },
    onError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : 'Could not create revision';
      toast({ title: 'Error', description: msg, variant: 'destructive' });
    },
  });

  const handleCopyShareLink = () => {
    if (!proposal.shareToken) {
      toast({ title: 'No share link', description: 'This revision does not have a client share token yet.', variant: 'destructive' });
      return;
    }
    const url = `${window.location.origin}/portal/proposal/${proposal.id}?token=${encodeURIComponent(proposal.shareToken)}`;
    navigator.clipboard.writeText(url).then(
      () => toast({ title: 'Share link copied', description: 'Send this link to your client.' }),
      () => toast({ title: 'Copy failed', variant: 'destructive' as const }),
    );
  };

  const orderedRevisions = [...revisionSiblings].sort((a, b) => (a.version || 1) - (b.version || 1));
  const isSuperseded = proposal.status === 'superseded';
  const isArchived = proposal.isArchived === true;
  const isSentToClient = ['sent', 'viewed', 'accepted', 'rejected', 'expired'].includes(proposal.status ?? '');
  // Archived counts as locked: it is filed away, and Restore is the way back.
  const isLocked = !isProposalEditable(proposal.status) || isArchived;
  // Which buttons this state gets — one table for the header and the menu.
  const actions = proposalActions(proposal);

  /*
   * A locked proposal whose PDF was stored — at Send, or at Lock for a Ready
   * one — shows THAT file, streamed from storage in a second or two, rather
   * than rebuilding a lookalike in the browser for 10 to 50. Everything that
   * only feeds a build is switched off with it: the full estimate alone is
   * hundreds of KB. Proposals stored without a PDF still build.
   */
  const frozenPdfUrl = source.kind === 'proposal' ? frozenPdfHref(proposal) : null;
  const buildsPdf = !frozenPdfUrl;

  // Fetch payment milestones for PDF rendering
  const { data: milestones = NO_MILESTONES, isFetched: milestonesFetched } = useQuery<ProposalPaymentMilestone[]>({
    queryKey: ['/api/proposals', proposal.id, 'milestones'],
    enabled: can.milestones && !!proposal.id && buildsPdf,
  });

  // Fetch the project's client contact so cover-page placeholders + PDF can
  // auto-fill the client name when the user leaves it blank.
  const { data: client, isFetched: clientFetched } = useQuery<Contact>({
    queryKey: ['/api/contacts', project?.clientId],
    enabled: !!project?.clientId,
  });

  // Fetch latest accepted/rejected acceptance for embedding signature into PDF
  const { data: latestAcceptance = null, isFetched: acceptanceFetched } = useQuery<ProposalAcceptance | null>({
    queryKey: ['/api/proposals', proposal.id, 'latest-acceptance'],
    enabled: can.send && !!proposal.id && buildsPdf,
  });

  // Fetch proposal line items so the AllowancesSection can render real
  // section-linked items rather than a stale legacy content blob.
  const { data: proposalItems = NO_PROPOSAL_ITEMS, isFetched: itemsFetched } = useQuery<ProposalItem[]>({
    queryKey: ['/api/proposals', proposal.id, 'items'],
    enabled: can.linkEstimate && !!proposal.id && buildsPdf,
  });

  // Fetch company settings for the {{builder.phone}} placeholder context.
  const { data: companySettingsForPdf } = useQuery<{
    phone?: string;
    companyPhone?: string;
  } | null>({
    queryKey: ['/api/company-settings'],
  });
  const companyPhone = companySettingsForPdf?.phone || companySettingsForPdf?.companyPhone || '';

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Every estimate the document prints: a section's own pick, else the
  // proposal-level link. One shared cache — see useProposalEstimates.
  const sectionEstimateIds = useMemo(
    () =>
      (buildsPdf ? sections : [])
        .filter((s) => s.sectionType === 'estimate')
        .map((s) => {
          const c = (s.content as Record<string, unknown> | null) ?? {};
          return typeof c.estimateId === 'string' && c.estimateId
            ? (c.estimateId as string)
            : (proposal.estimateId || '');
        })
        .filter(Boolean),
    [sections, proposal.estimateId, buildsPdf],
  );
  const { data: estimatesDataMap, settled: estimatesSettled } = useProposalEstimates(sectionEstimateIds);

  // Build only once everything the document reads has arrived — otherwise the
  // first build prints blanks and the next input to land throws it away.
  const inputsReady =
    estimatesSettled &&
    (!can.milestones || milestonesFetched) &&
    (!project?.clientId || clientFetched) &&
    (!can.send || acceptanceFetched) &&
    (!can.linkEstimate || itemsFetched);

  const buildPdf = async (over: { expiryDate?: Date } = {}): Promise<Blob> => {
    // A date chosen in the Send dialog is not on the proposal yet.
    const doc = over.expiryDate ? { ...proposal, expiryDate: over.expiryDate } : proposal;
    const blob = await pdf(
      <ProposalDocument
        proposal={doc}
        sections={sections}
        project={project}
        client={client}
        companyLogo={companyLogo}
        companyName={companyName}
        companyPhone={companyPhone}
        primaryColor={primaryColor}
        brandColor={brandColor}
        companySecondaryColor={companySecondaryColor}
        /* A template has no estimate, so its money sections would all be
           blank — the sections a builder most needs to see while laying one
           out. Stand-ins only here; see ProposalDocument's sampleData. */
        sampleData={!source.can.linkEstimate}
        documentStyle={documentStyle}
        estimatesData={estimatesDataMap as never}
        milestones={milestones}
        acceptance={latestAcceptance}
        proposalItems={proposalItems}
      />
    ).toBlob();

    /* Imported pages are spliced in here, at the single point the proposal
       PDF comes into existence — the preview, the download and the copy
       that is emailed to the client all read this same blob, so none of
       them can end up with a different document. */
    const imports = importedSectionsInOrder(sections);
    if (imports.length === 0) return blob;
    try {
      /* The text boxes a builder drags onto an imported cover resolve
         here, against the same context the document itself used — so a
         stamped price and the summary two pages later are the same
         number by construction, not by coincidence. */
      const stampCtx = buildProposalPlaceholderContext({
        proposal: doc,
        sections,
        project,
        client,
        companyName,
        companyPhone,
        estimatesData: estimatesDataMap as never,
      });
      const { bytes, failures } = await mergeImportedPages(
        await blob.arrayBuffer(),
        imports,
        { substitute: (text) => substitutePlaceholders(text, stampCtx) },
      );
      if (failures.length > 0) {
        toast({
          variant: 'destructive',
          title: 'Some imported pages could not be loaded',
          description: `${failures.join(', ')} — the rest of the proposal is unaffected.`,
        });
      }
      return new Blob([bytes], { type: 'application/pdf' });
    } catch (err) {
      // A merge failure must not cost the builder their preview.
      console.error('Failed to merge imported PDF pages:', err);
      toast({
        variant: 'destructive',
        title: 'Imported pages were left out',
        description: 'The proposal rendered without them.',
      });
      return blob;
    }
  };

  const { blob: pdfBlob, url: pdfUrl, isGenerating } = useProposalPdf({
    enabled: showPreview && buildsPdf,
    ready: inputsReady,
    build: () => buildPdf(),
    deps: [proposal, sections, project, client, companyLogo, companyName, companyPhone, primaryColor, brandColor, companySecondaryColor, can.linkEstimate, documentStyle, milestones, latestAcceptance, proposalItems, estimatesDataMap],
  });
  const downloadUrl = frozenPdfUrl ?? pdfUrl;

  /** A document exists, or can be had on request (frozen file, hidden preview). */
  const pdfReady = !!frozenPdfUrl || (showPreview ? !!pdfBlob && !isGenerating : inputsReady);
  /**
   * The document for Send, Mark as sent and Lock: the stored file when the
   * proposal is frozen, else the preview on screen, else one built now.
   */
  const getPdf = async (expiryDate?: Date): Promise<Blob> => {
    if (frozenPdfUrl) {
      const res = await fetch(frozenPdfUrl, { credentials: 'include' });
      if (!res.ok) throw new Error('Could not load the saved PDF. Unlock the proposal and lock it again.');
      return new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
    }
    if (!inputsReady) throw new Error('The proposal is still loading. Try again in a moment.');
    if (expiryDate) return buildPdf({ expiryDate });
    if (showPreview && isGenerating) throw new Error('The PDF is still being updated. Try again in a moment.');
    return pdfBlob && showPreview ? pdfBlob : buildPdf();
  };

  // Arrived from the estimate's "Send to client" (?send=1): open the send
  // dialog once the PDF exists. It only OPENS the dialog — the email still
  // goes out only when someone presses Send in it. The flag is dropped from
  // the URL so a reload doesn't reopen it.
  const sendRequested = useRef(
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('send') === '1',
  );
  useEffect(() => {
    if (!sendRequested.current || !pdfReady) return;
    sendRequested.current = false;
    const url = new URL(window.location.href);
    url.searchParams.delete('send');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (can.send && actions.send) setIsSendOpen(true);
  }, [pdfReady, can.send, actions.send]);

  /*
   * Read-only view: anything that is no longer a draft — Ready, Sent, Viewed,
   * Accepted, Declined, Expired, Superseded. The document opens full-width with
   * no builder panel; Ready's Unlock puts it back into the editable builder.
   */
  const readOnlyView = source.kind === 'proposal' && isLocked;
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const linkedEstimate = useLinkedEstimate(source.kind === 'proposal' ? proposal.estimateId : null, { frozen: !!frozenPdfUrl });
  const shownStatus = isArchived ? 'archived' : displayStatus(proposal);

  // ---- side panel state --------------------------------------------------
  const [panelTab, setPanelTab] = useState<SidePanelTab>(() =>
    can.details && onProposalUpdate && !proposal.estimateId ? 'details' : 'sections',
  );
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [sectionPages, setSectionPages] = useState<Record<string, number>>({});
  const [scrollRequest, setScrollRequest] = useState<{ page: number; nonce: number } | null>(null);

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = sections.findIndex((s) => s.id === active.id);
    const newIndex = sections.findIndex((s) => s.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const reorderedSections = arrayMove(sections, oldIndex, newIndex).map((s, idx) => ({
      ...s,
      order: idx,
    }));
    onSectionsReorder(reorderedSections);
  }


  /**
   * Rebuilds the standard structure on a document that has no sections.
   *
   * Goes through the source: this is the primary way anyone starts a
   * document, so it has to work on a template as well as a proposal, and the
   * two write it differently — see addSections in proposalDocumentSource.
   */
  const addStandardSections = useMutation({
    mutationFn: async () => {
      const specs = buildDefaultSections(companySettings);
      await source.addSections(specs.map((spec) => ({ ...spec, description: '' })));
    },
    onError: () => {
      toast({ title: 'Could not add the standard sections', variant: 'destructive' });
    },
  });

  // Picking the estimate revision is a proposal-level setting, so it renders
  // inside the Details card rather than as a stray select in the header.
  const estimateSelector = can.linkEstimate && project?.id ? (
    <EstimateRevisionSelector
      projectId={project.id}
      currentEstimateId={proposal.estimateId || null}
      hideLabel
      triggerClassName="h-7 text-xs"
      // When no page-level cascade is wired, fall back to persisting
      // proposal.estimateId from inside the selector itself.
      persistOnProposalId={onEstimateRevisionPick ? undefined : proposal.id}
      onPick={(newEstimateId) => {
        if (onEstimateRevisionPick) {
          return onEstimateRevisionPick(newEstimateId);
        }
        // Fallback cascade: update each estimate section so the live preview
        // stays in sync. Proposal-level persist is handled by
        // `persistOnProposalId` above.
        for (const s of sections) {
          if (s.sectionType !== 'estimate') continue;
          const c = (s.content as Record<string, unknown> | null) ?? {};
          if (c.estimateId === newEstimateId) continue;
          onSectionUpdate(s.id, { content: { ...c, estimateId: newEstimateId } });
        }
      }}
    />
  ) : null;

  /**
   * The overflow menu is portalled separately from the rest of the toolbar so
   * the page can place it last in the header row.
   *
   * This used to be wrapped in <PDFDownloadLink> purely to obtain a download
   * href — a second, live copy of the whole document, re-rendered on every
   * keystroke, when the effect above has already produced the blob and an
   * object URL for it. It also crashed: @react-pdf/renderer 4.3.1 ships a
   * react-reconciler whose host config has no detachDeletedInstance, and
   * React's detachFiber calls it for every host node a commit removes. So any
   * edit that DELETED a node from the document — toggling a section off,
   * removing a block of text — threw "<minified> is not a function" out of the
   * live container. Rendering once, imperatively, never diffs a deletion.
   */
  const menuContent = (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className={
              toolbarSlot
                ? 'h-6 w-6 rounded-md border border-border/50 text-muted-foreground'
                : undefined
            }
            data-testid="button-proposal-toolbar-menu"
            aria-label="Proposal actions"
          >
            <MoreHorizontal className={toolbarSlot ? 'w-3 h-3' : 'w-4 h-4'} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {/* Revisions, the share link and follow-ups are all things you do to
              a document that has been, or is about to be, sent to somebody.
              A template has no client, so the whole group is dropped rather
              than shown greyed out. */}
          {can.revisions && (
          <>
          <DropdownMenuLabel>Proposal</DropdownMenuLabel>
          {actions.lock && (
            <DropdownMenuItem
              onSelect={() => readyMutation.mutate()}
              disabled={readyMutation.isPending || !pdfReady}
              data-testid="menu-mark-ready"
            >
              {readyMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Lock className="w-4 h-4 mr-2" />}
              Lock (Ready to send)
            </DropdownMenuItem>
          )}
          {actions.markSent && (
            <DropdownMenuItem onSelect={() => setIsMarkSentOpen(true)} data-testid="menu-mark-sent">
              <CheckCircle2 className="w-4 h-4 mr-2" />
              Mark as sent (outside Morada)…
            </DropdownMenuItem>
          )}
          {actions.markAccepted && (
            <DropdownMenuItem onSelect={() => setDecision('accepted')} data-testid="menu-mark-accepted">
              <CheckCircle className="w-4 h-4 mr-2" />
              Mark as accepted…
            </DropdownMenuItem>
          )}
          {actions.markDeclined && (
            <DropdownMenuItem onSelect={() => setDecision('declined')} data-testid="menu-mark-declined">
              <XCircle className="w-4 h-4 mr-2" />
              Mark as declined…
            </DropdownMenuItem>
          )}
          {isSentToClient && !isArchived && (
            <>
              <DropdownMenuItem
                onSelect={handleCopyShareLink}
                disabled={!proposal.shareToken}
                data-testid="menu-copy-share-link"
              >
                <Link2 className="w-4 h-4 mr-2" />
                Copy client share link
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setIsRemindersOpen(true)} data-testid="menu-proposal-reminders">
                <BellRing className="w-4 h-4 mr-2" />
                Follow-ups
                {proposal.remindersEnabled ? (
                  <Badge variant="secondary" className="ml-auto text-[10px]">On</Badge>
                ) : null}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem
            onSelect={() => setIsRevisionHistoryOpen(true)}
            data-testid="menu-revision-history"
          >
            <History className="w-4 h-4 mr-2" />
            Revision history
          </DropdownMenuItem>
          {(actions.archive || actions.restore || actions.remove) && <DropdownMenuSeparator />}
          {actions.archive && (
            <DropdownMenuItem onSelect={() => setConfirming('archive')} data-testid="menu-archive">
              <Archive className="w-4 h-4 mr-2" />
              Archive
            </DropdownMenuItem>
          )}
          {actions.restore && (
            <DropdownMenuItem onSelect={() => archiveMutation.mutate(false)} disabled={archiveMutation.isPending} data-testid="menu-restore">
              <ArchiveRestore className="w-4 h-4 mr-2" />
              Restore
            </DropdownMenuItem>
          )}
          {actions.remove && (
            <DropdownMenuItem
              onSelect={() => setConfirming('delete')}
              className="text-destructive focus:text-destructive"
              data-testid="menu-delete"
            >
              <Trash2 className="w-4 h-4 mr-2" />
              Delete
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          </>
          )}
          <DropdownMenuLabel>Preview</DropdownMenuLabel>
          {/* A locked proposal IS its preview; there is no builder to make room for. */}
          {!isLocked && <DropdownMenuItem
            onSelect={() => setShowPreview((v) => !v)}
            data-testid="menu-toggle-preview"
          >
            {showPreview ? (
              <EyeOff className="w-4 h-4 mr-2" />
            ) : (
              <Eye className="w-4 h-4 mr-2" />
            )}
            {showPreview ? 'Hide preview' : 'Show preview'}
          </DropdownMenuItem>}
          <DropdownMenuItem
            asChild
            disabled={!downloadUrl}
            data-testid="menu-download-pdf"
          >
            <a
              href={downloadUrl || '#'}
              download={proposalFileName({
                projectName: project?.name,
                proposalName: proposal.name,
                version: proposal.version,
                proposalNumber: proposal.proposalNumber,
              })}
              onClick={(e) => {
                if (!downloadUrl) e.preventDefault();
              }}
            >
              {downloadUrl ? (
                <Download className="w-4 h-4 mr-2" />
              ) : (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              )}
              {downloadUrl ? 'Download PDF' : 'Generating PDF…'}
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
  );

  // ---- section ↔ page sync ---------------------------------------------
  const enabledSectionIds = useMemo(
    () => sections.filter((s) => s.isEnabled !== false).map((s) => s.id),
    [sections],
  );
  /** The page a section starts on; sections without a marker (the cover, an
      imported design) borrow the nearest one before them, else page one. */
  const pageForSection = (id: string): number => {
    if (sectionPages[id] !== undefined) return sectionPages[id];
    const at = enabledSectionIds.indexOf(id);
    for (let i = at - 1; i >= 0; i--) {
      const p = sectionPages[enabledSectionIds[i]];
      if (p !== undefined) return p;
    }
    return 0;
  };
  const sectionForPage = (page: number): string | null => {
    let found: string | null = null;
    let best = -1;
    for (const id of enabledSectionIds) {
      const p = sectionPages[id];
      if (p !== undefined && p <= page && p >= best) {
        best = p;
        found = id;
      }
    }
    return found ?? enabledSectionIds[0] ?? null;
  };
  const selectSection = (id: string, opts: { scroll?: boolean } = {}) => {
    setSelectedSectionId(id);
    setEditorOpen(true);
    setPanelTab('sections');
    if (opts.scroll !== false) setScrollRequest((r) => ({ page: pageForSection(id), nonce: (r?.nonce ?? 0) + 1 }));
  };
  const selectedSection = sections.find((s) => s.id === selectedSectionId) ?? null;
  const highlightPage = !readOnlyView && selectedSection && selectedSection.isEnabled !== false
    ? pageForSection(selectedSection.id)
    : null;
  const highlightLabel = selectedSection
    ? `${selectedSection.name} · ${editorOpen ? 'Editing' : 'Selected in panel'}`
    : null;

  const sectionsPrintingNothing = useMemo(() => {
    const noSchedule = !sections.some((s) => s.sectionType === 'payment_schedule' && s.isEnabled !== false);
    return new Set(
      sections
        .filter((s) => s.isEnabled !== false && s.sectionType === 'summary' && !summaryHasContent(s, noSchedule))
        .map((s) => s.id),
    );
  }, [sections]);

  const openPreviewAsClient = () => {
    if (!pdfUrl) return;
    window.open(pdfUrl, '_blank', 'noopener');
  };

  // Toolbar JSX — portalled into the page header row when a toolbarSlot is
  // provided, otherwise rendered inline at the top of the builder.
  const btnSecondary =
    'h-8 gap-1.5 px-3 text-[13px] font-normal border-[#E5E2DC] bg-card text-foreground hover:bg-muted dark:border-[#36332F]';
  const toolbarContent = (
    <div
      className={toolbarSlot ? 'flex w-full items-center gap-2 md:w-auto' : 'rounded-md border p-2 flex items-center gap-2'}
      data-testid="proposal-toolbar"
    >
      {!toolbarSlot && menuContent}

      {isSuperseded && (
        <Badge variant="outline" className="text-xs" data-testid="badge-superseded">
          Superseded
        </Badge>
      )}

      {readOnlyView ? (
        <>
          <Button
            variant="outline"
            size="sm"
            className={cn(btnSecondary, 'hidden md:inline-flex')}
            onClick={() => setIsInfoOpen(true)}
            data-testid="button-proposal-details"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Details
          </Button>
          {isSentToClient && !isArchived && proposal.shareToken && (
            <Button
              variant="outline"
              size="sm"
              className={cn(btnSecondary, 'hidden md:inline-flex')}
              onClick={handleCopyShareLink}
              data-testid="button-copy-link"
            >
              <Link2 className="h-3.5 w-3.5" />
              Copy link
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            asChild
            className={cn(btnSecondary, 'hidden md:inline-flex', !downloadUrl && 'pointer-events-none opacity-60')}
            data-testid="button-download-pdf"
          >
            <a
              href={downloadUrl || '#'}
              download={proposalFileName({
                projectName: project?.name,
                proposalName: proposal.name,
                version: proposal.version,
                proposalNumber: proposal.proposalNumber,
              })}
            >
              {downloadUrl ? <Download className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Download PDF
            </a>
          </Button>
          {actions.restore && (
            <Button
              size="sm"
              onClick={() => archiveMutation.mutate(false)}
              disabled={archiveMutation.isPending}
              className="h-8 flex-1 gap-1.5 px-3 text-[13px] md:flex-none"
              data-testid="button-restore"
            >
              {archiveMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArchiveRestore className="h-3.5 w-3.5" />}
              Restore
            </Button>
          )}
          {actions.unlock ? (
            <>
              <Button
                variant="outline"
                size="sm"
                className={btnSecondary}
                onClick={() => unlockMutation.mutate()}
                disabled={unlockMutation.isPending}
                data-testid="button-unlock"
              >
                {unlockMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LockOpen className="h-3.5 w-3.5" />}
                Unlock
              </Button>
              {can.send && (
                <Button
                  size="sm"
                  onClick={() => setIsSendOpen(true)}
                  disabled={!pdfReady}
                  className="h-8 gap-1.5 px-3 text-[13px] bg-[#3B8160] text-white hover:bg-[#3B8160]/90"
                  data-testid="button-send-proposal"
                >
                  {pdfReady ? <Send className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Send
                </Button>
              )}
            </>
          ) : (
            can.revisions && actions.createRevision && (
              <Button
                size="sm"
                onClick={() => newRevisionMutation.mutate()}
                disabled={newRevisionMutation.isPending}
                className="h-8 flex-1 gap-1.5 px-3 text-[13px] md:flex-none"
                data-testid="button-create-revision"
              >
                {newRevisionMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Create revision
              </Button>
            )
          )}
        </>
      ) : (
        <>
          {can.send && (
            <Button
              variant="outline"
              size="sm"
              className={cn(btnSecondary, 'hidden md:inline-flex')}
              onClick={openPreviewAsClient}
              disabled={!pdfUrl}
              data-testid="button-preview-as-client"
            >
              <Eye className="h-3.5 w-3.5" />
              Preview as client
            </Button>
          )}
          {/* Sending is the primary action on a draft, so it gets a real button
              rather than a menu item. Once sent, the revision flow takes over —
              re-sending the same proposal number would leave the client
              holding two different documents with one identity. */}
          {can.send && actions.send && (
            <Button
              size="sm"
              onClick={() => setIsSendOpen(true)}
              disabled={!pdfReady}
              className="h-8 gap-1.5 px-3 text-[13px] bg-[#3B8160] text-white hover:bg-[#3B8160]/90"
              data-testid="button-send-proposal"
            >
              {pdfReady ? <Send className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Send
            </Button>
          )}
        </>
      )}
    </div>
  );

  const generatingIndicator = (
    <div className="flex h-full items-center justify-center gap-2 text-muted-foreground" data-testid="indicator-pdf-generating">
      <Loader2 className="h-5 w-5 animate-spin" />
      <span className="text-sm">Generating preview…</span>
    </div>
  );

  const readOnlyFile = frozenPdfUrl ?? pdfBlob;
  const preview = readOnlyView ? (
    readOnlyFile ? (
      <PDFPreview
        pdfBlob={readOnlyFile}
        busy={!frozenPdfUrl && isGenerating}
        showToolbar
        toolbarNote={
          frozenPdfUrl ? (
            <span className="hidden items-center gap-1.5 text-[#3B8160] sm:inline-flex" data-testid="text-frozen-pdf">
              <span className="h-1.5 w-1.5 rounded-full bg-[#3B8160]" />
              {isSentToClient || isSuperseded ? 'Served from frozen PDF' : 'Saved PDF, ready to send'}
            </span>
          ) : null
        }
      />
    ) : (
      generatingIndicator
    )
  ) : showPreview ? (
    pdfBlob ? (
      <PDFPreview
        pdfBlob={pdfBlob}
        busy={isGenerating}
        showToolbar
        highlightPage={highlightPage}
        highlightLabel={highlightLabel}
        scrollRequest={scrollRequest}
        onSectionPages={setSectionPages}
        onPageClick={(page) => {
          const id = sectionForPage(page);
          if (!id) return;
          selectSection(id, { scroll: false });
          setMobilePanelOpen(true);
        }}
      />
    ) : (
      generatingIndicator
    )
  ) : (
    <Card className="m-4 flex flex-1 items-center justify-center text-muted-foreground">
      Preview hidden — choose "Show preview" in the ⋯ menu
    </Card>
  );

  const showDetailsTab = can.details && !!onProposalUpdate;
  const panelTabs = [
    ...(showDetailsTab ? [{ key: 'details' as const, label: 'Details' }] : []),
    { key: 'sections' as const, label: 'Sections' },
    { key: 'layout' as const, label: 'Layout' },
  ];

  const sectionsTab =
    editorOpen && selectedSection ? (
      (() => {
        const idx = sections.findIndex((s) => s.id === selectedSection.id);
        const prev = idx > 0 ? sections[idx - 1] : undefined;
        return (
          <SectionEditor
            key={selectedSection.id}
            section={selectedSection}
            onSectionUpdate={onSectionUpdate}
            onBack={() => setEditorOpen(false)}
            projectId={proposal.projectId}
            project={project}
            client={client}
            documentStyle={documentStyle}
            canMilestones={can.milestones}
            hasPaymentSchedule={sections.some(
              (s) => s.sectionType === 'payment_schedule' && s.isEnabled !== false,
            )}
            canJoinPrevious={
              idx > 0 && selectedSection.sectionType !== 'cover_page' && prev?.sectionType !== 'cover_page'
            }
            previousSectionName={prev?.name}
            printsNothing={sectionsPrintingNothing.has(selectedSection.id)}
            joinsPrevious={
              idx > 0 &&
              selectedSection.sectionType !== 'cover_page' &&
              prev?.sectionType !== 'cover_page' &&
              (selectedSection.content as Record<string, unknown> | null)?.startOnNewPage === false
            }
          />
        );
      })()
    ) : sections.length === 0 ? (
      <Card className="mt-3 p-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <div className="rounded-full bg-muted p-3">
            <FileText className="h-6 w-6 text-muted-foreground" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">No sections yet</p>
            <p className="text-sm text-muted-foreground">
              Start from the standard structure — cover page through to signature — and change what you don't need.
            </p>
          </div>
          {/* The standard set used to exist only at the moment a proposal was
              created, so a proposal that arrived without it could only be
              rebuilt ten sections at a time. */}
          <Button
            size="sm"
            onClick={() => addStandardSections.mutate()}
            disabled={addStandardSections.isPending}
            data-testid="button-add-standard-sections"
          >
            {addStandardSections.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
            Add standard sections
          </Button>
          <button
            onClick={onAddSection}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
            data-testid="button-add-first-section"
          >
            Or add a single section
          </button>
        </div>
      </Card>
    ) : (
      <ProposalSectionList
        sections={sections}
        selectedId={selectedSectionId}
        onSelect={(id) => selectSection(id)}
        onToggle={(id, enabled) => onSectionUpdate(id, { isEnabled: enabled })}
        onReorder={onSectionsReorder}
        onAdd={onAddSection}
        printsNothing={sectionsPrintingNothing}
        headerExtra={can.send ? <ProposalTemplateBar proposal={proposal} sections={sections} /> : null}
      />
    );

  const panelBody =
    panelTab === 'details' && showDetailsTab ? (
      <ProposalDetailsCard
        proposal={proposal}
        projects={projects}
        lockProject={lockProject}
        onProposalUpdate={onProposalUpdate!}
        estimateSelector={estimateSelector}
        hasEstimate={!!proposal.estimateId}
        client={client}
        templateSelector={
          <ProposalTemplateBar
            proposal={proposal}
            sections={sections}
            mode="picker"
            onApplyStandard={() => addStandardSections.mutate()}
            applyingStandard={addStandardSections.isPending}
          />
        }
      />
    ) : panelTab === 'layout' ? (
      <div className="pt-3">
        <LayoutPanel
          proposal={proposal}
          sections={sections}
          onSectionUpdate={onSectionUpdate}
          onSaveLayout={(layoutSettings) => source.updateProposal({ layoutSettings } as never)}
        />
      </div>
    ) : (
      sectionsTab
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* When a toolbarSlot is provided (the page header), portal the toolbar
          there. Otherwise render it inline above the preview. */}
      {toolbarSlot ? createPortal(toolbarContent, toolbarSlot) : toolbarContent}
      {toolbarSlot ? createPortal(menuContent, menuSlot ?? toolbarSlot) : null}

      <ProposalRemindersDialog open={isRemindersOpen} onOpenChange={setIsRemindersOpen} proposal={proposal} />

      <SendProposalDialog
        open={isSendOpen}
        onOpenChange={setIsSendOpen}
        proposal={proposal}
        client={client}
        companyName={companyName}
        projectName={project?.name}
        pdfReady={pdfReady}
        getPdf={getPdf}
        locked={!!frozenPdfUrl}
      />

      <MarkProposalSentDialog
        open={isMarkSentOpen}
        onOpenChange={setIsMarkSentOpen}
        proposal={proposal}
        pdfReady={pdfReady}
        getPdf={getPdf}
        locked={!!frozenPdfUrl}
      />

      <ProposalDecisionDialog
        decision={decision}
        onClose={() => setDecision(null)}
        proposal={proposal}
        client={client}
        isPending={decisionMutation.isPending}
        onConfirm={(kind, details) => decisionMutation.mutate({ kind, details })}
      />

      <ConfirmDialog
        open={confirming === 'archive'}
        onOpenChange={(open) => { if (!open) setConfirming(null); }}
        title={`Archive "${proposal.name}"?`}
        description={
          isSentToClient
            ? "It moves to Archived and the client's link stops working until you restore it."
            : 'It moves to Archived, where you can restore it at any time.'
        }
        confirmLabel="Archive"
        onConfirm={() => { archiveMutation.mutate(true); setConfirming(null); }}
      />

      <ConfirmDialog
        open={confirming === 'delete'}
        onOpenChange={(open) => { if (!open) setConfirming(null); }}
        title={`Delete "${proposal.name}"?`}
        destructive
        confirmLabel="Delete"
        description={
          (revisionSiblings.length > 1
            ? `All ${revisionSiblings.length} revisions go, with their sections, allowances, payment milestones and any record of the client viewing or signing them.`
            : 'Its sections, allowances and payment milestones go with it.') + ' This cannot be undone.'
        }
        onConfirm={() => { deleteMutation.mutate(); setConfirming(null); }}
      />

      {readOnlyView && (
        <ProposalInfoSheet
          open={isInfoOpen}
          onOpenChange={setIsInfoOpen}
          proposal={proposal}
          displayStatus={shownStatus}
          project={project}
          client={client}
          linked={linkedEstimate}
          totalCents={proposalDisplayTotalCents(proposal, linkedEstimate)}
          onUpdate={onProposalUpdate}
        />
      )}

      {/* An expired quote is the one locked state with a fix that is not a
          revision: a later "valid until" puts it back in front of the client. */}
      {readOnlyView && !isArchived && proposal.status === 'expired' && (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#E9E9E7] bg-amber-light px-4 py-2 text-xs text-[#8A5A12] dark:border-[#36332F]"
          data-testid="banner-sent-lock"
        >
          <span>The pricing on this proposal has lapsed, so the client can no longer accept it.</span>
          <button
            type="button"
            onClick={() => setIsInfoOpen(true)}
            className="font-medium underline-offset-2 hover:underline"
            data-testid="button-banner-extend-validity"
          >
            Give it a new valid-until date
          </button>
        </div>
      )}

      {/* Revision history side drawer (opened from the ⋯ menu). */}
      <Sheet open={isRevisionHistoryOpen} onOpenChange={setIsRevisionHistoryOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto" data-testid="sheet-revision-history">
          <SheetHeader>
            <SheetTitle>Revision history</SheetTitle>
            <SheetDescription>
              All revisions of this proposal. Click a revision to open it.
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-2">
            {orderedRevisions.length === 0 ? (
              <p className="text-xs text-muted-foreground">No revisions yet.</p>
            ) : (
              orderedRevisions.map((p) => {
                const isCurrent = p.id === proposal.id;
                const status = (p.status || 'draft') as string;
                return (
                  <div
                    key={p.id}
                    className={`flex items-start gap-2 border rounded-md px-2 py-2 text-sm ${isCurrent ? 'bg-muted' : ''}`}
                    data-testid={`sheet-revision-item-${p.id}`}
                  >
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <RevisionChip label={revisionLabel(p.version)} />
                        <span className="truncate text-xs text-muted-foreground">{p.name}</span>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                        <span>#{p.proposalNumber}</span>
                        {formatProposalDate(p.sentDate) !== '—' && <span>Sent {formatProposalDate(p.sentDate)}</span>}
                      </div>
                    </div>
                    <ProposalStatusChip status={displayStatus(p)} />
                    {!isCurrent && (
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => {
                          const path = p.projectId
                            ? `/projects/${p.projectId}/proposals/${p.id}`
                            : `/proposals/${p.id}`;
                          setIsRevisionHistoryOpen(false);
                          setLocation(path);
                        }}
                        aria-label="Open revision"
                        data-testid={`sheet-button-open-revision-${p.id}`}
                      >
                        <ArrowRight className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </SheetContent>
      </Sheet>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col" data-testid="proposal-preview-pane">
          {preview}
        </div>
        {!readOnlyView && (
          <ProposalSidePanel
            tab={panelTab === 'details' && !showDetailsTab ? 'sections' : panelTab}
            onTabChange={(t) => {
              setPanelTab(t);
              if (t !== 'sections') setEditorOpen(false);
            }}
            tabs={panelTabs}
            mobileOpen={mobilePanelOpen}
            onMobileOpenChange={setMobilePanelOpen}
          >
            {panelBody}
          </ProposalSidePanel>
        )}
      </div>
    </div>
  );
}

// --- Layout Panel ---
interface LayoutPanelProps {
  proposal: Proposal;
  sections: ProposalSection[];
  onSectionUpdate: (sectionId: string, updates: Partial<ProposalSection>) => void;
  /** Persists layoutSettings wherever this document lives. */
  onSaveLayout: (layoutSettings: Record<string, unknown>) => void;
}

type PricingMode = 'lump_sum' | 'section_totals' | 'itemised';
type PresetKey = 'lump_sum_quote' | 'itemised_quote' | 'standard_residential';

type LayoutSettings = {
  primaryColor?: string;
  /** The cover's accent. Per-proposal only: there is no company default. */
  secondaryColor?: string;
  showPageNumbers?: boolean;
  showFooter?: boolean;
  pageHeader?: 'none' | 'minimal' | 'compact' | 'full';
  pageSize?: string;
  pricingMode?: PricingMode;
  showGst?: boolean;
  showLogo?: boolean;
  preset?: PresetKey;
};

// Section types that each preset should enable. Anything not listed is
// disabled when the preset is applied. Aligned with the BuildPro spec.
const PRESET_ENABLED_SECTION_TYPES: Record<PresetKey, Set<string>> = {
  lump_sum_quote: new Set([
    'cover_page', 'scope', 'estimate', 'payment_schedule', 'terms_conditions', 'signature',
  ]),
  itemised_quote: new Set([
    'cover_page', 'scope', 'estimate', 'allowances', 'inclusions_exclusions',
    'payment_schedule', 'terms_conditions', 'signature',
  ]),
  standard_residential: new Set([
    'cover_page', 'cover_letter', 'scope', 'estimate', 'summary', 'allowances',
    'inclusions_exclusions', 'payment_schedule', 'closing', 'attachments',
    'terms_conditions', 'signature',
  ]),
};

// Presets aligned to BuildPro spec: Lump Sum / Itemised / Standard Residential
const LAYOUT_PRESETS: Record<PresetKey, Partial<LayoutSettings>> = {
  lump_sum_quote: {
    pageSize: 'A4',
    showFooter: true,
    showPageNumbers: true,
    showLogo: true,
    pricingMode: 'lump_sum',
    showGst: true,
  },
  itemised_quote: {
    pageSize: 'A4',
    showFooter: true,
    showPageNumbers: true,
    showLogo: true,
    pricingMode: 'itemised',
    showGst: true,
  },
  standard_residential: {
    pageSize: 'A4',
    showFooter: true,
    showPageNumbers: true,
    showLogo: true,
    pricingMode: 'section_totals',
    showGst: true,
  },
};

const PRICING_MODE_OPTIONS: Array<{ value: PricingMode; label: string }> = [
  { value: 'lump_sum', label: 'Lump Sum' },
  { value: 'section_totals', label: 'Section Totals' },
  { value: 'itemised', label: 'Itemised' },
];

// Canonical estimate columns per BuildPro spec: Description, Quantity, Unit,
// Unit Price, Total. Keys are kept in sync with EstimateSection toggle keys
// so the bridge in pdf/sections/EstimateSection.tsx renders the right cells.
const ESTIMATE_COLUMNS: Array<{ key: string; label: string }> = [
  { key: 'description', label: 'Description' },
  { key: 'quantity', label: 'Quantity' },
  { key: 'unit', label: 'Unit' },
  { key: 'unitCostIncTax', label: 'Unit Price' },
  { key: 'amountIncTax', label: 'Total' },
];

function LayoutPanel({ proposal, sections, onSectionUpdate, onSaveLayout }: LayoutPanelProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const roleName = (user as { roleName?: string; role?: string } | null)?.roleName
    ?? (user as { role?: string } | null)?.role
    ?? '';
  const canEditCompanyDefaults = ['Admin', 'Owner', 'admin', 'owner'].includes(roleName);
  const settings = (proposal.layoutSettings as LayoutSettings) || {};

  const { data: companySettings } = useQuery<{
    brandColor?: string;
    brandSecondaryColor?: string;
    proposalShowLogo?: boolean;
    logoUrl?: string;
  } | null>({
    queryKey: ['/api/company-settings'],
  });

  /* The company colour is Settings → Brand Colour, the field a builder can
     actually find. It used to read proposal_primary_color, which is editable
     nowhere in Settings and defaulted to #3B82F6 — so this panel showed blue
     as "the company default" to companies whose brand colour was nothing of
     the sort, and the document printed blue to match. See migration 0080. */
  const companyColor = companySettings?.brandColor || PDF_COLORS.brandFallback;
  const companyAccent = companySettings?.brandSecondaryColor || '';
  const companyShowLogo = companySettings?.proposalShowLogo;
  const companyLogoUrl = companySettings?.logoUrl || '';


  const [primaryColor, setPrimaryColor] = useState<string>(settings.primaryColor || companyColor);
  const [secondaryColor, setSecondaryColor] = useState<string>(settings.secondaryColor || '');
  const [showPageNumbers, setShowPageNumbers] = useState<boolean>(settings.showPageNumbers ?? true);
  const [showFooter, setShowFooter] = useState<boolean>(settings.showFooter ?? true);
  const [pageHeader, setPageHeader] = useState<'none' | 'minimal' | 'compact' | 'full'>(settings.pageHeader ?? 'full');
  const [pageSize, setPageSize] = useState<string>(settings.pageSize || 'A4');
  const [pricingMode, setPricingMode] = useState<PricingMode>(settings.pricingMode || 'itemised');
  const [showGst, setShowGst] = useState<boolean>(settings.showGst ?? true);
  const [showLogo, setShowLogo] = useState<boolean>(
    settings.showLogo ?? (companyShowLogo ?? !!companyLogoUrl),
  );
  const [preset, setPreset] = useState<string>(settings.preset || '');

  // Re-sync when settings or company defaults arrive
  useEffect(() => {
    if (!settings.primaryColor && companyColor) setPrimaryColor(companyColor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyColor]);

  useEffect(() => {
    if (settings.showLogo !== undefined) return;
    setShowLogo(companyShowLogo ?? !!companyLogoUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyShowLogo, companyLogoUrl]);

  /**
   * Layout settings go through the document's source, not straight to
   * /api/proposals — a template stores the identical object on its own row.
   *
   * Merge, don't replace. layoutSettings is a shared jsonb bag: the milestone
   * seeder stores `milestonesSeeded` in it, so writing a fresh object here
   * cleared that flag and the payment schedule re-seeded itself the next time
   * the proposal loaded.
   */
  const saveLayoutMutation = {
    isPending: false,
    mutate: (layoutSettings: LayoutSettings) => {
      const existing = (proposal.layoutSettings as Record<string, unknown> | null) ?? {};
      onSaveLayout({ ...existing, ...layoutSettings });
    },
  };

  const saveCompanyShowLogoMutation = useMutation({
    mutationFn: async (proposalShowLogo: boolean) => {
      return await apiRequest('/api/company-settings', 'PATCH', { proposalShowLogo });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/company-settings'] });
      toast({ title: 'Company default saved' });
    },
    onError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : 'You may not have permission to edit company defaults';
      toast({ title: 'Could not save default', description: msg, variant: 'destructive' });
    },
  });

  const handleSave = () => {
    saveLayoutMutation.mutate({
      primaryColor,
      // Empty means "no accent" — stored as undefined so the document falls
      // back to the primary rather than reading a blank as a colour.
      secondaryColor: secondaryColor.trim() || undefined,
      showPageNumbers,
      showFooter,
      pageHeader,
      pageSize,
      pricingMode,
      showGst,
      showLogo,
      preset: (preset || undefined) as LayoutSettings['preset'],
    });
  };

  const applyPreset = (name: string) => {
    setPreset(name);
    const p = LAYOUT_PRESETS[name as PresetKey];
    if (!p) return;
    const nextPageSize = p.pageSize || pageSize;
    const nextShowFooter = p.showFooter !== undefined ? !!p.showFooter : showFooter;
    const nextShowPageNumbers = p.showPageNumbers !== undefined ? !!p.showPageNumbers : showPageNumbers;
    const nextShowLogo = p.showLogo !== undefined ? !!p.showLogo : showLogo;
    const nextShowGst = p.showGst !== undefined ? !!p.showGst : showGst;
    const nextPricingMode = p.pricingMode || pricingMode;
    setPageSize(nextPageSize);
    setShowFooter(nextShowFooter);
    setShowPageNumbers(nextShowPageNumbers);
    setShowLogo(nextShowLogo);
    setShowGst(nextShowGst);
    setPricingMode(nextPricingMode);

    saveLayoutMutation.mutate({
      primaryColor,
      secondaryColor: secondaryColor.trim() || undefined,
      showPageNumbers: nextShowPageNumbers,
      showFooter: nextShowFooter,
      pageSize: nextPageSize,
      pricingMode: nextPricingMode,
      showGst: nextShowGst,
      showLogo: nextShowLogo,
      preset: name as LayoutSettings['preset'],
    });

    const enabledTypes = PRESET_ENABLED_SECTION_TYPES[name as PresetKey];
    if (enabledTypes) {
      for (const s of sections) {
        const shouldEnable = enabledTypes.has(s.sectionType || 'custom');
        if ((s.isEnabled !== false) !== shouldEnable) {
          onSectionUpdate(s.id, { isEnabled: shouldEnable });
        }
      }
    }
  };

  const estimateSections = sections.filter((s) => s.sectionType === 'estimate');

  const DEFAULT_VISIBLE_COLUMN_KEYS = new Set([
    'description', 'quantity', 'unit', 'unitCostIncTax', 'amountIncTax',
  ]);

  const updateVisibleColumns = (section: ProposalSection, columnKey: string, on: boolean) => {
    const content = (section.content as Record<string, unknown> | null) ?? {};
    const visibleColumnsRaw = (content as { visibleColumns?: unknown }).visibleColumns;
    const togglesRaw = (content as { columnToggles?: unknown }).columnToggles;
    let current: string[];
    if (Array.isArray(visibleColumnsRaw)) {
      current = visibleColumnsRaw.filter((v): v is string => typeof v === 'string');
    } else if (togglesRaw && typeof togglesRaw === 'object') {
      const t = togglesRaw as Record<string, boolean>;
      current = ESTIMATE_COLUMNS.filter((c) => t[c.key] === true).map((c) => c.key);
    } else {
      current = ESTIMATE_COLUMNS.filter((c) => DEFAULT_VISIBLE_COLUMN_KEYS.has(c.key)).map((c) => c.key);
    }
    const next = on ? Array.from(new Set([...current, columnKey])) : current.filter((k) => k !== columnKey);
    onSectionUpdate(section.id, {
      content: { ...content, visibleColumns: next } as ProposalSection['content'],
    });
  };

  const isColumnVisible = (section: ProposalSection, columnKey: string): boolean => {
    const content = (section.content as Record<string, unknown> | null) ?? {};
    const visibleColumnsRaw = (content as { visibleColumns?: unknown }).visibleColumns;
    if (Array.isArray(visibleColumnsRaw)) {
      return visibleColumnsRaw.includes(columnKey);
    }
    const togglesRaw = (content as { columnToggles?: unknown }).columnToggles;
    if (togglesRaw && typeof togglesRaw === 'object') {
      return (togglesRaw as Record<string, boolean>)[columnKey] === true;
    }
    return DEFAULT_VISIBLE_COLUMN_KEYS.has(columnKey);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Quick-setup preset</Label>
        <Select value={preset} onValueChange={applyPreset}>
          <SelectTrigger data-testid="select-layout-preset">
            <SelectValue placeholder="Choose a preset" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="lump_sum_quote">Lump Sum Quote</SelectItem>
            <SelectItem value="itemised_quote">Itemised Quote</SelectItem>
            <SelectItem value="standard_residential">Standard Residential</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Separator />

      <div className="space-y-2">
        <Label htmlFor="layout-primary-color">
          Primary colour <span className="text-xs text-muted-foreground">(this proposal)</span>
        </Label>
        <p className="text-xs text-muted-foreground">
          Starts from your company Brand Colour in Settings. Changing it here affects this
          proposal only.
        </p>
        <div className="flex items-center gap-2">
          <Input
            id="layout-primary-color"
            type="color"
            value={primaryColor}
            onChange={(e) => setPrimaryColor(e.target.value)}
            data-testid="input-layout-primary-color"
            className="w-16 h-9 p-1"
          />
          <Input
            value={primaryColor}
            onChange={(e) => setPrimaryColor(e.target.value)}
            className="flex-1"
            data-testid="input-layout-primary-color-text"
          />
        </div>
        {/* "Save as company default" used to live here, writing
            proposal_primary_color — a column Settings does not expose, so the
            company colour could be set in two places that disagreed, and the
            one nobody could find won. There is one company colour now, and it
            is in Settings. */}
        {primaryColor.toLowerCase() !== companyColor.toLowerCase() && (
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">
              Overrides your company Brand Colour
            </span>
            <button
              type="button"
              className="text-primary underline-offset-2 hover:underline"
              onClick={() => setPrimaryColor(companyColor)}
              data-testid="button-reset-to-company-colour"
            >
              Reset
            </button>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="layout-secondary-color">
          Accent colour <span className="text-xs text-muted-foreground">(this proposal)</span>
        </Label>
        <p className="text-xs text-muted-foreground">
          Used on the cover — the rule under the masthead, the tint behind the client card.
          Empty uses your company Accent Colour from Settings, or the primary colour when
          that is unset too.
        </p>
        <div className="flex items-center gap-2">
          <Input
            id="layout-secondary-color"
            type="color"
            value={secondaryColor || companyAccent || primaryColor}
            onChange={(e) => setSecondaryColor(e.target.value)}
            data-testid="input-layout-secondary-color"
            className="w-16 h-9 p-1"
          />
          <Input
            value={secondaryColor}
            placeholder="None"
            onChange={(e) => setSecondaryColor(e.target.value)}
            className="flex-1"
            data-testid="input-layout-secondary-color-text"
          />
          {secondaryColor ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSecondaryColor('')}
              data-testid="button-clear-secondary-color"
            >
              Clear
            </Button>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="layout-page-size">Page size</Label>
        <Select value={pageSize} onValueChange={setPageSize}>
          <SelectTrigger id="layout-page-size" data-testid="select-layout-page-size">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="A4">A4</SelectItem>
            <SelectItem value="LETTER">US Letter</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>Pricing display</Label>
        <div
          className="grid grid-cols-3 gap-1 p-1 bg-muted rounded-md"
          role="radiogroup"
          data-testid="segmented-pricing-display"
        >
          {PRICING_MODE_OPTIONS.map((opt) => (
            <Button
              key={opt.value}
              size="sm"
              variant={pricingMode === opt.value ? 'default' : 'ghost'}
              onClick={() => setPricingMode(opt.value)}
              data-testid={`button-pricing-${opt.value}`}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="layout-page-numbers">Show page numbers</Label>
        <Switch
          id="layout-page-numbers"
          checked={showPageNumbers}
          onCheckedChange={setShowPageNumbers}
          data-testid="switch-layout-page-numbers"
        />
      </div>
      {/* Page header — what repeats at the top of every page AFTER the cover.
          Described rather than named, because "minimal" tells you nothing
          about what you'd actually see. */}
      <div className="space-y-1.5">
        <Label htmlFor="layout-page-header">Page header</Label>
        <Select value={pageHeader} onValueChange={(v) => setPageHeader(v as typeof pageHeader)}>
          <SelectTrigger id="layout-page-header" data-testid="select-layout-page-header">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-w-[22rem]">
            {([
              {
                value: 'minimal',
                name: 'Running head',
                desc: 'One line of small grey type — proposal number left, project right, a hairline under. Lightest, and gives every page back about 36pt of room.',
              },
              {
                value: 'compact',
                name: 'Compact',
                desc: 'Brand rule, company name and proposal number, project on the right. Same as full without the logo repeating on every page.',
              },
              {
                value: 'full',
                name: 'Full',
                desc: 'Brand rule, logo, company name, proposal number and project. Most identity on each page, and the most space it takes.',
              },
              {
                value: 'none',
                name: 'None',
                desc: 'Nothing at the top; the footer still carries the company and page numbers. Most room for content, but a loose page cannot identify itself.',
              },
            ] as const).map((o) => (
              <SelectItem key={o.value} value={o.value} className="items-start">
                <div className="space-y-0.5">
                  <p className="text-sm">{o.name}</p>
                  <p className="text-xs text-muted-foreground whitespace-normal">{o.desc}</p>
                </div>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">Applies to every page except the cover.</p>
      </div>

      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="layout-footer">Show footer</Label>
        <Switch
          id="layout-footer"
          checked={showFooter}
          onCheckedChange={setShowFooter}
          data-testid="switch-layout-footer"
        />
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="layout-logo">
            Show company logo <span className="text-xs text-muted-foreground">(company default)</span>
          </Label>
          <Switch
            id="layout-logo"
            checked={showLogo}
            disabled={!canEditCompanyDefaults}
            onCheckedChange={setShowLogo}
            data-testid="switch-layout-logo"
          />
        </div>
        {canEditCompanyDefaults && (
          <div className="flex justify-end">
            <Button
              size="sm"
              variant="outline"
              onClick={() => saveCompanyShowLogoMutation.mutate(showLogo)}
              disabled={saveCompanyShowLogoMutation.isPending}
              data-testid="button-save-company-show-logo"
            >
              {saveCompanyShowLogoMutation.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
              Save logo policy as company default
            </Button>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="layout-gst">Show GST</Label>
        <Switch
          id="layout-gst"
          checked={showGst}
          onCheckedChange={setShowGst}
          data-testid="switch-layout-gst"
        />
      </div>

      {/* "Estimate columns visible in PDF" used to live here as well as in the
          Estimate section's own Column Visibility panel — the same five
          checkboxes in two places, and worse, writing two different keys. This
          wrote `visibleColumns`, the section editor wrote `columnToggles`, and
          the PDF prefers `visibleColumns`. So once you had touched this panel
          even once, the section editor's switches silently stopped doing
          anything. Columns belong to the section; this is document layout. */}

      <Button onClick={handleSave} disabled={saveLayoutMutation.isPending} className="w-full" data-testid="button-save-layout">
        {saveLayoutMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
        Save Layout
      </Button>
    </div>
  );
}

// --- Estimate Revision Selector (sibling estimates) ---
interface EstimateRevisionSelectorProps {
  currentEstimateId: string | null;
  projectId: string;
  /**
   * Called when the user picks a revision. May return a promise; if it
   * rejects, the optimistic trigger label is rolled back automatically.
   */
  onPick: (id: string) => void | Promise<void>;
  /** Compact mode: no Label, slim ghost trigger — for use inside a toolbar. */
  compact?: boolean;
  /** Suppress the built-in Label when the caller supplies its own. */
  hideLabel?: boolean;
  /** Overrides the trigger sizing, e.g. to match a form's h-7 fields. */
  triggerClassName?: string;
  /**
   * If provided, the selector will internally PATCH `proposals.estimateId`
   * after `onPick`. Use this for legacy callsites where the parent doesn't
   * persist the proposal-level link itself. Leave undefined when the parent
   * already handles persistence (e.g. the page-level cascade in
   * ProposalDetail).
   */
  persistOnProposalId?: string;
}

function EstimateRevisionSelector({ currentEstimateId, projectId, onPick, compact, hideLabel, triggerClassName, persistOnProposalId }: EstimateRevisionSelectorProps) {
  const { toast } = useToast();
  const { data: allEstimates = [] } = useQuery<Estimate[]>({
    queryKey: ['/api/estimates'],
  });
  // Optimistic id so the trigger label updates immediately on pick, before
  // the proposal query refetches. Cleared once the prop catches up.
  const [optimisticId, setOptimisticId] = useState<string | null>(null);
  useEffect(() => {
    if (optimisticId && currentEstimateId === optimisticId) setOptimisticId(null);
  }, [currentEstimateId, optimisticId]);

  const projectEstimates = allEstimates.filter((e) => e.projectId === projectId);
  const anchorId = optimisticId || currentEstimateId || null;
  const current = projectEstimates.find((e) => e.id === anchorId) || null;
  const parentId = (current?.parentEstimateId as string | null | undefined) || current?.id || null;

  // Sibling revisions = same parent (or itself). When no anchor exists,
  // fall back to listing the project's root estimates (those without a parent)
  // so the user can perform an initial lineage selection.
  const siblings = parentId
    ? projectEstimates.filter((e) => e.id === parentId || e.parentEstimateId === parentId)
    : projectEstimates.filter((e) => !e.parentEstimateId);
  const ordered = [...siblings].sort((a, b) => (a.version || 1) - (b.version || 1));
  const noAnchor = !parentId;

  if (ordered.length === 0) return null;

  const trigger = (
    <Select
      value={anchorId || ''}
      onValueChange={async (v) => {
        if (!v) return;
        setOptimisticId(v);
        try {
          await Promise.resolve(onPick(v));
          if (persistOnProposalId) {
            await apiRequest(`/api/proposals/${persistOnProposalId}`, 'PATCH', { estimateId: v });
            queryClient.invalidateQueries({ queryKey: ['/api/proposals', persistOnProposalId] });
            queryClient.invalidateQueries({ queryKey: ['/api/proposals'] });
          }
        } catch {
          // Roll back optimistic label so the user isn't stuck on a failed pick.
          setOptimisticId(null);
          toast({ title: 'Could not link estimate revision', variant: 'destructive' });
        }
      }}
    >
      <SelectTrigger
        className={
          triggerClassName ??
          (compact
            ? 'h-6 w-auto max-w-[15rem] gap-1 border-border/50 px-2 text-xs text-muted-foreground [&>svg]:h-3 [&>svg]:w-3'
            : 'h-9 text-xs')
        }
        aria-label={noAnchor ? 'Link estimate' : 'Estimate revision'}
        data-testid="select-estimate-revision"
      >
        <SelectValue placeholder={noAnchor ? 'Choose an estimate…' : 'Choose a revision…'} />
      </SelectTrigger>
      <SelectContent>
        {ordered.map((e) => (
          <SelectItem key={e.id} value={e.id} className="text-xs">
            {revisionLabel(e.version)} — {e.name}
            {e.status ? ` (${e.status})` : ''}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (compact || hideLabel) return trigger;

  return (
    <div className="space-y-1">
      <Label className="text-xs">{noAnchor ? 'Link estimate' : 'Estimate revision'}</Label>
      {trigger}
    </div>
  );
}

// --- Payment Schedule Editor ---
interface PaymentScheduleEditorProps {
  proposalId: string;
}

interface DraftMilestone {
  name: string;
  percentage: number | null;
  amountCents: number | null;
  description: string | null;
  order: number;
  mode: '%' | '$';
}

// Default milestone seed for residential builds (% must total 100).
// Spec: Deposit 10, Slab 10, Frame 15, Lock-up 15, Fit-off 20, Practical Completion 30.
const DEFAULT_MILESTONE_SEED: DraftMilestone[] = [
  { name: 'Deposit', percentage: 10, amountCents: null, description: 'On signing', order: 0, mode: '%' },
  { name: 'Slab', percentage: 10, amountCents: null, description: 'On completion of slab', order: 1, mode: '%' },
  { name: 'Frame', percentage: 15, amountCents: null, description: 'On completion of structural frame', order: 2, mode: '%' },
  { name: 'Lock-up', percentage: 15, amountCents: null, description: 'On building lock-up', order: 3, mode: '%' },
  { name: 'Fit-off', percentage: 20, amountCents: null, description: 'On completion of fit-off', order: 4, mode: '%' },
  { name: 'Practical Completion', percentage: 30, amountCents: null, description: 'On handover', order: 5, mode: '%' },
];

interface SortableMilestoneProps {
  id: string;
  milestone: DraftMilestone;
  index: number;
  onUpdate: (idx: number, patch: Partial<DraftMilestone>) => void;
  onRemove: (idx: number) => void;
}

function SortableMilestone({ id, milestone, index, onUpdate, onRemove }: SortableMilestoneProps) {
  const { attributes, listeners, setNodeRef, transform, transition } = useSortable({ id });
  const style = { transform: CSS.Transform.toString(transform), transition };
  return (
    <div ref={setNodeRef} style={style} className="border rounded-md p-2 space-y-2 bg-background">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="cursor-grab active:cursor-grabbing"
          {...attributes}
          {...listeners}
          data-testid={`drag-milestone-${index}`}
          aria-label="Drag to reorder"
        >
          <GripVertical className="w-4 h-4 text-muted-foreground" />
        </button>
        <Input
          placeholder="Milestone name"
          value={milestone.name}
          onChange={(e) => onUpdate(index, { name: e.target.value })}
          className="flex-1"
          data-testid={`input-milestone-name-${index}`}
        />
        <div className="flex items-center rounded-md border p-0.5" role="radiogroup" data-testid={`mode-toggle-${index}`}>
          <Button
            size="sm"
            variant={milestone.mode === '%' ? 'default' : 'ghost'}
            onClick={() => onUpdate(index, { mode: '%' })}
            className="h-7 px-2 text-xs"
            data-testid={`button-mode-pct-${index}`}
          >
            %
          </Button>
          <Button
            size="sm"
            variant={milestone.mode === '$' ? 'default' : 'ghost'}
            onClick={() => onUpdate(index, { mode: '$' })}
            className="h-7 px-2 text-xs"
            data-testid={`button-mode-amt-${index}`}
          >
            $
          </Button>
        </div>
        {milestone.mode === '%' ? (
          <Input
            placeholder="%"
            type="number"
            value={milestone.percentage ?? ''}
            onChange={(e) =>
              onUpdate(index, {
                percentage: e.target.value === '' ? null : Number(e.target.value),
                amountCents: null,
              })
            }
            className="w-20"
            data-testid={`input-milestone-pct-${index}`}
          />
        ) : (
          <Input
            placeholder="$"
            type="number"
            value={milestone.amountCents != null ? milestone.amountCents / 100 : ''}
            onChange={(e) =>
              onUpdate(index, {
                amountCents: e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
                percentage: null,
              })
            }
            className="w-24"
            data-testid={`input-milestone-amt-${index}`}
          />
        )}
        <Button
          size="icon"
          variant="ghost"
          onClick={() => onRemove(index)}
          data-testid={`button-remove-milestone-${index}`}
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>
      <Input
        placeholder="Description (optional)"
        value={milestone.description ?? ''}
        onChange={(e) => onUpdate(index, { description: e.target.value })}
        className="text-xs"
        data-testid={`input-milestone-desc-${index}`}
      />
    </div>
  );
}

function PaymentScheduleEditor({ proposalId }: PaymentScheduleEditorProps) {
  const { toast } = useToast();
  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const { data: milestones = [], isFetched: milestonesFetched } = useQuery<ProposalPaymentMilestone[]>({
    queryKey: ['/api/proposals', proposalId, 'milestones'],
  });
  const { data: companySettings } = useQuery<{ paymentScheduleTemplates?: Array<{ id: string; name: string; milestones: DraftMilestone[] }> } | null>({
    queryKey: ['/api/company-settings'],
  });
  const { data: proposalForSeed } = useQuery<Proposal | null>({
    queryKey: ['/api/proposals', proposalId],
  });

  const [draft, setDraft] = useState<DraftMilestone[]>([]);
  const [templateName, setTemplateName] = useState('');
  const hasAutoSeededRef = useRef(false);
  // Hash of the last payload we either received from the server or sent to
  // it. Used to break the "save → invalidate → refetch → setDraft → save"
  // ping-pong loop: if the draft serialises to the same value, autosave
  // becomes a no-op.
  const lastSyncedHashRef = useRef<string>('');

  const draftToPayload = (items: DraftMilestone[]) =>
    items.map((m, i) => ({
      name: m.name || `Milestone ${i + 1}`,
      percentage: m.mode === '%' ? m.percentage : null,
      amountCents: m.mode === '$' ? m.amountCents : null,
      description: m.description || null,
      order: i,
    }));

  useEffect(() => {
    const hydrated = milestones.map((m, i) => ({
      name: m.name,
      percentage: m.percentage != null ? Number(m.percentage) : null,
      amountCents: m.amountCents != null ? Number(m.amountCents) : null,
      description: m.description ?? null,
      order: i,
      mode: (m.amountCents != null && m.percentage == null ? '$' : '%') as '%' | '$',
    }));
    setDraft(hydrated);
    // Mark this payload as already in sync with the server so the
    // subsequent autosave effect tick treats it as a no-op.
    lastSyncedHashRef.current = JSON.stringify(draftToPayload(hydrated));
  }, [milestones]);

  const replaceMutation = useMutation({
    mutationFn: async (items: DraftMilestone[]) => {
      const payload = draftToPayload(items);
      const result = await apiRequest(`/api/proposals/${proposalId}/milestones`, 'PUT', {
        milestones: payload,
      });
      // Record the hash *before* invalidating so the refetch's setDraft
      // doesn't trigger another autosave.
      lastSyncedHashRef.current = JSON.stringify(payload);
      return result;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/proposals', proposalId, 'milestones'] });
    },
    onError: () => {
      toast({ title: 'Could not save schedule', variant: 'destructive' });
    },
  });

  // Optimistic auto-save: persist any change to the milestone draft after a
  // short debounce. Skips saves when the draft already matches the last
  // server payload to avoid the invalidate/refetch/save loop.
  useEffect(() => {
    const payloadHash = JSON.stringify(draftToPayload(draft));
    if (payloadHash === lastSyncedHashRef.current) return;
    const handle = setTimeout(() => {
      replaceMutation.mutate(draft);
    }, 800);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const saveTemplateMutation = useMutation({
    mutationFn: async (template: { name: string; milestones: DraftMilestone[] }) => {
      const next = [...(companySettings?.paymentScheduleTemplates || []), {
        id: `tpl-${Date.now()}`,
        name: template.name,
        milestones: template.milestones,
      }];
      return await apiRequest('/api/company-settings', 'PATCH', { paymentScheduleTemplates: next });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/company-settings'] });
      toast({ title: 'Template saved' });
      setTemplateName('');
    },
    onError: () => {
      toast({ title: 'Could not save template', variant: 'destructive' });
    },
  });

  const addRow = () =>
    setDraft([...draft, { name: '', percentage: null, amountCents: null, description: null, order: draft.length, mode: '%' }]);
  const removeRow = (idx: number) => setDraft(draft.filter((_, i) => i !== idx).map((r, i) => ({ ...r, order: i })));
  const updateRow = (idx: number, patch: Partial<DraftMilestone>) =>
    setDraft(draft.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  const seedDefault = () => setDraft(DEFAULT_MILESTONE_SEED);

  // Auto-seed default milestones the first time a payment schedule is opened
  // with no existing milestones. We wait for the milestones query to actually
  // resolve from the server (isFetched) before seeding, otherwise the default
  // empty array from useQuery would cause us to overwrite a proposal that
  // already has a saved schedule.
  //
  // We also persist a `milestonesSeeded` flag on the proposal so re-opening
  // an intentionally-emptied schedule never reseeds it.
  useEffect(() => {
    if (hasAutoSeededRef.current) return;
    if (!milestonesFetched) return;
    if (milestones.length > 0) {
      hasAutoSeededRef.current = true;
      return;
    }
    if (replaceMutation.isPending) return;
    const layout = (proposalForSeed?.layoutSettings as { milestonesSeeded?: boolean } | null) ?? null;
    if (layout?.milestonesSeeded) {
      hasAutoSeededRef.current = true;
      return;
    }
    hasAutoSeededRef.current = true;
    setDraft(DEFAULT_MILESTONE_SEED);
    replaceMutation.mutate(DEFAULT_MILESTONE_SEED);
    // Persist the seeded marker; failure here is non-fatal — the in-memory
    // hasAutoSeededRef still prevents reseeding within this session.
    apiRequest(`/api/proposals/${proposalId}`, 'PATCH', {
      layoutSettings: { ...(layout || {}), milestonesSeeded: true },
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [milestones, milestonesFetched]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = draft.findIndex((_, i) => `m-${i}` === active.id);
    const newIndex = draft.findIndex((_, i) => `m-${i}` === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    setDraft(arrayMove(draft, oldIndex, newIndex).map((r, i) => ({ ...r, order: i })));
  };

  const totalPct = draft.filter((m) => m.mode === '%').reduce((s, m) => s + (Number(m.percentage) || 0), 0);
  const totalAmt = draft.filter((m) => m.mode === '$').reduce((s, m) => s + (Number(m.amountCents) || 0), 0);

  return (
    <div className="space-y-3" data-testid="payment-schedule-editor">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Label>Payment Schedule</Label>
        <div className="flex gap-2">
          {draft.length === 0 && (
            <Button size="sm" variant="outline" onClick={seedDefault} data-testid="button-seed-milestones">
              Use default
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={addRow} data-testid="button-add-milestone">
            <Plus className="w-4 h-4 mr-1" /> Add
          </Button>
        </div>
      </div>

      {(companySettings?.paymentScheduleTemplates?.length ?? 0) > 0 && (
        <div className="space-y-2">
          <Label className="text-xs">Load template</Label>
          <Select
            onValueChange={(id) => {
              const tpl = companySettings?.paymentScheduleTemplates?.find((t) => t.id === id);
              if (tpl) setDraft(tpl.milestones.map((m, i) => ({ ...m, order: i })));
            }}
          >
            <SelectTrigger data-testid="select-load-payment-template">
              <SelectValue placeholder="Choose a saved template..." />
            </SelectTrigger>
            <SelectContent>
              {companySettings!.paymentScheduleTemplates!.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={draft.map((_, i) => `m-${i}`)} strategy={verticalListSortingStrategy}>
          <div className="space-y-2">
            {draft.map((m, idx) => (
              <SortableMilestone
                key={`m-${idx}`}
                id={`m-${idx}`}
                milestone={m}
                index={idx}
                onUpdate={updateRow}
                onRemove={removeRow}
              />
            ))}
            {draft.length === 0 && (
              <p className="text-xs text-muted-foreground">No milestones — click Add or Use default.</p>
            )}
          </div>
        </SortableContext>
      </DndContext>

      <div className="flex items-center justify-between text-xs gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Badge
            variant={Math.abs(totalPct - 100) < 0.01 ? 'secondary' : 'destructive'}
            className="text-xs"
            data-testid="badge-milestone-total-percent"
          >
            Total: {totalPct.toFixed(2)}%
          </Badge>
          {totalAmt > 0 && (
            <span className="text-muted-foreground">+ ${(totalAmt / 100).toFixed(2)}</span>
          )}
          {replaceMutation.isPending && (
            <span className="text-muted-foreground inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Saving…
            </span>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => replaceMutation.mutate(draft)}
          disabled={replaceMutation.isPending}
          data-testid="button-save-milestones"
        >
          {replaceMutation.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
          Save Now
        </Button>
      </div>

      <Separator />

      <div className="space-y-2">
        <Label className="text-xs">Save current as template</Label>
        <div className="flex gap-2">
          <Input
            placeholder="Template name"
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            className="flex-1"
            data-testid="input-template-name"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!templateName.trim() || draft.length === 0 || saveTemplateMutation.isPending}
            onClick={() => saveTemplateMutation.mutate({ name: templateName.trim(), milestones: draft })}
            data-testid="button-save-template"
          >
            {saveTemplateMutation.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}

// --- Revision History Panel ---
interface RevisionHistoryPanelProps {
  proposal: Proposal;
  projectId?: string;
  // When provided, the top-level estimate revision selector syncs every
  // estimate section's content.estimateId in addition to proposals.estimateId.
  sections?: ProposalSection[];
  onSectionUpdate?: (sectionId: string, updates: Partial<ProposalSection>) => void;
}

export function RevisionHistoryPanel({ proposal, projectId, sections, onSectionUpdate }: RevisionHistoryPanelProps) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const parentId = proposal.parentProposalId || proposal.id;
  const isSuperseded = proposal.status === 'superseded';

  const { data: siblings = [] } = useQuery<Proposal[]>({
    queryKey: ['/api/proposals', 'revisions', parentId],
    queryFn: async () => {
      const res = await fetch(`/api/proposals?parentId=${encodeURIComponent(parentId)}`);
      if (!res.ok) return [];
      const all = (await res.json()) as Proposal[];
      return all.filter((p) => p.id === parentId || p.parentProposalId === parentId);
    },
  });

  const newRevisionMutation = useMutation({
    mutationFn: async (): Promise<Proposal> => {
      const newProposal = await apiRequest(`/api/proposals/${proposal.id}/new-revision`, 'POST', {});
      return newProposal as Proposal;
    },
    onSuccess: (newProposal) => {
      queryClient.invalidateQueries({ queryKey: ['/api/proposals'] });
      toast({ title: 'Revision created', description: `v${newProposal.version} is ready to edit.` });
      if (newProposal?.id) {
        const path = newProposal.projectId
          ? `/projects/${newProposal.projectId}/proposals/${newProposal.id}`
          : `/proposals/${newProposal.id}`;
        setLocation(path);
      }
    },
    onError: (e: unknown) => {
      const msg = e instanceof Error ? e.message : 'Could not create revision';
      toast({ title: 'Error', description: msg, variant: 'destructive' });
    },
  });

  const ordered = [...siblings].sort((a, b) => (a.version || 1) - (b.version || 1));

  return (
    <div className="space-y-3" data-testid="revision-history-panel">
      {isSuperseded && (
        <div
          className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700 p-3 text-xs space-y-1"
          data-testid="banner-superseded"
        >
          <p className="font-medium">This revision has been superseded — clients cannot accept this revision.</p>
          <p className="text-muted-foreground">A newer version exists. Edits and acceptance should be made on the latest revision.</p>
        </div>
      )}

      <Button
        size="sm"
        className="w-full"
        onClick={() => newRevisionMutation.mutate()}
        disabled={newRevisionMutation.isPending}
        data-testid="button-create-revision"
      >
        {newRevisionMutation.isPending ? (
          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
        ) : (
          <Copy className="w-4 h-4 mr-2" />
        )}
        Create new revision
      </Button>

      {proposal.shareToken && (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          onClick={() => {
            const url = `${window.location.origin}/portal/proposal/${proposal.id}?token=${encodeURIComponent(proposal.shareToken)}`;
            navigator.clipboard.writeText(url).then(
              () => toast({ title: 'Share link copied', description: 'Send this link to your client.' }),
              () => toast({ title: 'Copy failed', variant: 'destructive' as const }),
            );
          }}
          data-testid="button-copy-share-link"
        >
          <Copy className="w-4 h-4 mr-2" />
          Copy client share link
        </Button>
      )}

      {projectId && (
        <div className="space-y-1 border-t pt-3">
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <FileText className="w-3 h-3" /> Linked estimate revision
          </div>
          <EstimateRevisionSelector
            projectId={projectId}
            currentEstimateId={proposal.estimateId || null}
            persistOnProposalId={proposal.id}
            onPick={(newEstimateId) => {
              if (sections && onSectionUpdate) {
                for (const s of sections) {
                  if (s.sectionType !== 'estimate') continue;
                  const c = (s.content as Record<string, unknown> | null) ?? {};
                  if (c.estimateId === newEstimateId) continue;
                  onSectionUpdate(s.id, { content: { ...c, estimateId: newEstimateId } });
                }
              }
            }}
          />
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <History className="w-3 h-3" /> Revision history
        </div>
        {ordered.length === 0 ? (
          <p className="text-xs text-muted-foreground">No revisions yet.</p>
        ) : (
          ordered.map((p) => {
            const isCurrent = p.id === proposal.id;
            const sentDate = p.sentDate;
            const status = (p.status || 'draft') as string;
            const statusVariant: 'default' | 'secondary' | 'destructive' | 'outline' =
              status === 'accepted'
                ? 'default'
                : status === 'rejected'
                ? 'destructive'
                : status === 'sent' || status === 'viewed'
                ? 'secondary'
                : 'outline';
            const StatusIcon =
              status === 'accepted'
                ? CheckCircle
                : status === 'rejected'
                ? XCircle
                : status === 'sent' || status === 'viewed'
                ? Send
                : status === 'superseded'
                ? FileCheck
                : FileText;
            return (
              <div
                key={p.id}
                className={`flex items-start gap-2 border rounded-md px-2 py-2 text-sm ${isCurrent ? 'bg-muted' : ''}`}
                data-testid={`revision-item-${p.id}`}
              >
                <StatusIcon className="w-4 h-4 text-muted-foreground mt-0.5 shrink-0" />
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium" data-testid={`revision-label-${p.id}`}>
                      {revisionLabel(p.version)}
                    </span>
                    <Badge variant="outline" className="text-xs" data-testid={`revision-version-${p.id}`}>
                      v{Math.max(1, Number(p.version || 1))}
                    </Badge>
                    <span className="truncate text-xs text-muted-foreground">{p.name}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                    <span>#{p.proposalNumber}</span>
                    {sentDate && (
                      <span data-testid={`revision-sent-date-${p.id}`}>
                        Sent {formatDate(new Date(sentDate), 'd MMM yyyy')}
                      </span>
                    )}
                  </div>
                </div>
                <Badge variant={statusVariant} className="text-xs capitalize" data-testid={`revision-status-${p.id}`}>
                  {status}
                </Badge>
                {!isCurrent && (
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => {
                      const path = p.projectId
                        ? `/projects/${p.projectId}/proposals/${p.id}`
                        : `/proposals/${p.id}`;
                      setLocation(path);
                    }}
                    data-testid={`button-open-revision-${p.id}`}
                    aria-label="Open revision"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
