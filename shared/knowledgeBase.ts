import { decodeEntities, htmlToPlainText } from "./notePreview";

/**
 * Knowledge Base rules shared by the server and the browser: who counts as
 * Office or Site leads, what an audience means, what search finds. Pure, so
 * the tests need no database.
 */

export type KnowledgeAction = "view" | "add" | "edit" | "delete" | "manage_templates" | "manage_visibility";
export const KNOWLEDGE_ACTIONS: KnowledgeAction[] = ["view", "add", "edit", "delete", "manage_templates", "manage_visibility"];
export const KNOWLEDGE_KEY = "business.knowledge";
/** Days a deleted page stays in the Trash. */
export const TRASH_DAYS = 30;

export type AudienceKind = "site_office" | "office" | "custom";
export const AUDIENCE_LABEL: Record<"all" | AudienceKind, string> = {
  all: "All staff",
  site_office: "Site leads + office",
  office: "Office only",
  custom: "Custom roles",
};

/** null = all staff; a list = only those roles; [] = admins only. */
export type Audience = string[] | null;
export interface RoleGroups { office: string[]; siteLeads: string[] }

// ── Roles ───────────────────────────────────────────────────────────────────

type NamedRole = { id: string; name: string; userCategory?: string | null };

export const isAiRole = (name: string) => /\b(ai|bot)\b/i.test(name);

/** A starting answer from the role's name. Admins change it in the app. */
export function roleGroup(name: string): "office" | "site" | null {
  if (isAiRole(name)) return null;
  if (/\b(site|superv\w*|foreman|foreperson|leading hand)\b/i.test(name)) return "site";
  if (/\b(office|admin\w*|owner|director|manager|management|accounts?|accountant|bookkeeper|estimat\w*|design\w*|contracts?|finance)\b/i.test(name)) return "office";
  return null;
}

export function guessRoleGroups(roles: NamedRole[]): RoleGroups {
  const team = roles.filter((r) => (r.userCategory || "team") === "team");
  return {
    office: team.filter((r) => roleGroup(r.name) === "office").map((r) => r.id),
    siteLeads: team.filter((r) => roleGroup(r.name) === "site").map((r) => r.id),
  };
}

/** What a role may do in the Knowledge Base until an admin changes it. */
export function defaultKnowledgeActions(roleName: string): KnowledgeAction[] {
  const group = roleGroup(roleName);
  if (group === "office") return ["view", "add", "edit", "manage_templates"];
  if (group === "site") return ["view", "add", "edit"];
  return ["view"];
}

// ── Audience ────────────────────────────────────────────────────────────────

/** The roles one setting lets in, before anything above the page narrows it. */
export function rolesFor(kind: string | null | undefined, viewRoleIds: string[] | null | undefined, groups: RoleGroups): Audience {
  if (kind === "office") return groups.office;
  if (kind === "site_office") return Array.from(new Set([...groups.siteLeads, ...groups.office]));
  // A list with no kind is a page limited before the presets existed.
  if (kind === "custom" || viewRoleIds) return viewRoleIds ?? [];
  return null;
}

export function intersect(a: Audience, b: Audience): Audience {
  if (a === null) return b;
  if (b === null) return a;
  return a.filter((r) => b.includes(r));
}

/** True when `after` lets in anyone `before` kept out. */
export function widens(before: Audience, after: Audience): boolean {
  if (before === null) return false;
  if (after === null) return true;
  return after.some((r) => !before.includes(r));
}

const sameRoles = (a: string[], b: string[]) => a.length === b.length && a.every((r) => b.includes(r));

/** Which preset an effective audience amounts to. */
export function audienceKind(a: Audience, groups: RoleGroups): "all" | AudienceKind {
  if (a === null) return "all";
  if (a.length && sameRoles(a, rolesFor("site_office", null, groups)!)) return "site_office";
  if (a.length && sameRoles(a, groups.office)) return "office";
  return "custom";
}

// ── What a page's HTML holds ────────────────────────────────────────────────

/**
 * A link to another Knowledge Base page keeps only the page's id. Its title is
 * looked up when shown, so a link never tells a reader the name of a page they
 * can't see. Labels are stripped here whatever the browser sent.
 */
export function stripPageLinkLabels(html: string): string {
  return html.replace(/<span\b[^>]*>[\s\S]*?<\/span>/gi, (whole) => {
    const tag = whole.slice(0, whole.indexOf(">") + 1);
    if (!/data-type="kb-link"/.test(tag) || !/data-kind="page"/.test(tag)) return whole;
    return `${tag.replace(/\sdata-label="[^"]*"/g, "")}</span>`;
  });
}

export function contentToText(html: string): string {
  return htmlToPlainText(html.replace(/<\/(td|th|dt|dd)>/gi, " "));
}

