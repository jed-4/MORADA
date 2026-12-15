/**
 * The starting Details (E-Notes) checklist and Labour categories a company
 * gets. These used to be hard-coded in server/storage.ts and seeded on the
 * first GET of an estimate's Details or a project's Labour. They now live in
 * each company's "Default" template sets (migration 0178), editable under
 * Settings → Checklist & labour templates. This list is only used to create
 * those sets for a company that doesn't have them yet (new companies).
 */
export const DEFAULT_TEMPLATE_SET_NAME = "Default";

export const DEFAULT_ENOTE_GROUPS: { groupName: string; categories: string[] }[] = [
  { groupName: "Preliminaries", categories: ["Preliminaries", "Project Management", "Handover Inspection", "Job Specifications", "Site Supervision", "Travel & Accommodation", "Site Services", "Crane Hire", "Aluminium Scaffolding", "Edge Protection", "Set Out", "Surveyors"] },
  { groupName: "Demolition", categories: ["Demolition", "Entry", "Living", "Dining", "Kitchen", "Rumpus", "Bed 1", "Bed 2", "Bed 3", "Bed 4", "Bath 1", "Bath 2", "Ensuite", "Laundry", "Garage", "Outdoor Area"] },
  { groupName: "Site & Structure", categories: ["Work to Existing", "Excavation", "Concrete Works", "Structural Steel", "Sub-Floor", "Drainage"] },
  { groupName: "Framing & Roofing", categories: ["Framing", "L1 Floor", "L1 Frame", "L2 Floor", "L2 Frame", "Roof Framing", "Roofing", "WRB Roof & Batten", "WRB Walls & Batten"] },
  { groupName: "External", categories: ["External Linings", "Window Installation", "Eaves & Soffits", "Ventilation Detailing", "Passivhaus & Airtightness", "Brickwork", "External Cladding", "Decking & External Balustrades", "Fencing", "Driveways & Footpaths", "External Works", "Landscaping"] },
  { groupName: "Internal", categories: ["Internal Carpentry", "Internal Linings", "Insulation", "Waterproofing", "Tiling", "Painting", "Flooring"] },
  { groupName: "Fitout", categories: ["Fix Out", "Joinery", "Carpentry Fit Off", "Plumbing Fixtures", "Electrical Fitout", "Appliances"] },
  { groupName: "Services", categories: ["Plumbing Rough-In", "Electrical Rough-In", "HVAC", "Solar"] },
  { groupName: "Allowances", categories: ["General Allowances", "Provisional Sums", "Prime Cost Items", "Contingency"] },
];

export const DEFAULT_LABOUR_CATEGORIES: string[] = [
  "Preliminaries", "Project Management Off-site", "Project Management On-site",
  "Site Establishment", "Set Out", "Demolition", "Works to Existing",
  "Excavation", "Concrete Works", "Structural Steel", "Sub-Floor", "Framing",
  "L1 Floor", "L1 Frame", "L2 Floor", "L2 Frame", "Roof Framing",
  "Window Installation", "WRB Roof & Batten", "WRB Walls & Batten",
  "Ventilation Detailing", "Passivhaus & Airtightness", "Eaves & Soffits",
  "External Linings", "Internal Carpentry", "Internal Linings",
  "Fix Out", "Carpentry Fit Off", "Decking & External Balustrades",
  "Driveways & Footpaths", "Fencing", "External Works",
  "General Allowances & Handover",
];
