/**
 * The Knowledge Base's own blocks: the details strip, callout, file and record
 * link. The markup is shared with shared/knowledgeTemplates.ts and read by the
 * server (file names for search, page links with no title in them), so change
 * them together.
 *
 * Drawn with plain DOM, not React node views: those render with flushSync and
 * log an error each time a page's content is loaded.
 */
import { Node, mergeAttributes } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { fileSize } from "./knowledge";

const FILE_URL = /^\/api\/knowledge\/files\/[0-9a-f-]{36}$/i;
/** Links to records stay inside Morada. */
const INSIDE = /^\/(?![/\\])/;

export const DetailLabel = Node.create({
  name: "kbDetailLabel", content: "text*", marks: "", defining: true, isolating: true,
  parseHTML: () => [{ tag: "dt" }],
  renderHTML: () => ["dt", 0],
});
export const DetailValue = Node.create({
  name: "kbDetailValue", content: "inline*", defining: true, isolating: true,
  parseHTML: () => [{ tag: "dd" }],
  renderHTML: () => ["dd", 0],
});
export const Detail = Node.create({
  name: "kbDetail", content: "kbDetailLabel kbDetailValue",
  parseHTML: () => [{ tag: 'div[data-type="kb-detail"]' }],
  renderHTML: () => ["div", { "data-type": "kb-detail" }, 0],
});
export const Details_ = Node.create({
  name: "kbDetails", group: "block", content: "kbDetail+", defining: true, isolating: true,
  parseHTML: () => [{ tag: 'dl[data-type="kb-details"]' }],
  renderHTML: () => ["dl", { "data-type": "kb-details" }, 0],
  addKeyboardShortcuts() {
    /** Tab goes label → value → next label; past the end adds another pair. */
    const step = (dir: 1 | -1) => () => {
      const { state, view } = this.editor;
      const { $from } = state.selection;
      let depth = $from.depth;
      while (depth > 0 && $from.node(depth).type.name !== "kbDetails") depth--;
      if (!depth) return false;
      const from = $from.before(depth);
      const cells: number[] = [];
      $from.node(depth).descendants((n, pos) => {
        if (n.type.name === "kbDetailLabel" || n.type.name === "kbDetailValue") cells.push(from + 1 + pos + 1);
      });
      const here = cells.filter((c) => c <= $from.pos).length - 1;
      const next = cells[here + dir];
      if (next !== undefined) return this.editor.commands.setTextSelection(next);
      if (dir < 0) return false;
      const end = $from.after(depth) - 1;
      view.dispatch(state.tr.insert(end, state.schema.nodes.kbDetail.createAndFill()!));
      return this.editor.commands.setTextSelection(end + 2);
    };
    return { Tab: step(1), "Shift-Tab": step(-1), Enter: step(1) };
  },
});