/** Names of the files on a page, one per line. */
export function attachmentNames(html: string): string {
  const names = Array.from(html.matchAll(/\sdata-name="([^"]*)"/g), (m) => decodeEntities(m[1]).trim()).filter(Boolean);
  return Array.from(new Set(names)).join("\n");
}

// ── Search ──────────────────────────────────────────────────────────────────

export interface SearchablePage { id: string; title: string; contentText: string; fileNames: string }
export interface Snippet { text: string; hit: boolean }
export interface KnowledgeHit {
  id: string;
  match: "title" | "body" | "file";
  title: Snippet[];
  snippet: Snippet[];
}
export interface KnowledgeResults { hits: KnowledgeHit[]; didYouMean: string | null }

// Built from a string: the TS target refuses the "u" flag on a literal.
const WORD = new RegExp("[\\p{L}\\p{N}]+", "gu");
const words = (s: string): string[] => s.toLowerCase().match(WORD) ?? [];

/** Letters to add, drop, change or swap to turn `a` into `b`; gives up past `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Splits `text` around every place a term appears. */
export function highlight(text: string, terms: string[]): Snippet[] {
  const usable = terms.filter(Boolean).sort((a, b) => b.length - a.length);
  if (!usable.length) return [{ text, hit: false }];
  const re = new RegExp(`(${usable.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) => ({ text: part, hit: i % 2 === 1 })).filter((p) => p.text);
}

/** ~180 characters around the first match. */
function around(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((t) => { const i = lower.indexOf(t); return i < 0 ? Infinity : i; }));
  if (!Number.isFinite(at)) return text.length > 180 ? `${text.slice(0, 180).trimEnd()}…` : text;
  let start = Math.max(0, at - 60);
  if (start > 0) start = text.indexOf(" ", start) + 1 || start;
  if (start > at) start = at;
  const end = Math.min(text.length, start + 180);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

function find(pages: SearchablePage[], terms: string[], phrase: string): KnowledgeHit[] {
  const scored = pages.flatMap((p) => {
    const title = p.title.toLowerCase();
    const body = p.contentText.toLowerCase();
    const files = p.fileNames.toLowerCase();
    if (!terms.every((t) => title.includes(t) || body.includes(t) || files.includes(t))) return [];
    const inTitle = terms.filter((t) => title.includes(t)).length;
    const inFiles = terms.filter((t) => files.includes(t)).length;
    const inBody = terms.filter((t) => body.includes(t)).length;
    const match: KnowledgeHit["match"] =
      inTitle === terms.length ? "title" : inFiles > inBody ? "file" : "body";
    const fileLine = p.fileNames.split("\n").find((l) => terms.some((t) => l.toLowerCase().includes(t))) ?? "";
    const score = inTitle * 10 + inFiles * 4 + inBody * 2 + (title.includes(phrase) ? 20 : 0) + (body.includes(phrase) ? 6 : 0);
    return [{
      score,
      hit: {
        id: p.id,
        match,
        title: highlight(p.title, terms),
        snippet: highlight(match === "file" ? fileLine : around(p.contentText, terms), terms),
      },
    }];
  });
  return scored.sort((a, b) => b.score - a.score).map((s) => s.hit);
}

/**
 * Searches the pages it is given: pass ONLY pages the reader can see, since
 * "Did you mean" suggests words out of them. Every word must appear somewhere
 * on the page. When nothing matches, each unknown word is swapped for the
 * closest word the pages do use.
 */
export function searchPages(pages: SearchablePage[], query: string): KnowledgeResults {
  const terms = words(query);
  if (!terms.length) return { hits: [], didYouMean: null };
  const phrase = query.trim().toLowerCase();
  const hits = find(pages, terms, phrase);
  if (hits.length) return { hits, didYouMean: null };

  const counts = new Map<string, number>();
  for (const p of pages) for (const w of words(`${p.title} ${p.contentText} ${p.fileNames}`)) counts.set(w, (counts.get(w) ?? 0) + 1);
  const vocabulary = Array.from(counts.keys());
  const corrected = terms.map((t) => {
    if (vocabulary.some((w) => w.includes(t))) return t;
    if (t.length < 3) return t;
    const max = t.length <= 4 ? 1 : 2;
    let best = t;
    let bestScore = max + 1;
    for (const w of vocabulary) {
      const d = editDistance(t, w, max);
      if (d < bestScore || (d === bestScore && d <= max && counts.get(w)! > (counts.get(best) ?? 0))) { best = w; bestScore = d; }
    }
    return best;
  });
  const suggestion = corrected.join(" ");
  if (suggestion === terms.join(" ")) return { hits: [], didYouMean: null };
  const better = find(pages, corrected, suggestion);
  return better.length ? { hits: better, didYouMean: suggestion } : { hits: [], didYouMean: null };
}
