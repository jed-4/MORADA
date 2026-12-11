/**
 * Which thing a page is showing, for `getId` on the stack screens.
 *
 * React Navigation reuses the page already in front when you open the same
 * screen again, swapping its params underneath it: a chat for another channel,
 * or a new note, landed in the page (and half-typed text) of the last one.
 * With an id, a different target gets its own page and the same target comes
 * back to the one already open.
 *
 * A screen returns undefined when the params don't say, which means "match by
 * name": useReturnToTwoPane pops to a list with only the picked item's id.
 *
 * Pure, so it can be tested without the app (screenIds.test.ts).
 */
type IdOf = (arg: { params?: any }) => string | undefined;

const text = (v: unknown): string | undefined => (v === undefined || v === null || v === '' ? undefined : String(v));
const by = (...keys: string[]): IdOf => ({ params }) => {
  const parts = keys.map((k) => text(params?.[k]));
  return parts.some((p) => p !== undefined) ? parts.map((p) => p ?? '').join('|') : undefined;
};

const project = by('projectId');
/** Pages that also exist without a project (More › Schedule / Checklists / Notes). */
const projectOrAll: IdOf = ({ params }) => text(params?.projectId) ?? 'all';
/** A form shared files start in is a new one: it must not land in a form already open. */
const projectForm: IdOf = ({ params }) => {
  const id = text(params?.projectId);
  const shared: string[] | undefined = params?.sharedUris;
  return id === undefined || !shared?.length ? id : `${id}|${shared.join('|')}`;
};

export const screenIds = {
  ProjectDetail: project,
  ClientDetail: by('contactId'),
  SiteDiary: project,
  Checklists: projectOrAll,
  Schedule: projectOrAll,
  Scope: project,
  Selections: project,
  SelectionDetail: by('selectionId'),
  Notes: projectOrAll,
  /** An existing note, or one new note (each "New note" tap sends a fresh newNoteKey). */
  NoteEditor: (({ params }) => {
    const note = text(params?.noteId);
    const fresh = text(params?.newNoteKey);
    return note ?? (fresh === undefined ? undefined : `new:${fresh}`);
  }) as IdOf,
  ProjectTasks: project,
  ReceiptCapture: projectForm,
  SitePO: project,
  LabourHours: project,
  LabourCodeDetail: by('projectId', 'costCodeId'),
  DefectsList: project,
  DefectDetail: by('defectId'),
  DefectCapture: projectForm,
  DeliveriesList: project,
  DeliveryCheckIn: by('poId'),
  MessageThread: by('channelId'),
  ClientSelectionDetail: by('selectionId'),
  ClientVariationDetail: by('variationId'),
  ClientInvoiceDetail: by('invoiceId'),
} satisfies Record<string, IdOf>;
