import type { DotStatus } from '../components/kit';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiFetch, apiRequest } from '../services/api';
import { toLocalDateStr } from './dates';

// Defects v2 (stage 1) — types and rules shared by the list, capture and
// detail screens. The contract is docs/DEFECTS_V2.md; the stage names,
// transitions and default due dates below mirror it exactly. The server is
// the authority: these only decide what the phone OFFERS.

export type DefectStage = 'open' | 'sent' | 'accepted' | 'fixed' | 'closed' | 'rejected';
export type JobStage = 'construction' | 'pre_handover' | 'handover' | 'dlp' | 'warranty';
export type PhotoKind = 'before' | 'after' | 'trade';

export interface DefectAttachment {
  url: string;
  name?: string;
  type?: string;
  kind?: PhotoKind;
}

export interface Defect {
  id: string;
  projectId: string;
  projectName?: string | null;
  number?: number | null;
  ref?: string | null;
  title: string;
  description?: string | null;
  stage: DefectStage;
  jobStage: JobStage;
  priority?: string | null;
  trade?: string | null;
  location?: string | null;
  locationId?: string | null;
  assignedContactId?: string | null;
  assignedContactName?: string | null;
  /** Who fixes it: our team, a trade (assignedContact*), or the client. */
  responsible?: Responsible | null;
  responsibleUserId?: string | null;
  responsibleUserName?: string | null;
  /** Shown in the client portal (always on when the client reported it or is fixing it). */
  clientVisible?: boolean;
  raisedByClient?: boolean;
  /** Shown as "Checked by". */
  ownerUserId?: string | null;
  ownerName?: string | null;
  dueDate?: string | null;
  dateIdentified?: string | null;
  closedAt?: string | null;
  closedByName?: string | null;
  /** Stage 2 trade stamps (server sets them; never money). */
  sentToTradeAt?: string | null;
  tradeViewedAt?: string | null;
  tradeMarkedFixedAt?: string | null;
  attachments?: DefectAttachment[] | null;
  createdBy?: string | null;
  createdByName?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  overdue?: boolean;
  watcherCount?: number;
  isWatching?: boolean;
}

export type DefectEventType =
  | 'created'
  | 'updated'
  | 'transition'
  | 'comment'
  | 'photo'
  | 'watcher_added'
  | 'watcher_removed'
  // Stages 2–3
  | 'sent_to_trade'
  | 'trade_viewed'
  | 'link_revoked'
  | 'backcharge'
  | 'handover_signed';

export interface DefectEvent {
  id: string;
  type: DefectEventType;
  actorUserId?: string | null;
  actorName?: string | null;
  data?: any;
  createdAt: string;
}

export interface DefectDetail extends Defect {
  events?: DefectEvent[];
  watchers?: { userId: string; name?: string | null }[];
}

export type StageCounts = Partial<Record<DefectStage, number>>;

export interface DefectListResponse {
  items: Defect[];
  nextCursor?: string | null;
  counts?: StageCounts;
}

export interface ProjectLocation {
  id: string;
  parentId?: string | null;
  name: string;
  path: string;
  sortOrder?: number;
}

export interface TradeOption {
  key: string;
  name: string;
  color?: string | null;
}

