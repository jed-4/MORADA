import type { Server, Socket } from "socket.io";
import { storage } from "./storage";
import { userHasPermission } from "./middleware/auth";
import { KNOWLEDGE_KEY } from "@shared/knowledgeBase";

/**
 * Live updates for the Knowledge Base.
 *
 * Nothing here may reveal a hidden page. A change to the tree reaches the
 * company as a bare "something changed" with no id or title, and everyone
 * refetches what they may see. News about one page goes only to its room,
 * which a socket joins after the same visibility check as the page itself.
 */

const room = (pageId: string) => `knowledge:${pageId}`;

let server: Server | null = null;
/** pageId -> (socketId -> who has it open for editing) */
const editing = new Map<string, Map<string, { userId: string; name: string }>>();

function announceEditors(pageId: string) {
  const editors = Array.from(new Map(Array.from(editing.get(pageId)?.values() ?? []).map((e) => [e.userId, e])).values());
  server?.to(room(pageId)).emit("knowledge:editors", { pageId, editors });
}

function stopEditing(pageId: string, socketId: string) {
  const here = editing.get(pageId);
  if (!here?.delete(socketId)) return;
  if (here.size === 0) editing.delete(pageId);
  announceEditors(pageId);
}

export function attachKnowledgeSocket(io: Server, socket: Socket) {
  server = io;
  if (socket.data.isClient) return;
  let open: string | null = null;
  // Opens and closes arrive in order but the check takes a moment, so only the
  // latest one counts.
  let turn = 0;

  const close = () => {
    if (!open) return;
    stopEditing(open, socket.id);
    socket.leave(room(open));
    open = null;
  };

  socket.on("knowledge:open", async (msg: { pageId?: unknown; editing?: unknown } | null) => {
    const mine = ++turn;
    const pageId = typeof msg?.pageId === "string" ? msg.pageId : null;
    if (open && open !== pageId) close();
    if (!pageId) return;
    try {
      const user = await storage.getUser(socket.data.userId);
      if (!user?.companyId || !(await userHasPermission(user as any, KNOWLEDGE_KEY, "view"))) return;
      const { knowledgeContext } = await import("./services/knowledgeBase");
      const kb = await knowledgeContext(user);
      if (mine !== turn || !socket.connected || !kb?.see(pageId)) return;
      open = pageId;
      socket.join(room(pageId));
      if (msg?.editing && kb.can.edit) {
        if (!editing.has(pageId)) editing.set(pageId, new Map());
        editing.get(pageId)!.set(socket.id, { userId: user.id, name: user.firstName || "Someone" });
      } else {
        editing.get(pageId)?.delete(socket.id);
        if (editing.get(pageId)?.size === 0) editing.delete(pageId);
      }
      announceEditors(pageId);
    } catch {
      // Live updates are extra; the page itself still works without them.
    }
  });

  socket.on("disconnect", () => { turn++; close(); });
}

/** The list changed: added, renamed, moved, deleted, or who can see it. */
export function emitKnowledgeTree(companyId: string) {
  server?.to(`company:${companyId}`).emit("knowledge:tree");
}

/** A page's words changed. Only people with it open hear. */
export function emitKnowledgeSaved(pageId: string, byUserId: string) {
  server?.to(room(pageId)).emit("knowledge:saved", { pageId, by: byUserId });
}

/** Who can see these pages may have changed, so everyone in them is checked again. */
export function recheckKnowledgeRooms(pageIds: string[]) {
  for (const id of pageIds) {
    server?.to(room(id)).emit("knowledge:recheck", { pageId: id });
    server?.in(room(id)).socketsLeave(room(id));
    editing.delete(id);
  }
}
