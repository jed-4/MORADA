import { URL_PATTERN } from "@shared/minuteDisplay";

/**
 * Wraps bare URLs in the notes' HTML in <a> tags, so "Source: Granola notes
 * https://…" opens instead of sitting there as text. Text already inside a
 * link is left alone. The editor's own link mark (StarterKit) keeps them as
 * links, and autolinks anything typed from here on.
 */
export function linkifyHtml(html: string): string {
  if (!html || typeof window === "undefined" || !/https?:\/\//i.test(html)) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const targets: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (t.parentElement?.closest("a, code, pre")) continue;
    URL_PATTERN.lastIndex = 0;
    if (URL_PATTERN.test(t.data)) targets.push(t);
  }
  if (!targets.length) return html;
  for (const t of targets) {
    const frag = doc.createDocumentFragment();
    let last = 0;
    URL_PATTERN.lastIndex = 0;
    for (let m = URL_PATTERN.exec(t.data); m; m = URL_PATTERN.exec(t.data)) {
      if (m.index > last) frag.appendChild(doc.createTextNode(t.data.slice(last, m.index)));
      const a = doc.createElement("a");
      a.href = m[0];
      a.target = "_blank";
      a.rel = "noopener noreferrer nofollow";
      a.textContent = m[0];
      frag.appendChild(a);
      last = m.index + m[0].length;
    }
    if (last < t.data.length) frag.appendChild(doc.createTextNode(t.data.slice(last)));
    t.replaceWith(frag);
  }
  return doc.body.innerHTML;
}
