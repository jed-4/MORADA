import { NewDocumentNumber, NumberOverrideButton, NumberText } from "@/components/documents/DocumentNumber";
import { numberWithRevision } from "@shared/documentNumbers";
import { usePageTitle } from "@/components/layout/PageFrame";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Eye, ChevronRight, Lock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatViewedTooltip, revisionLabel } from "@/components/proposals/proposalDisplay";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Textarea } from "@/components/ui/textarea";
import { 
  type Proposal, 
  type ProposalSection,
  type Project,
  type InsertProposal,
  type InsertProposalSection,
  type FieldCategoryWithOptions,
  insertProposalSchema 
} from "@shared/schema";
import { apiRequest, queryClient, getQueryFn } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ProposalBuilder } from "@/components/proposals/ProposalBuilder";
import { AddSectionDialog } from "@/components/proposals/lazyEditors";
import {
  PROPOSAL_CAPABILITIES,
  type ProposalDocumentSource,
} from "@/components/proposals/proposalDocumentSource";
import { buildDefaultSections } from "@/components/proposals/defaultSections";
import { ProposalStatusChip, RevisionChip } from "@/components/proposals/ProposalStatusChip";
import { useLinkedEstimate, proposalDisplayTotalCents, formatProposalDate, formatProposalExpiry, frozenPdfHref } from "@/components/proposals/proposalFacts";
import { shownProposalStatus } from "@shared/proposalLifecycle";
import { isProposalEditable } from "@shared/proposalLock";
import { formatCents } from "@shared/money";

interface ProposalDetailParams {
  id?: string;
  projectId?: string;
}

