import { MapPin, Building2, Phone, Video, type LucideIcon } from "lucide-react";

/**
 * A meeting's location is one string on the minute. The picker writes the
 * presets in a fixed shape so the list can tell them apart without a column:
 *
 *   "On-site · 22 Boanyo Ave, Kiama"   the job's site address
 *   "Office · 4 Terralong St, Kiama"   the company's address (settings)
 *   "Phone" / "Video call"
 *   anything else                       typed, or picked from address suggestions
 */
export type LocationKind = "onsite" | "office" | "phone" | "video" | "custom" | "none";

export const ON_SITE = "On-site";
export const OFFICE = "Office";
export const PHONE = "Phone";
export const VIDEO = "Video call";

export function locationKind(value: string | null | undefined): LocationKind {
  const v = String(value ?? "").trim();
  if (!v) return "none";
  const lower = v.toLowerCase();
  if (lower.startsWith("on-site") || lower.startsWith("on site") || lower.startsWith("onsite") || lower === "site") return "onsite";
  if (lower.startsWith("office")) return "office";
  if (lower === "phone" || lower.startsWith("phone ")) return "phone";
  if (/^(video|zoom|teams|google meet|meet)\b/.test(lower) || /zoom\.us|teams\.microsoft|meet\.google/.test(lower)) return "video";
  return "custom";
}

export function locationIcon(kind: LocationKind): LucideIcon {
  switch (kind) {
    case "office": return Building2;
    case "phone": return Phone;
    case "video": return Video;
    default: return MapPin;
  }
}

/** The short label the list shows: "On site", "Office", "Phone", or the text itself. */
export function locationShort(value: string | null | undefined): string {
  const kind = locationKind(value);
  if (kind === "onsite") return "On site";
  if (kind === "office") return "Office";
  if (kind === "phone") return "Phone";
  if (kind === "video") return "Video";
  return String(value ?? "").trim();
}

/** "On-site · 22 Boanyo" — the first part of the address is enough to read. */
export function presetValue(prefix: string, address: string | null | undefined): string {
  const a = String(address ?? "").trim();
  return a ? `${prefix} · ${a}` : prefix;
}

/** "41 Boanyo Ave, Kiama NSW" → "41 boanyo ave kiama nsw": for comparing addresses. */
function addressKey(value: string | null | undefined): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Does a typed location name the job's own site? Older minutes hold free text
 * — "41 Boanyo Ave", "14 Byrne" — rather than the "On-site · …" preset. If it
 * matches the start of the project's address (number and street at least),
 * it's the site.
 */
export function isProjectSite(value: string | null | undefined, projectAddress: string | null | undefined): boolean {
  const v = addressKey(value);
  const a = addressKey(projectAddress);
  if (!v || !a) return false;
  if (v === a) return true; // the project's own address, word for word
  if (!/^\d/.test(v) || v.split(" ").length < 2) return false; // "14 Byrne" yes, "Byrne" no
  return a.startsWith(v) || v.startsWith(a);
}

/**
 * A minute's location as the list and the picker read it, mapping older
 * free-text values onto the presets: "Onsite" or the project's own address →
 * On site; office / phone / video words → those; anything else stays as typed.
 */
export function resolveLocation(
  value: string | null | undefined,
  projectAddress?: string | null,
): { kind: LocationKind; short: string; value: string } {
  const raw = String(value ?? "").trim();
  if (!raw) return { kind: "none", short: "", value: "" };
  const kind = locationKind(raw);
  if (kind === "custom" && isProjectSite(raw, projectAddress)) {
    return { kind: "onsite", short: "On site", value: presetValue(ON_SITE, projectAddress) };
  }
  if (kind === "onsite" && !raw.includes("·") && projectAddress) {
    return { kind, short: "On site", value: presetValue(ON_SITE, projectAddress) };
  }
  return { kind, short: locationShort(raw), value: raw };
}
