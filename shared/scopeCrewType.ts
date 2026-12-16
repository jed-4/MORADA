/**
 * Scope group "stage type": who does the stage. Lives on project scope groups
 * (scope_stages.crew_type, migration 0182) and on scope template groups
 * (templateData.stages[].type). Template items can be tagged with a
 * crewType so one template group can hold both versions of a checklist
 * (e.g. Prep for our crew, Prep for a subcontractor); untagged items are
 * for everyone.
 */
export const STAGE_CREW_TYPES = ["our_crew", "subcontractor", "both"] as const;
export type StageCrewType = (typeof STAGE_CREW_TYPES)[number];

/** What an item can be tagged with. No tag = everyone. */
export const ITEM_CREW_TAGS = ["our_crew", "subcontractor"] as const;
export type ItemCrewTag = (typeof ITEM_CREW_TAGS)[number];

export const DEFAULT_STAGE_CREW_TYPE: StageCrewType = "both";

export const STAGE_CREW_TYPE_LABEL: Record<StageCrewType, string> = {
  our_crew: "Our crew",
  subcontractor: "Subcontractor",
  both: "Both",
};

/** Anything unknown, empty or missing reads as Both. */
export function normStageCrewType(v: unknown): StageCrewType {
  return v === "our_crew" || v === "subcontractor" ? v : "both";
}

/** Anything other than a real tag reads as untagged (for everyone). */
export function normItemCrewTag(v: unknown): ItemCrewTag | null {
  return v === "our_crew" || v === "subcontractor" ? v : null;
}

/** Does a template item tagged `tag` belong in a group of `groupType`? */
export function crewTagFits(tag: unknown, groupType: unknown): boolean {
  const t = normItemCrewTag(tag);
  if (t == null) return true;
  const g = normStageCrewType(groupType);
  return g === "both" || g === t;
}
