import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronRight, CornerDownRight, GripVertical, Paperclip, PenLine, Plus } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { ProposalSection } from '@shared/schema';

/** The small uppercase tag after a section's name — what kind of page it is. */
export const SECTION_TYPE_TAGS: Record<string, string> = {
  cover_page: 'Cover',
  imported_pdf: 'Imported PDF',
  cover_letter: 'Cover letter',
  scope: 'Scope',
  estimate: 'Estimate',
  summary: 'Summary',
  allowances: 'Allowances',
  inclusions_exclusions: 'Inclusions',
  closing: 'Closing',
  closing_letter: 'Closing',
  attachments: 'Attachments',
  terms_conditions: 'Terms & conditions',
  payment_schedule: 'Payment schedule',
  signature: 'Signature',
  custom: 'Custom',
};

/**
 * Sections that belong to the terms: the documents attached under them and the
 * page the client signs. Listed as indented sub-rows when they follow the
 * terms, so the list reads the way the back of the document does.
 */
const TERMS_CHILDREN = new Set(['attachments', 'signature']);

interface Props {
  sections: ProposalSection[];
  selectedId: string | null;
  onSelect: (sectionId: string) => void;
  onToggle: (sectionId: string, enabled: boolean) => void;
  /** The whole list, re-ordered (order fields rewritten). */
  onReorder: (sections: ProposalSection[]) => void;
  onAdd: () => void;
  /** Section ids whose page renders nothing even though they are switched on. */
  printsNothing?: Set<string>;
  /** Extra controls in the sticky subheader (e.g. save as template). */
  headerExtra?: ReactNode;
}

/**
 * The Sections tab's list view.
 *
 * One slim row per section — handle, name, type tag, switch, chevron — and a
 * click opens that section's editor across the full height of the panel
 * (instead of accordion-expanding inside a narrow card, which squeezed a rich
 * text editor into 340px between its neighbours). Switched-off sections leave
 * the running order and wait in a collapsed "Not included" group, rather than
 * sitting greyed out between the pages that will print.
 */
