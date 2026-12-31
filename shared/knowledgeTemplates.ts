/**
 * The built-in page templates: headings and placeholders only, no company
 * content. A company's own templates are rows in knowledge_templates.
 */
export interface BuiltInTemplate {
  id: string;
  name: string;
  description: string;
  icon: string;
  contentHtml: string;
}

const details = (...labels: string[]) =>
  `<dl data-type="kb-details">${labels.map((l) => `<div data-type="kb-detail"><dt>${l}</dt><dd></dd></div>`).join("")}</dl>`;
const checks = (...items: string[]) =>
  `<ul data-type="taskList">${items.map((i) => `<li data-type="taskItem" data-checked="false"><p>${i}</p></li>`).join("")}</ul>`;
const table = (head: string[], rows = 2) =>
  `<table><tbody><tr>${head.map((h) => `<th><p>${h}</p></th>`).join("")}</tr>${
    Array.from({ length: rows }, () => `<tr>${head.map(() => "<td><p></p></td>").join("")}</tr>`).join("")
  }</tbody></table>`;
const callout = (text: string, tone = "warning") => `<div data-type="kb-callout" data-tone="${tone}"><p>${text}</p></div>`;
const bullets = (...items: string[]) => `<ul>${items.map((i) => `<li><p>${i}</p></li>`).join("")}</ul>`;
const steps = (...items: string[]) => `<ol>${items.map((i) => `<li><p>${i}</p></li>`).join("")}</ol>`;
const h = (text: string) => `<h2>${text}</h2>`;
const p = (text = "") => `<p>${text}</p>`;

export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
  { id: "blank", name: "Blank page", description: "Start from scratch", icon: "📄", contentHtml: "" },
  {
    id: "vehicle", name: "Vehicle", description: "Rego, service, pre-start & faults", icon: "🚚",
    contentHtml:
      details("Rego", "Rego expiry", "Insurance", "Next service") +
      h("Servicing") + p("Who services it, how often, and where the logbook is kept.") +
      h("Pre-start checklist") +
      checks("Tyres and wheel nuts", "Oil, coolant and washer fluid", "Lights, indicators and brake lights", "Load secured") +
      h("Manuals") + p("Type / and choose File / PDF to add the owner's manual.") +
      h("Contacts") + bullets("Mechanic:", "Roadside assistance:", "Insurer:") +
      h("Faults log") + table(["Date", "Fault", "Reported by", "Fixed"]),
  },
  {
    id: "equipment", name: "Equipment", description: "Manual, service & hire contact", icon: "🛠️",
    contentHtml:
      details("Make / model", "Serial number", "Where it's kept", "Next service") +
      h("How to use it") + steps("Before you start", "Using it", "Packing it away") +
      callout("Safety: note the PPE needed and anything that can hurt someone.") +
      h("Manual") + p("Type / and choose File / PDF to add the manual.") +
      h("Servicing") + table(["Date", "Work done", "Done by"]) +
      h("Contacts") + bullets("Hire or supplier:", "Repairs:"),
  },
  {
    id: "swms", name: "SWMS / Procedure", description: "Hazards, controls & sign-off", icon: "🦺",
    contentHtml:
      details("Applies to", "Prepared by", "Review date") +
      callout("Stop work if conditions change or a control can't be put in place.") +
      h("Scope of work") + p("What the job covers and where.") +
      h("PPE and equipment") + checks("Hard hat", "Safety glasses", "Boots") +
      h("Hazards and controls") + table(["Step", "Hazard", "Risk", "Control"], 3) +
      h("Emergency plan") + bullets("First aid:", "Nearest hospital:", "Emergency contact:") +
      h("Sign-off") + table(["Name", "Company", "Date"], 3),
  },
  {
    id: "how-to", name: "How-to guide", description: "Step-by-step site or office guide", icon: "📘",
    contentHtml:
      p("One line on what this is for and when to use it.") +
      h("What you need") + bullets("Item", "Item") +
      h("Steps") + steps("First step", "Second step", "Third step") +
      callout("Tip: add the thing people usually get wrong.", "info") +
      h("If something goes wrong") + p("Who to call and what to try first."),
  },
  {
    id: "policy", name: "Policy", description: "Company rule & review date", icon: "📋",
    contentHtml:
      details("Applies to", "Owner", "Review date") +
      h("Purpose") + p("Why this policy exists.") +
      h("The policy") + bullets("Rule", "Rule") +
      h("Responsibilities") + p("Who does what.") +
      h("Questions") + p("Who to ask."),
  },
];
