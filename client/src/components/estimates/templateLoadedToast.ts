export interface TakeoffLoadSummary {
  linked: number;
  waiting: number;
  waitingFor: string[];
  ambiguous: string[];
}

/**
 * What loading a template did with its take-off quantities. Silent about the
 * take-off when the template had none; otherwise says how many lines took
 * their quantity from the plan, and what the rest need.
 */
export function templateLoadedToast(takeoff?: TakeoffLoadSummary) {
  const title = "Template loaded";
  if (!takeoff || takeoff.linked + takeoff.waiting === 0) {
    return { title, description: "Groups and items have been imported from the template." };
  }
  const { linked, waiting, waitingFor, ambiguous } = takeoff;
  const out = [`${linked} ${linked === 1 ? "line" : "lines"} linked to the take-off${waiting ? ` · ${waiting} not linked yet` : ""}.`];
  if (waitingFor.length) {
    out.push(`Waiting to be measured: ${waitingFor.slice(0, 4).join(", ")}${waitingFor.length > 4 ? "…" : ""}.`);
  }
  if (ambiguous.length) {
    out.push(`More than one take-off item is called ${ambiguous.map((n) => `"${n}"`).join(", ")} — pick the right one on those lines.`);
  }
  return { title, description: out.join(" ") };
}