export function ProposalSectionList({
  sections,
  selectedId,
  onSelect,
  onToggle,
  onReorder,
  onAdd,
  printsNothing,
  headerExtra,
}: Props) {
  // Switches answer immediately; the server's copy catches up behind them.
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setOptimistic((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const s of sections) {
        if (s.id in next && (s.isEnabled !== false) === next[s.id]) {
          delete next[s.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [sections]);

  const isOn = (s: ProposalSection) => (s.id in optimistic ? optimistic[s.id] : s.isEnabled !== false);
  const included = sections.filter(isOn);
  const excluded = sections.filter((s) => !isOn(s));
  const [showExcluded, setShowExcluded] = useState(false);

  const toggle = (s: ProposalSection, enabled: boolean) => {
    setOptimistic((prev) => ({ ...prev, [s.id]: enabled }));
    onToggle(s.id, enabled);
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Positions are moved within the FULL list, so a switched-off section keeps
  // its place in the document for when it is switched back on.
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = sections.findIndex((s) => s.id === active.id);
    const to = sections.findIndex((s) => s.id === over.id);
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(sections, from, to).map((s, idx) => ({ ...s, order: idx })));
  };

  const childOfTerms = useMemo(() => {
    const set = new Set<string>();
    let underTerms = false;
    for (const s of included) {
      if (s.sectionType === 'terms_conditions') underTerms = true;
      else if (underTerms && TERMS_CHILDREN.has(s.sectionType ?? '')) set.add(s.id);
      else underTerms = false;
    }
    return set;
  }, [included]);

  return (
    <div className="flex flex-col" data-testid="proposal-section-list">
      <div className="sticky top-0 z-10 -mx-3 flex h-10 items-center gap-2 border-b border-[#EFECE7] bg-card px-3 dark:border-[#36332F]">
        <span className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wide text-muted-foreground" data-testid="text-included-count">
          Included ({included.length})
        </span>
        <div className="flex-1" />
        {headerExtra}
        <button
          type="button"
          onClick={onAdd}
          className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-primary/30 bg-primary/5 px-2 text-xs font-medium text-primary hover:bg-primary/10"
          data-testid="button-add-section"
        >
          <Plus className="h-3 w-3" />
          Add section
        </button>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={included.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <div className="space-y-1 pt-2">
            {included.map((section) => (
              <SectionRow
                key={section.id}
                section={section}
                enabled
                selected={section.id === selectedId}
                child={childOfTerms.has(section.id)}
                joinsPrevious={
                  (section.content as Record<string, unknown> | null)?.startOnNewPage === false &&
                  !childOfTerms.has(section.id)
                }
                printsNothing={printsNothing?.has(section.id)}
                onSelect={onSelect}
                onToggle={(v) => toggle(section, v)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {excluded.length > 0 && (
        <div className="mt-3 rounded-md border border-[#E9E9E7] dark:border-[#36332F]" data-testid="group-not-included">
          <button
            type="button"
            onClick={() => setShowExcluded((v) => !v)}
            className="flex h-9 w-full items-center gap-2 px-2.5 text-left text-xs"
            aria-expanded={showExcluded}
            data-testid="button-toggle-not-included"
          >
            <ChevronRight className={cn('h-3.5 w-3.5 text-muted-foreground transition-transform', showExcluded && 'rotate-90')} />
            <span className="font-medium text-foreground">Not included ({excluded.length})</span>
            {!showExcluded && (
              <span className="ml-auto truncate text-muted-foreground">
                {excluded.map((s) => s.name).join(', ')}
              </span>
            )}
          </button>
          {showExcluded && (
            <div className="space-y-1 border-t border-[#EFECE7] p-1.5 dark:border-[#36332F]">
              {excluded.map((section) => (
                <SectionRow
                  key={section.id}
                  section={section}
                  enabled={false}
                  selected={section.id === selectedId}
                  onSelect={onSelect}
                  onToggle={(v) => toggle(section, v)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface RowProps {
  section: ProposalSection;
  enabled: boolean;
  selected: boolean;
  child?: boolean;
  joinsPrevious?: boolean;
  printsNothing?: boolean;
  onSelect: (id: string) => void;
  onToggle: (enabled: boolean) => void;
}

function SectionRow({ section, enabled, selected, child, joinsPrevious, printsNothing, onSelect, onToggle }: RowProps) {
  const sortable = useSortable({ id: section.id, disabled: !enabled });
  const style = enabled
    ? { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }
    : undefined;
  const tag = SECTION_TYPE_TAGS[section.sectionType || 'custom'] ?? 'Section';
  const ChildIcon = section.sectionType === 'signature' ? PenLine : Paperclip;

  return (
    <div
      ref={enabled ? sortable.setNodeRef : undefined}
      style={style}
      className={cn('group/row', child && 'pl-5')}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(section.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(section.id);
          }
        }}
        className={cn(
          'flex h-9 items-center gap-1.5 rounded-md border px-1.5 text-left transition-colors',
          child ? 'border-transparent' : 'border-[#E9E9E7] bg-card dark:border-[#36332F]',
          'hover:border-primary/40',
          selected && 'border-primary/60 bg-primary/5',
          !enabled && 'border-transparent bg-transparent',
        )}
        data-testid={`row-section-${section.id}`}
      >
        {enabled && !child ? (
          <span
            {...sortable.attributes}
            {...sortable.listeners}
            onClick={(e) => e.stopPropagation()}
            className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-muted-foreground/60 active:cursor-grabbing"
            aria-label="Reorder section"
            data-testid={`drag-handle-${section.id}`}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        ) : child ? (
          <ChildIcon className="ml-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <span className="w-4 shrink-0" />
        )}
        {joinsPrevious && (
          <CornerDownRight className="h-3 w-3 shrink-0 text-muted-foreground/60" aria-label="Continues on the previous page" />
        )}
        <span
          className={cn(
            'min-w-0 truncate text-[13px]',
            enabled ? 'font-medium text-foreground' : 'text-muted-foreground',
            child && 'font-normal text-foreground/80',
          )}
        >
          {section.name}
        </span>
        {!child && (
          <span className="shrink-0 rounded border border-[#E5E2DC] bg-[#F6F3EE] px-1 py-px text-[9px] font-medium uppercase tracking-wide text-muted-foreground dark:border-[#36332F] dark:bg-[#24221F]">
            {tag}
          </span>
        )}
        {printsNothing && (
          <span className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-amber">Not printing</span>
        )}
        <span className="flex-1" />
        <Switch
          checked={enabled}
          onCheckedChange={onToggle}
          onClick={(e) => e.stopPropagation()}
          className="scale-[0.8]"
          aria-label={enabled ? `Leave ${section.name} out` : `Include ${section.name}`}
          data-testid={`switch-section-enabled-${section.id}`}
        />
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </div>
    </div>
  );
}