export const Callout = Node.create({
  name: "kbCallout", group: "block", content: "block+", defining: true,
  addAttributes: () => ({
    tone: {
      default: "warning",
      parseHTML: (el) => (el.getAttribute("data-tone") === "info" ? "info" : "warning"),
      renderHTML: (a) => ({ "data-tone": a.tone }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-type="kb-callout"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-type": "kb-callout" }), 0],
});

const el = (tag: string, className = "", text = "") => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const dataAttr = (name: string, fallback: string | null = null) => ({
  default: fallback,
  parseHTML: (e: HTMLElement) => e.getAttribute(`data-${name}`),
  renderHTML: (a: Record<string, any>) => (a[name] === null || a[name] === "" ? {} : { [`data-${name}`]: String(a[name]) }),
});

/** A PDF shows in the page (a phone opens it instead); anything else is a card to open. */
export const FileBlock = Node.create({
  name: "kbFile", group: "block", atom: true, draggable: true,
  addAttributes: () => ({ src: dataAttr("src"), name: dataAttr("name", "File"), size: dataAttr("size"), mime: dataAttr("mime") }),
  parseHTML: () => [{ tag: 'div[data-type="kb-file"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-type": "kb-file" })],
  addNodeView() {
    return ({ node }) => {
      const { src, name, size, mime } = node.attrs as { src: string | null; name: string; size: string | null; mime: string | null };
      const url = src && FILE_URL.test(src) ? src : null;
      const pdf = mime === "application/pdf" || /\.pdf$/i.test(name);
      const dom = el("div", "overflow-hidden rounded-lg border border-[var(--kb-line)] bg-card");
      dom.contentEditable = "false";
      dom.dataset.testid = "knowledge-file";
      const card = el(url ? "a" : "div", "!flex min-h-[52px] items-center gap-3 px-3.5 py-2 !no-underline !text-foreground") as HTMLAnchorElement;
      if (url) { card.href = url; card.target = "_blank"; card.rel = "noopener"; }
      card.append(el("span", "flex-shrink-0 rounded bg-[var(--kb-chip)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-muted-foreground", name.split(".").pop()?.slice(0, 4) || "file"));
      const words = el("span", "min-w-0 flex-1");
      const meta = [pdf ? "Open PDF" : "Open file", size && fileSize(Number(size))].filter(Boolean).join(" · ");
      words.append(el("span", "block truncate text-[13px] font-semibold", name), el("span", "block text-xs text-muted-foreground", url ? meta : "This file isn't available"));
      card.append(words);
      dom.append(card);
      if (url && pdf && window.matchMedia("(min-width: 768px)").matches) {
        const frame = document.createElement("iframe");
        frame.src = url;
        frame.title = name;
        frame.loading = "lazy";
        frame.className = "block h-[480px] w-full border-0 border-t border-[var(--kb-line)]";
        dom.append(frame);
      }
      return { dom };
    };
  },
});

export interface LinkContext {
  /** The page as this reader sees it, or undefined when they can't. */
  page: (id: string) => { title: string; icon: string | null } | undefined;
  open: (href: string) => void;
  /** Runs when the list of pages changes. Returns how to stop. */
  watch: (redraw: () => void) => () => void;
}

/**
 * A link to a Morada record. For a Knowledge Base page the title is never
 * saved here: it is looked up in the reader's own list, so a page they can't
 * see is "Page unavailable" and nothing more.
 */
export const RecordLink = Node.create<{ context: LinkContext | null }>({
  name: "kbLink", group: "inline", inline: true, atom: true,
  addOptions: () => ({ context: null }),
  addAttributes: () => ({ kind: dataAttr("kind", "page"), id: dataAttr("id"), label: dataAttr("label"), href: dataAttr("href") }),
  parseHTML: () => [{ tag: 'span[data-type="kb-link"]' }],
  renderHTML: ({ HTMLAttributes, node }) =>
    ["span", mergeAttributes(HTMLAttributes, { "data-type": "kb-link" }), node.attrs.kind === "page" ? "" : node.attrs.label ?? ""],
  renderText: ({ node }) => (node.attrs.kind === "page" ? "" : node.attrs.label ?? ""),
  addNodeView() {
    const context = this.options.context;
    return ({ node }) => {
      const { kind, id, label, href } = node.attrs as { kind: string; id: string | null; label: string | null; href: string | null };
      const dom = el("a") as HTMLAnchorElement;
      const draw = () => {
        const page = kind === "page" ? (id ? context?.page(id) : undefined) : null;
        const to = kind === "page" ? (page ? `/business/knowledge/${id}` : null) : href && INSIDE.test(href) ? href : null;
        dom.className = `rounded px-1 py-0.5 text-[0.95em] font-medium ${to ? "bg-[var(--kb-soft)] !no-underline" : "bg-[var(--kb-chip)] !text-muted-foreground !no-underline"}`;
        dom.textContent = kind === "page" ? (page ? `${page.icon ?? "↗"} ${page.title}` : "Page unavailable") : `↗ ${label ?? "Record"}`;
        if (to) dom.href = to; else dom.removeAttribute("href");
      };
      draw();
      dom.addEventListener("click", (e) => {
        const to = dom.getAttribute("href");
        if (!to || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        context?.open(to);
      });
      const stop = context?.watch(draw);
      return { dom, destroy: () => stop?.() };
    };
  },
});

/** Grey words on the empty line the cursor is on. */
export const Hint = Node.create<{ text: string }>({
  name: "kbHint",
  addOptions: () => ({ text: "" }),
  addProseMirrorPlugins() {
    const { editor, options } = this;
    return [new Plugin({
      props: {
        decorations: ({ doc, selection }) => {
          if (!editor.isEditable || !selection.empty) return null;
          const { $from } = selection;
          if ($from.parent.type.name !== "paragraph" || $from.parent.content.size > 0 || $from.depth < 1) return null;
          return DecorationSet.create(doc, [Decoration.node($from.before(), $from.after(), { class: "is-empty", "data-placeholder": options.text })]);
        },
      },
    })];
  },
});