export interface TeamUser {
  id: string;
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

// ── Stages ────────────────────────────────────────────────────────────────

export const STAGE_LABEL: Record<DefectStage, string> = {
  open: 'Open',
  sent: 'Sent to trade',
  accepted: 'Trade accepted',
  fixed: 'Fixed – to check',
  closed: 'Closed',
  rejected: 'Rejected',
};

/** List order: what needs doing first. Rejected sits with "sent" work. */
export const STAGE_ORDER: DefectStage[] = ['open', 'rejected', 'sent', 'accepted', 'fixed', 'closed'];

/** Theme token keys for a stage chip: [text, background]. */
export const STAGE_TONE: Record<DefectStage, ['statusInfo' | 'statusWarning' | 'statusSuccess' | 'statusDanger' | 'primary' | 'textMuted', string]> = {
  open: ['statusInfo', 'statusInfoBg'],
  sent: ['primary', 'primaryLight'],
  accepted: ['primary', 'primaryLight'],
  fixed: ['statusWarning', 'statusWarningBg'],
  closed: ['statusSuccess', 'statusSuccessBg'],
  rejected: ['statusDanger', 'statusDangerBg'],
};

/** Allowed transitions (contract §Workflow). Anything else is a 400. */
export const TRANSITIONS: Record<DefectStage, DefectStage[]> = {
  open: ['sent', 'fixed', 'closed'],
  sent: ['accepted', 'fixed', 'open'],
  accepted: ['fixed', 'open'],
  fixed: ['closed', 'rejected'],
  rejected: ['accepted', 'fixed'],
  closed: ['open'],
};

/** Which permission action a transition needs. Closing and reopening a closed one need `close`. */
export function transitionAction(from: DefectStage, to: DefectStage): 'close' | 'edit' {
  if (to === 'closed') return 'close';
  if (from === 'closed') return 'close';
  return 'edit';
}

/** Button label for moving to `to` (from `from`). */
export function transitionLabel(from: DefectStage, to: DefectStage): string {
  switch (to) {
    case 'sent': return 'Send to trade';
    case 'accepted': return 'Trade accepted';
    case 'fixed': return 'Mark fixed';
    case 'closed': return 'Close';
    case 'rejected': return 'Reject';
    case 'open': return from === 'closed' ? 'Reopen' : 'Back to open';
  }
}

export const isTransitionAllowed = (from: DefectStage, to: DefectStage) => TRANSITIONS[from]?.includes(to) ?? false;

// ── Job stages & due dates ────────────────────────────────────────────────

export const JOB_STAGES: JobStage[] = ['construction', 'pre_handover', 'handover', 'dlp', 'warranty'];

export const JOB_STAGE_LABEL: Record<JobStage, string> = {
  construction: 'Construction',
  pre_handover: 'Pre-handover',
  handover: 'Handover',
  dlp: 'Defects liability',
  warranty: 'Warranty',
};

/** Default days to fix, by job stage (contract §Data). */
export const DEFAULT_DUE_DAYS: Record<JobStage, number> = {
  construction: 14,
  pre_handover: 7,
  handover: 10,
  dlp: 28,
  warranty: 28,
};

/** Default due date (YYYY-MM-DD, local) for a job stage, counted from `from`. */
export function defaultDueDate(jobStage: JobStage, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  d.setDate(d.getDate() + DEFAULT_DUE_DAYS[jobStage]);
  return toLocalDateStr(d);
}

// ── Display helpers ───────────────────────────────────────────────────────

/** "D-014" — the server sends `ref`; fall back to the number. */
export function defectRef(d: Pick<Defect, 'ref' | 'number'>): string {
  if (d.ref) return d.ref;
  if (d.number != null) return `D-${String(d.number).padStart(3, '0')}`;
  return 'D-—';
}

export function defaultDefectTitle(location?: string | null): string {
  const loc = (location || '').trim();
  return loc ? `Defect at ${loc}` : 'Defect';
}

export function userName(u: TeamUser | null | undefined): string {
  if (!u) return '';
  return u.displayName || [u.firstName, u.lastName].filter(Boolean).join(' ') || 'Team member';
}

export function isImage(a: DefectAttachment): boolean {
  const t = (a.type || '').toLowerCase();
  if (t.startsWith('image') || t === 'photo') return true;
  if (t && !t.startsWith('image')) return false;
  return /\.(jpe?g|png|heic|webp|gif)(\?|$)/i.test(a.url || a.name || '') || (a.url || '').startsWith('/objects/');
}

/** Photos split by kind. Untagged (older) photos count as "before". */
export function photosByKind(attachments: DefectAttachment[] | null | undefined) {
  const photos = (attachments || []).filter(isImage);
  return {
    before: photos.filter((p) => !p.kind || p.kind === 'before'),
    after: photos.filter((p) => p.kind === 'after'),
    trade: photos.filter((p) => p.kind === 'trade'),
  };
}

// ── Filters ───────────────────────────────────────────────────────────────

export interface DefectFilters {
  /** Empty = every stage. */
  stages: DefectStage[];
  /** null = every job stage. */
  jobStage: JobStage | null;
  mine: boolean;
  overdue: boolean;
  /** A room / area (includes the rooms inside it). */
  locationId?: string | null;
  locationName?: string | null;
  /** Who fixes it: 'team' | 'client' | 'none' | 'trade' — or one trade company (contactId). */
  responsible?: 'team' | 'trade' | 'client' | 'none' | null;
  contactId?: string | null;
  contactName?: string | null;
}

export const EMPTY_FILTERS: DefectFilters = {
  stages: [], jobStage: null, mine: false, overdue: false,
  locationId: null, locationName: null, responsible: null, contactId: null, contactName: null,
};

export function filterQuery(
  f: DefectFilters,
  extra: { q?: string; ownerUserId?: string; cursor?: string | null; limit?: number } = {},
): string {
  const params: string[] = [];
  if (f.stages.length) params.push(`stage=${f.stages.join(',')}`);
  if (f.jobStage) params.push(`jobStage=${f.jobStage}`);
  if (f.mine && extra.ownerUserId) params.push(`ownerUserId=${encodeURIComponent(extra.ownerUserId)}`);
  if (f.overdue) params.push('overdue=1');
  if (f.locationId) params.push(`locationId=${encodeURIComponent(f.locationId)}`);
  if (f.contactId) params.push(`contactId=${encodeURIComponent(f.contactId)}`);
  else if (f.responsible) params.push(`responsible=${f.responsible}`);
  if (extra.q?.trim()) params.push(`q=${encodeURIComponent(extra.q.trim())}`);
  params.push(`limit=${extra.limit ?? 50}`);
  if (extra.cursor) params.push(`cursor=${encodeURIComponent(extra.cursor)}`);
  return params.join('&');
}

// ── Reference data for the pickers (kept on disk for offline capture) ─────

export interface DefectRefs {
  locations: ProjectLocation[];
  trades: TradeOption[];
  users: TeamUser[];
  /** Trade companies for "Fixing it" (cached, so capture works offline). */
  contacts?: TradeContact[];
}

const refsKey = (projectId: string) => `defects:refs:${projectId}`;

async function readRefs(projectId: string): Promise<DefectRefs | null> {
  try {
    const raw = await AsyncStorage.getItem(refsKey(projectId));
    return raw ? (JSON.parse(raw) as DefectRefs) : null;
  } catch {
    return null;
  }
}

/**
 * Locations, trades and team users for the capture/edit pickers. Each list is
 * fetched fresh when there is signal and saved, so a walkthrough in a
 * basement still has the pickers filled from the last visit.
 */
export async function loadDefectRefs(projectId: string): Promise<DefectRefs> {
  const cached = await readRefs(projectId);
  const [locations, trades, users, contacts] = await Promise.all([
    apiFetch<ProjectLocation[]>(`/api/projects/${projectId}/locations`).catch(() => null),
    apiFetch<TradeOption[]>('/api/field-options?categoryKey=defect.trade').catch(() => null),
    apiFetch<TeamUser[]>('/api/users/assignable').catch(() => null),
    loadTradeContacts().catch(() => null),
  ]);
  const refs: DefectRefs = {
    locations: sortLocations(Array.isArray(locations) ? locations : cached?.locations ?? []),
    trades: Array.isArray(trades) ? trades : cached?.trades ?? [],
    users: Array.isArray(users) ? users : cached?.users ?? [],
    contacts: contacts ?? cached?.contacts ?? [],
  };
  if (locations || trades || users || contacts) {
    AsyncStorage.setItem(refsKey(projectId), JSON.stringify(refs)).catch(() => {});
  }
  return refs;
}

/** Cached refs only — for painting a picker before the network answers. */
export const readDefectRefs = readRefs;

export function sortLocations(list: ProjectLocation[]): ProjectLocation[] {
  return [...list].sort((a, b) => (a.path || a.name).localeCompare(b.path || b.name, undefined, { numeric: true }));
}

/**
 * Create a location from typed text. "Level 1 > Kitchen > Island" (or › or /)
 * creates each missing level under the one before, reusing levels that
 * already exist by name. Returns the deepest location.
 */
export async function addLocationPath(
  projectId: string,
  text: string,
  existing: ProjectLocation[],
): Promise<{ created: ProjectLocation[]; leaf: ProjectLocation }> {
  const parts = text.split(/\s*(?:›|>|\/)\s*/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Type a location name.');
  const created: ProjectLocation[] = [];
  const all = [...existing];
  let parent: ProjectLocation | null = null;
  for (const name of parts) {
    const parentId: string | null = parent ? parent.id : null;
    const found: ProjectLocation | undefined = all.find(
      (l) => (l.parentId ?? null) === parentId && l.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (found) {
      parent = found;
      continue;
    }
    const res = await apiRequest(`/api/projects/${projectId}/locations`, 'POST', {
      name,
      ...(parentId ? { parentId } : {}),
    });
    const loc = (await res.json()) as ProjectLocation;
    const withPath: ProjectLocation = {
      ...loc,
      path: loc.path || (parent ? `${parent.path} › ${name}` : name),
    };
    created.push(withPath);
    all.push(withPath);
    parent = withPath;
  }
  return { created, leaf: parent! };
}

// ── Trades (stage 2) ──────────────────────────────────────────────────────

/** Stages "Send to trade" works from (open moves to sent; the rest re-send). */
export const SENDABLE_STAGES: DefectStage[] = ['open', 'sent', 'accepted', 'rejected'];

export interface TradeContact {
  id: string;
  label: string;
  email: string | null;
  contactType?: string | null;
}

/** Company contacts a defect can go to: trades first, never clients or team. Online only. */
export async function loadTradeContacts(): Promise<TradeContact[]> {
  const rows = await apiFetch<any[]>('/api/contacts');
  return (Array.isArray(rows) ? rows : [])
    .filter((c) => c && c.id && c.contactType !== 'client' && c.contactType !== 'team')
    .map((c) => ({
      id: String(c.id),
      label: String(c.company?.trim() || c.name || 'Unnamed'),
      email: c.email ?? null,
      contactType: c.contactType ?? null,
    }))
    .sort((a, b) =>
      (a.contactType === 'trade' ? 0 : 1) - (b.contactType === 'trade' ? 0 : 1) || a.label.localeCompare(b.label),
    );
}

// ── Who fixes it (mirrors shared/defects.ts on the server) ────────────────

export type Responsible = 'team' | 'trade' | 'client';

export const RESPONSIBLE_LABEL: Record<Responsible, string> = {
  team: 'Our team',
  trade: 'Trade',
  client: 'Client',
};

/** Older defects have no `responsible`: a trade contact means it's the trade's. */
export function effectiveResponsible(d: Pick<Defect, 'responsible' | 'assignedContactId'>): Responsible | null {
  if (d.responsible === 'team' || d.responsible === 'trade' || d.responsible === 'client') return d.responsible;
  return d.assignedContactId ? 'trade' : null;
}

/** The client always sees a defect they reported or are fixing. */
export function clientVisibilityForced(d: Pick<Defect, 'raisedByClient' | 'responsible' | 'assignedContactId'>): boolean {
  return !!d.raisedByClient || effectiveResponsible(d) === 'client';
}

/** "Smith Plumbing", "Our team · Sam", "Client" — or '' when not set. */
export function responsibleText(
  d: Pick<Defect, 'responsible' | 'assignedContactId' | 'assignedContactName' | 'responsibleUserName'>,
): string {
  const r = effectiveResponsible(d);
  if (r === 'trade') return d.assignedContactName || 'Trade (not picked)';
  if (r === 'team') return d.responsibleUserName ? `Our team · ${d.responsibleUserName}` : 'Our team';
  if (r === 'client') return 'Client';
  return '';
}

export interface SendToTradeResult {
  contactName: string;
  sent: number;
  emailed: boolean;
  emailError: string | null;
  defect?: DefectDetail;
}

/** POST /api/defects/:id/send-to-trade — moves open → sent, optional email now. */
export async function sendDefectToTrade(
  defectId: string,
  body: { contactId?: string; emailNow: boolean },
): Promise<SendToTradeResult> {
  const res = await apiRequest(`/api/defects/${defectId}/send-to-trade`, 'POST', body);
  return (await res.json()) as SendToTradeResult;
}

/** "Sent 12 Nov · Viewed 13 Nov · Fixed by trade 14 Nov" — or null if never sent. */
export function tradeStatusLine(d: Pick<Defect, 'sentToTradeAt' | 'tradeViewedAt' | 'tradeMarkedFixedAt'>): string | null {
  if (!d.sentToTradeAt) return null;
  const f = (v: string) => new Date(v).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
  return [
    `Sent ${f(d.sentToTradeAt)}`,
    d.tradeViewedAt ? `Viewed ${f(d.tradeViewedAt)}` : 'Not viewed yet',
    d.tradeMarkedFixedAt ? `Fixed by trade ${f(d.tradeMarkedFixedAt)}` : null,
  ].filter(Boolean).join(' · ');
}

// ── @mentions in comments ─────────────────────────────────────────────────

/** The "@partial" being typed at the end of the text, or null. */
export function activeMentionQuery(text: string): string | null {
  const m = /(?:^|\s)@([^\s@]{0,30})$/.exec(text);
  return m ? m[1] : null;
}

/** Team users matching the partial name (first 6). */
export function mentionSuggestions(users: TeamUser[], query: string): TeamUser[] {
  const q = query.trim().toLowerCase();
  return users
    .filter((u) => !q || userName(u).toLowerCase().split(/\s+/).some((part) => part.startsWith(q)) || userName(u).toLowerCase().startsWith(q))
    .slice(0, 6);
}

/** Replace the trailing "@partial" with "@Full Name ". */
export function insertMention(text: string, user: TeamUser): string {
  return text.replace(/(^|\s)@([^\s@]{0,30})$/, (_m, pre) => `${pre}@${userName(user)} `);
}

/** Ids of picked users whose "@Name" is still in the text when it's sent. */
export function mentionIdsInText(text: string, picked: TeamUser[]): string[] {
  const ids = new Set<string>();
  for (const u of picked) if (text.includes(`@${userName(u)}`)) ids.add(u.id);
  return Array.from(ids);
}

/** Defect stage → status dot (list rows, detail). The word comes from STAGE_LABEL. */
export const DEFECT_DOT: Record<DefectStage, DotStatus> = {
  open: 'pending',
  sent: 'sent',
  accepted: 'sent',
  fixed: 'inProgress',
  closed: 'done',
  rejected: 'rejected',
};

// ── Group by / sort (mirror of shared/defectGrouping.ts — keep in step) ───

export type DefectGroupBy = 'stage' | 'location' | 'responsible' | 'trade' | 'owner' | 'priority';
export const GROUP_BYS: DefectGroupBy[] = ['stage', 'location', 'responsible', 'trade', 'owner', 'priority'];
export const GROUP_BY_LABEL: Record<DefectGroupBy, string> = {
  stage: 'Stage',
  location: 'Room',
  responsible: 'Fixing it',
  trade: 'Trade type',
  owner: 'Checked by',
  priority: 'Priority',
};

export type DefectSort = 'due' | 'priority' | 'age' | 'ref';
export const SORTS: DefectSort[] = ['due', 'priority', 'age', 'ref'];
export const SORT_LABEL: Record<DefectSort, string> = {
  due: 'Due date',
  priority: 'Priority',
  age: 'Oldest first',
  ref: 'D-number',
};

export const NO_GROUP = 'none';
const CONTACT = 'c:';
const TYPED_LOCATION = 't:';
const PRIORITY_ORDER = ['urgent', 'high', 'medium', 'low'];

export interface DefectSection {
  key: string;
  label: string;
  /** Stage sections only. */
  stage?: DefectStage;
  /** Room sections with a real location — capture can start there. */
  locationId: string | null;
  data: Defect[];
  overdue: number;
}

/** The top-level area ("Level 1") a location sits in; walks up parents, cycle-safe. */
export function topLocation(id: string | null | undefined, locations: ProjectLocation[]): ProjectLocation | null {
  if (!id) return null;
  const byId = new Map(locations.map((l) => [l.id, l]));
  let cur = byId.get(id);
  if (!cur) return null;
  const seen = new Set<string>();
  while (cur.parentId && byId.has(cur.parentId) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parentId)!;
  }
  return cur;
}

interface GroupCtx {
  locations: ProjectLocation[];
  tradeNames: Record<string, string>;
}

function groupOf(d: Defect, by: DefectGroupBy, ctx: GroupCtx): { key: string; label: string } {
  switch (by) {
    case 'stage': {
      const s = (STAGE_ORDER.includes(d.stage) ? d.stage : 'open') as DefectStage;
      return { key: s, label: STAGE_LABEL[s] };
    }
    case 'priority':
      return d.priority
        ? { key: d.priority, label: d.priority.charAt(0).toUpperCase() + d.priority.slice(1) }
        : { key: NO_GROUP, label: 'No priority' };
    case 'trade':
      return d.trade ? { key: d.trade, label: ctx.tradeNames[d.trade] ?? d.trade } : { key: NO_GROUP, label: 'No trade type' };
    case 'owner':
      return d.ownerUserId
        ? { key: d.ownerUserId, label: d.ownerName || 'Former team member' }
        : { key: NO_GROUP, label: 'No one yet' };
    case 'location': {
      const top = topLocation(d.locationId, ctx.locations);
      if (top) return { key: top.id, label: top.name };
      if (d.locationId) return { key: d.locationId, label: d.location?.trim() || 'Room' };
      const typed = d.location?.trim();
      return typed ? { key: `${TYPED_LOCATION}${typed.toLowerCase()}`, label: typed } : { key: NO_GROUP, label: 'No room' };
    }
    case 'responsible': {
      const r = effectiveResponsible(d);
      if (r === 'trade') {
        return d.assignedContactId
          ? { key: `${CONTACT}${d.assignedContactId}`, label: d.assignedContactName || 'Trade' }
          : { key: 'trade', label: 'Trade (not picked)' };
      }
      if (r === 'team') return { key: 'team', label: 'Our team' };
      if (r === 'client') return { key: 'client', label: 'Client' };
      return { key: NO_GROUP, label: 'Not set' };
    }
  }
}

function sectionRank(by: DefectGroupBy, key: string): number {
  if (by === 'stage') return STAGE_ORDER.indexOf(key as DefectStage);
  if (by === 'priority') {
    const i = PRIORITY_ORDER.indexOf(key);
    return key === NO_GROUP ? 99 : i === -1 ? 50 : i;
  }
  if (by === 'responsible') {
    // Not set, Our team, trades A–Z, Trade (not picked), Client.
    return key === NO_GROUP ? 0 : key === 'team' ? 1 : key.startsWith(CONTACT) ? 2 : key === 'trade' ? 3 : 4;
  }
  // Rooms / trade types / checkers: A–Z, with "nothing set" last.
  return key === NO_GROUP ? 1 : 0;
}

const dueValue = (d: Defect) => (d.dueDate ? Date.parse(d.dueDate) : Number.POSITIVE_INFINITY);
const priorityValue = (d: Defect) => {
  const i = PRIORITY_ORDER.indexOf(d.priority ?? '');
  return i === -1 ? 99 : i;
};
const byRef = (a: Defect, b: Defect) => (a.number ?? 0) - (b.number ?? 0);
const SORT_CMP: Record<DefectSort, (a: Defect, b: Defect) => number> = {
  due: (a, b) => dueValue(a) - dueValue(b) || byRef(a, b),
  priority: (a, b) => priorityValue(a) - priorityValue(b) || dueValue(a) - dueValue(b) || byRef(a, b),
  age: (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || byRef(a, b),
  ref: byRef,
};

/** Sections for the phone list, each sorted, with its overdue count. */
export function groupDefectsForList(items: Defect[], by: DefectGroupBy, sort: DefectSort, ctx: GroupCtx): DefectSection[] {
  const map = new Map<string, DefectSection>();
  for (const d of items) {
    const g = groupOf(d, by, ctx);
    let sec = map.get(g.key);
    if (!sec) {
      const isRoom = by === 'location' && g.key !== NO_GROUP && !g.key.startsWith(TYPED_LOCATION);
      sec = {
        key: g.key,
        label: g.label,
        stage: by === 'stage' ? (g.key as DefectStage) : undefined,
        locationId: isRoom ? g.key : null,
        data: [],
        overdue: 0,
      };
      map.set(g.key, sec);
    }
    sec.data.push(d);
    if (d.overdue && d.stage !== 'closed') sec.overdue++;
  }
  return Array.from(map.values())
    .map((s) => ({ ...s, data: [...s.data].sort(SORT_CMP[sort]) }))
    .sort(
      (a, b) =>
        sectionRank(by, a.key) - sectionRank(by, b.key) || a.label.localeCompare(b.label, undefined, { numeric: true }),
    );
}