export default function ProposalDetail() {
  const params = useParams<ProposalDetailParams>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [isAddingSectionOpen, setIsAddingSectionOpen] = useState(false);
  
  const isNewProposal = !params.id;
  
  // Fetch proposal
  const { data: proposal, isLoading: proposalLoading } = useQuery<Proposal>({
    queryKey: ["/api/proposals", params.id],
    enabled: !isNewProposal,
  });

  // Fetch proposal sections
  const { data: sections = [], isLoading: sectionsLoading } = useQuery<ProposalSection[]>({
    queryKey: ["/api/proposals", params.id, "sections"],
    enabled: !isNewProposal && !!params.id,
  });

  // Fetch projects
  const { data: projects = [] } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
  });

  // Get the project for this proposal
  const project = proposal ? projects.find(p => p.id === proposal.projectId) : undefined;

  // Fetch company settings (optional - for branding & T&Cs default)
  const { data: companySettings } = useQuery<{
    logoUrl?: string;
    companyName?: string;
    primaryColor?: string;
    proposalPrimaryColor?: string;
    brandColor?: string;
    brandSecondaryColor?: string;
    documentStyle?: string;
    termsAndConditions?: string | null;
    termsTemplates?: Array<{ id: string; name: string; content: string; defaultFor?: string[] }>;
  } | null>({
    queryKey: ["/api/company-settings"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
  });

  // Determine if we're in project context
  const isProjectContext = !!params.projectId;

  // Null = the next number, given when the proposal is saved.
  const [numberOverride, setNumberOverride] = useState<string | null>(null);

  // Stable default values for new proposals
  const newProposalDefaults = useMemo(() => ({
    name: "",
    projectId: params.projectId || "",
    status: "draft" as const,
    subtotal: 0,
    gstAmount: 0,
    totalAmount: 0,
    showPricing: true,
  }), [params.projectId]);

  // On the create step there is no proposal yet, so the project comes from the
  // route. Its number is given when it is saved.
  const newProposalProject = projects.find((p) => p.id === params.projectId);

  // Form for proposal details
  const form = useForm<InsertProposal>({
    resolver: zodResolver(insertProposalSchema),
    defaultValues: newProposalDefaults,
  });

  // Reset form when proposal loads
  useEffect(() => {
    if (proposal && !isNewProposal) {
      form.reset(proposal as InsertProposal);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposal, isNewProposal]);

  // Update proposal mutation
  const updateProposalMutation = useMutation({
    mutationFn: async (data: Partial<InsertProposal>) => {
      if (isNewProposal) {
        const result = await apiRequest("/api/proposals", "POST", { ...data, numberOverride: numberOverride?.trim() || undefined });
        // Create all default sections after creating the proposal
        if (result.id) {
          await Promise.all(
            buildDefaultSections(companySettings).map(section =>
              apiRequest(`/api/proposals/${result.id}/sections`, "POST", {
                ...section,
                proposalId: result.id,
                description: '',
              })
            )
          );
          
          // Navigate to the edit page after creation
          if (isProjectContext) {
            setLocation(`/projects/${params.projectId}/proposals/${result.id}`);
          } else {
            setLocation(`/proposals/${result.id}`);
          }
        }
        return result;
      } else {
        return await apiRequest(`/api/proposals/${params.id}`, "PATCH", data);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals"] });
      toast({
        title: "Success",
        description: "Proposal saved successfully.",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to save proposal.",
        variant: "destructive",
      });
    },
  });

  // Local state for optimistic updates
  const [localSections, setLocalSections] = useState<ProposalSection[]>([]);

  // Sync local sections with server data only when the data actually changes
  useEffect(() => {
    if (sections && sections.length > 0) {
      // Only update if the data is actually different
      const isDifferent = localSections.length !== sections.length || 
        sections.some((section, idx) => 
          !localSections[idx] || 
          localSections[idx].id !== section.id || 
          localSections[idx].updatedAt !== section.updatedAt
        );
      
      if (isDifferent) {
        setLocalSections(sections);
      }
    } else if (sections && sections.length === 0 && localSections.length > 0) {
      setLocalSections([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections]);

  // Reorder sections mutation
  const reorderSectionsMutation = useMutation({
    mutationFn: async (reorderedSections: ProposalSection[]) => {
      // Update each section's order
      await Promise.all(
        reorderedSections.map((section) =>
          apiRequest(`/api/proposal-sections/${section.id}`, "PATCH", {
            order: section.order,
          })
        )
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id, "sections"] });
    },
  });

  // Add section mutation
  const addSectionMutation = useMutation({
    mutationFn: async (sectionData: Partial<InsertProposalSection>) => {
      return await apiRequest(`/api/proposals/${params.id}/sections`, "POST", {
        ...sectionData,
        proposalId: params.id,
        order: sections.length,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id, "sections"] });
      setIsAddingSectionOpen(false);
      toast({
        title: "Success",
        description: "Section added successfully.",
      });
    },
  });

  const handleSectionsReorder = (reorderedSections: ProposalSection[]) => {
    // Optimistic update
    setLocalSections(reorderedSections);
    // Persist to server
    reorderSectionsMutation.mutate(reorderedSections);
  };

  // Update section mutation
  const updateSectionMutation = useMutation({
    mutationFn: async ({ sectionId, updates }: { sectionId: string; updates: Partial<ProposalSection> }) => {
      return await apiRequest(`/api/proposal-sections/${sectionId}`, "PATCH", updates);
    },
    // Silent on success: sections autosave as you type, so a toast per save
    // would fire every time you paused. A failure still surfaces, because that
    // is the case where you need to know your text did not land.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id, "sections"] });
    },
    onError: () => {
      toast({
        variant: "destructive",
        title: "Could not save section",
        description: "Your last change was not saved. Check your connection and try again.",
      });
    },
  });

  const handleSectionUpdate = (sectionId: string, updates: Partial<ProposalSection>) => {
    updateSectionMutation.mutate({ sectionId, updates });
  };

  // Silent batched cascade for the estimate-revision selector. Persists the
  // chosen revision on the proposal AND every estimate section in one shot,
  // showing a single toast instead of one per section.
  const cascadeEstimateRevisionMutation = useMutation({
    mutationFn: async (estimateId: string) => {
      const targets = localSections.filter((s) => {
        if (s.sectionType !== 'estimate') return false;
        const c = (s.content as Record<string, unknown> | null) ?? {};
        return c.estimateId !== estimateId;
      });
      await Promise.all([
        apiRequest(`/api/proposals/${params.id}`, "PATCH", { estimateId }),
        ...targets.map((s) => {
          const c = (s.content as Record<string, unknown> | null) ?? {};
          return apiRequest(`/api/proposal-sections/${s.id}`, "PATCH", {
            content: { ...c, estimateId },
          });
        }),
      ]);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id, "sections"] });
      queryClient.invalidateQueries({ queryKey: ["/api/proposals"] });
      toast({
        title: "Estimate revision linked",
        description: "The proposal now uses the selected revision.",
      });
    },
    // No onError toast here — the selector surfaces a single destructive
    // toast on failure (and rolls back its optimistic label). Keeping it in
    // both places caused duplicate error toasts.
  });

  const handleEstimateRevisionPick = async (estimateId: string) => {
    // Optimistic local update so the live preview reflects the new revision
    // before the server round-trip resolves.
    const previous = localSections;
    setLocalSections((prev) =>
      prev.map((s) => {
        if (s.sectionType !== 'estimate') return s;
        const c = (s.content as Record<string, unknown> | null) ?? {};
        if (c.estimateId === estimateId) return s;
        return { ...s, content: { ...c, estimateId } } as ProposalSection;
      }),
    );
    try {
      await cascadeEstimateRevisionMutation.mutateAsync(estimateId);
    } catch (err) {
      // Roll back the optimistic local section update on failure.
      setLocalSections(previous);
      throw err;
    }
  };

  // Status colours come from the configurable field category, the same source
  // the list page reads, so the two views never disagree about what "sent"
  // looks like.
  const { data: proposalStatusesData } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/proposal.status"],
  });
  const statusOption = (proposalStatusesData?.options || []).find(
    (o) => o.key === proposal?.status,
  );
  const statusColor = statusOption?.color || null;

  // DOM slot for the proposal toolbar (rendered into the title row via portal
  // by ProposalBuilder).
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  // The overflow menu belongs at the far right of the row, so it gets its own
  // slot rather than riding along inside the toolbar.
  const [menuSlot, setMenuSlot] = useState<HTMLDivElement | null>(null);

  const handleAddSection = () => {
    setIsAddingSectionOpen(true);
  };

  const handleSave = () => {
    const data = form.getValues();
    updateProposalMutation.mutate(data);
  };

  /**
   * Proposal-level fields (name, project, validity) save themselves, the way
   * section bodies already do. There is no Save button any more: one used to
   * sit beside Send, both filled plum, and the only thing distinguishing "save
   * my draft" from "email this to the client" was the label.
   */
  const saveFieldsMutation = useMutation({
    mutationFn: async (updates: Partial<InsertProposal>) =>
      apiRequest(`/api/proposals/${params.id}`, "PATCH", updates),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/proposals"] });
    },
    onError: () => {
      toast({
        variant: "destructive",
        title: "Could not save",
        description: "Your last change was not saved. Check your connection and try again.",
      });
    },
  });

  const handleProposalFieldUpdate = (updates: Partial<InsertProposal>) => {
    saveFieldsMutation.mutate(updates);
  };

  /**
   * This page's document source: a real proposal, in rows.
   *
   * The template page builds the same shape over a single
   * proposal_templates row, and both hand it to the same builder — which is
   * what keeps the two pages identical as either is iterated. See
   * components/proposals/proposalDocumentSource.ts.
   */
  const source: ProposalDocumentSource | null = proposal
    ? {
        kind: "proposal",
        proposal,
        sections: localSections,
        updateSection: handleSectionUpdate,
        addSection: (section) =>
          addSectionMutation.mutate({
            name: section.name || "New Section",
            sectionType: section.sectionType || "custom",
            description: section.description ?? "",
            ...(section.content ? { content: section.content } : {}),
          } as never),
        /* Sequential, not Promise.all: the create route derives nothing from
           order, but a partial failure halfway through a parallel batch
           leaves a scrambled document with no way to tell which landed. */
        addSections: async (specs) => {
          for (const spec of specs) {
            await apiRequest(`/api/proposals/${params.id}/sections`, "POST", {
              ...spec,
              proposalId: params.id,
              description: spec.description ?? "",
            });
          }
          queryClient.invalidateQueries({ queryKey: ["/api/proposals", params.id, "sections"] });
        },
        reorderSections: handleSectionsReorder,
        updateProposal: handleProposalFieldUpdate,
        can: PROPOSAL_CAPABILITIES,
        isSaving: saveFieldsMutation.isPending || updateSectionMutation.isPending,
      }
    : null;

  const linkedEstimate = useLinkedEstimate(proposal?.estimateId, { frozen: !!frozenPdfHref(proposal) });
  const shownStatus = proposal ? shownProposalStatus(proposal) : "draft";
  const isReadOnly = !!proposal && (proposal.isArchived === true || !isProposalEditable(proposal.status));
  const totalCents = proposal ? proposalDisplayTotalCents(proposal, linkedEstimate) : null;
  const metaParts: React.ReactNode[] = [];
  if (proposal) {
    const totalText = totalCents ? `${formatCents(totalCents)} inc GST` : null;
    if (isReadOnly) {
      const sent = formatProposalDate(proposal.sentDate);
      if (sent !== "—") metaParts.push(`Sent ${sent}`);
      metaParts.push(`Valid until ${formatProposalExpiry(proposal.expiryDate)}`);
      if (totalText) metaParts.push(<span className="font-medium text-foreground">{totalText}</span>);
      if (proposal.sentDate) {
        metaParts.push(
          (proposal.viewCount ?? 0) > 0 ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex items-center gap-1 text-[#3B8160]" data-testid="chip-proposal-views">
                  <Eye className="h-3 w-3" />
                  Seen{proposal.lastViewedAt ? ` ${formatProposalDate(proposal.lastViewedAt)}` : ""}
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {formatViewedTooltip(proposal.viewCount ?? 0, proposal.lastViewedAt, proposal.viewerDevice)}
              </TooltipContent>
            </Tooltip>
          ) : (
            <span data-testid="chip-proposal-views">Not yet viewed</span>
          ),
        );
      }
    } else {
      if (project?.name) metaParts.push(project.name);
      metaParts.push(
        <span data-testid="text-proposal-meta-estimate">
          Estimate: {linkedEstimate ? linkedEstimate.label : proposal.estimateId ? "…" : "none linked"}
        </span>,
      );
      if (totalText) metaParts.push(<span className="font-medium text-foreground">{totalText}</span>);
    }
  }

  usePageTitle(isNewProposal ? "New proposal" : proposal ? numberWithRevision(proposal.proposalNumber, proposal.version) || proposal.name : null, project?.name);

  // A frozen proposal shows its stored PDF, so it does not wait for the sections
  // it was built from — the file can be on its way a round trip sooner.
  if (proposalLoading || (sectionsLoading && !frozenPdfHref(proposal))) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isNewProposal && !proposal) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">Proposal not found</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Breadcrumb strip — names the page, so there is no 24px title below.
          The name used to appear twice: as an <h1> and again in an editable
          input directly beneath it. */}

      {/* Header: title, the proposal's own revision (always shown — Rev A is
          a revision too, and hiding it made "which one is this?" unanswerable
          on a first proposal), status, and on a locked proposal a plain
          statement that the document is the frozen one. A strip of facts
          below; the builder portals its actions into the slot on the right. */}
      {proposal && (
        <div className="flex-shrink-0 border-b border-[hsl(var(--sheet-border))] px-3 py-2" data-testid="proposal-header">
          <div className="flex flex-col gap-2 md:flex-row md:items-center">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="min-w-0 truncate text-[17px] font-semibold text-foreground" data-testid="text-proposal-title">
                {proposal.name}
              </h1>
              {proposal.proposalNumber && (
                <span className="inline-flex flex-shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground" data-testid="text-proposal-number">
                  <NumberText>{proposal.proposalNumber}</NumberText>
                  {proposal.status === "draft" && !proposal.parentProposalId && (proposal.version ?? 1) === 1 && (
                    <NumberOverrideButton type="proposal" id={proposal.id} number={proposal.proposalNumber} invalidate={[["/api/proposals"]]} />
                  )}
                </span>
              )}
              <RevisionChip label={revisionLabel(proposal.version)} data-testid="chip-proposal-version" />
              <ProposalStatusChip
                status={shownStatus}
                configuredLabel={shownStatus === proposal.status ? statusOption?.name : undefined}
                configuredColor={shownStatus === proposal.status ? statusColor : undefined}
                data-testid="chip-proposal-status"
              />
              {/* Declined says how it ended; this says where it went. */}
              {proposal.isArchived && shownStatus !== "archived" && (
                <span className="text-xs text-muted-foreground" data-testid="text-proposal-archived">Archived</span>
              )}
              {isReadOnly && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="text-read-only-pdf">
                  <Lock className="h-3 w-3" />
                  Read-only PDF
                </span>
              )}
              {saveFieldsMutation.isPending && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="text-save-state">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Saving…
                </span>
              )}
            </div>
            <div className="hidden flex-1 md:block" />
            {/* Actions (+ ⋯) are portalled in here by the builder. */}
            <div className="flex w-full items-center gap-1.5 md:w-auto">
              <div ref={setToolbarSlot} className="flex min-w-0 items-center gap-1.5" data-testid="proposal-toolbar-slot" />
              <div ref={setMenuSlot} className="flex items-center" data-testid="proposal-menu-slot" />
            </div>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground" data-testid="text-proposal-meta">
            {metaParts.map((part, i) => (
              <span key={i} className="inline-flex items-center gap-1.5">
                {i > 0 && <span aria-hidden="true">·</span>}
                {part}
              </span>
            ))}
          </p>
        </div>
      )}

      {/* Body closes the card */}
      <div className="flex-1 min-h-0 overflow-hidden p-3">
        {isNewProposal ? (
          /* The fields this step needs, on this step.
             They used to live in a header panel above, and the design pass that
             replaced that header with a breadcrumb took them with it — leaving
             copy that pointed "above" at nothing and a Save button gated on a
             name there was no way to type. Creating a proposal from the UI was
             impossible. They belong here anyway: this screen asks for exactly
             two things, and everything else about a proposal is edited in the
             builder's Details card once it exists. */
          <div className="flex items-start justify-center h-full overflow-auto pt-12">
            <form
              className="w-full max-w-sm space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                handleSave();
              }}
            >
              <div>
                <h3 className="text-lg font-semibold">Create Your Proposal</h3>
                <p className="text-sm text-muted-foreground">
                  Name it and you are in. Everything else — client, validity, the estimate it
                  quotes — is set in the builder.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-proposal-name">Proposal name</Label>
                <Input
                  id="new-proposal-name"
                  autoFocus
                  value={form.watch("name") ?? ""}
                  onChange={(e) => form.setValue("name", e.target.value)}
                  placeholder="e.g. Ground floor renovation"
                  data-testid="input-new-proposal-name"
                />
              </div>

              {/* In project context the project is already decided by the route,
                  so it is stated rather than asked. */}
              {isProjectContext ? (
                <p className="text-xs text-muted-foreground" data-testid="text-new-proposal-project">
                  For {newProposalProject?.name ?? "this project"}
                </p>
              ) : (
                <div className="space-y-1.5">
                  <Label htmlFor="new-proposal-project">Project</Label>
                  <Select
                    value={form.watch("projectId") || undefined}
                    onValueChange={(v) => form.setValue("projectId", v)}
                  >
                    <SelectTrigger id="new-proposal-project" data-testid="select-new-proposal-project">
                      <SelectValue placeholder="Select a project" />
                    </SelectTrigger>
                    <SelectContent>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {form.watch("projectId") && (
                <div className="space-y-1.5">
                  <Label>Number</Label>
                  <div><NewDocumentNumber type="proposal" projectId={form.watch("projectId")} override={numberOverride} onOverride={setNumberOverride} /></div>
                </div>
              )}

              <Button
                type="submit"
                disabled={!form.watch('name') || !form.watch('projectId') || updateProposalMutation.isPending}
                data-testid="button-save-first"
              >
                {updateProposalMutation.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Creating...
                  </>
                ) : (
                  'Save & Continue'
                )}
              </Button>
            </form>
          </div>
        ) : (
          <div className="flex flex-col h-full gap-3 min-h-0">
            {/* Revision controls live in the page title row above (estimate
                revision selector + ⋯ menu); ProposalBuilder portals them
                into the title-row toolbar slot. */}
            <div className="flex-1 min-h-0">
              <ProposalBuilder
                source={source!}
                proposal={proposal!}
                sections={localSections}
                project={project}
                onSectionsReorder={handleSectionsReorder}
                onSectionUpdate={handleSectionUpdate}
                onAddSection={handleAddSection}
                companyLogo={companySettings?.logoUrl}
                companyName={companySettings?.companyName}
                /* One colour, one chain, and NO defaulted column in it.
                   This has been wrong twice. First `brandColor` was passed
                   alongside and won inside ProposalDocument; then
                   `proposalPrimaryColor` was put ahead of it — and BOTH
                   columns defaulted to #3B82F6, so whichever came first was
                   never null and every proposal printed that blue whatever
                   Settings said. brand_color is the one the Settings page
                   writes, so it is the only company source, and 0080 removed
                   the default that made proposal_primary_color look chosen.
                   Adding a column with a default to this chain reintroduces
                   the bug. */
                primaryColor={
                  (proposal?.layoutSettings as { primaryColor?: string } | null)?.primaryColor
                  || companySettings?.brandColor
                  || project?.color
                  || undefined
                }
                companySecondaryColor={companySettings?.brandSecondaryColor || undefined}
                documentStyle={(companySettings?.documentStyle as 'style1' | 'style2' | undefined) ?? 'style1'}
                toolbarSlot={toolbarSlot}
                menuSlot={menuSlot}
                onEstimateRevisionPick={handleEstimateRevisionPick}
                projects={projects}
                onProposalUpdate={handleProposalFieldUpdate}
                lockProject={isProjectContext}
                companySettings={companySettings}
              />
            </div>
          </div>
        )}
      </div>

      {/* The same dialog the template page uses — see AddSectionDialog. */}
      <AddSectionDialog
        open={isAddingSectionOpen}
        onOpenChange={setIsAddingSectionOpen}
        company={companySettings}
        onAdd={(section) => {
          addSectionMutation.mutate(section as never);
          setIsAddingSectionOpen(false);
        }}
        isAdding={addSectionMutation.isPending}
      />
    </div>
  );
}
