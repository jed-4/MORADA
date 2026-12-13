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
  if (lower.startsWith("on-site") || lower.startsWith("on site") || lower === "site") return "onsite";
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
