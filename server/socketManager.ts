import { Server as SocketIOServer, Socket } from "socket.io";
import { Server as HttpServer } from "http";
import { storage } from "./storage";
import { mobileSessionMiddleware } from "./auth";
import type { Task } from "@shared/schema";
import { attachKnowledgeSocket } from "./knowledgeLive";

let io: SocketIOServer | null = null;

// Company-level connected user registry: companyId -> (userId -> Set<socketId>)
// Tracks all socket IDs per user so that multi-tab/multi-device sessions are handled
// correctly — a user is only considered "offline" when ALL their sockets disconnect.
const connectedByCompany = new Map<string, Map<string, Set<string>>>();

// Which conversation each socket has ON SCREEN: userId -> (socketId -> channelId).
// Being connected is not the same as reading: every socket auto-joins every
// channel room on connect, and a desktop tab left open on the dashboard used to
// count as "online", which suppressed the phone push for every new message.
// Clients report the channel they are actually looking at (and null when they
// leave it or the tab/app goes to the background) via "viewing_channel".
const viewingByUser = new Map<string, Map<string, string>>();

export function setViewing(userId: string, socketId: string, channelId: string | null) {
  if (!channelId) {
    const m = viewingByUser.get(userId);
    m?.delete(socketId);
    if (m && m.size === 0) viewingByUser.delete(userId);
    return;
  }
  if (!viewingByUser.has(userId)) viewingByUser.set(userId, new Map());
  viewingByUser.get(userId)!.set(socketId, channelId);
}

/** True when any of the user's sessions has this conversation open on screen. */
export function isUserViewingChannel(userId: string, channelId: string): boolean {
  const m = viewingByUser.get(userId);
  if (!m) return false;
  for (const ch of Array.from(m.values())) if (ch === channelId) return true;
  return false;
}

// Returns true when this socket is the user's FIRST — i.e. they just came online.
function addConnectedUser(companyId: string, userId: string, socketId: string): boolean {
  if (!connectedByCompany.has(companyId)) connectedByCompany.set(companyId, new Map());
  const users = connectedByCompany.get(companyId)!;
  if (!users.has(userId)) users.set(userId, new Set());
  const sockets = users.get(userId)!;
  const wasOffline = sockets.size === 0;
  sockets.add(socketId);
  return wasOffline;
}

// Returns true when this socket was the user's LAST — i.e. they just went offline.
function removeConnectedUser(companyId: string, userId: string, socketId: string): boolean {
  const users = connectedByCompany.get(companyId);
  if (!users) return false;
  const sockets = users.get(userId);
  if (!sockets) return false;
  sockets.delete(socketId);
  if (sockets.size === 0) {
    users.delete(userId);
    return true;
  }
  return false;
}

export function initializeSocketManager(httpServer: HttpServer, sessionMiddleware: any): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: process.env.NODE_ENV === "production" 
        ? true
        : "http://localhost:5000",
      credentials: true
    },
    path: "/socket.io/"
  });

  // Mobile clients authenticate the handshake with X-Session-ID + X-Client
  // headers instead of a cookie. Reuse the exact REST mapping (server/auth.ts
  // mobileSessionMiddleware): a valid header pair is rewritten onto the
  // connect.sid cookie before the shared session middleware runs, so the
  // socket resolves the same session as REST requests. Web clients send
  // neither header, making this a no-op for the existing cookie path.
  io.engine.use(mobileSessionMiddleware as any);
  io.engine.use(sessionMiddleware);

  io.use(async (socket: Socket, next) => {
    try {
      const req = socket.request as any;
      const session = req.session;
      
      if (!session || !session.userId) {
        return next(new Error("Authentication required - no valid session"));
      }

      // "View as client" is read-only and invisible. A socket would mark
      // channels read (mark_read), show the client as online, and — through
      // viewing_channel — suppress the real client's message pushes. Refuse
      // it; the portal still loads over HTTP, just without live updates.
      if (session.impersonation) {
        return next(new Error("Live updates are off while viewing as a client"));
      }

      const user = await storage.getUser(session.userId);
      if (!user || !user.companyId) {
        return next(new Error("User not found or has no company"));
      }
      
      socket.data.userId = user.id;
      socket.data.companyId = user.companyId;
      socket.data.isClient = user.userCategory === "client";
      
      next();
    } catch (error) {
      console.error("Socket authentication error:", error);
      next(new Error("Authentication failed"));
    }
  });

  io.on("connection", async (socket: Socket) => {
    console.log(`User connected: ${socket.data.userId}`);
    
    // The company room carries every task payload and team presence company
    // wide. A client is scoped to their own projects, so they never join it —
    // they still get their own user room and the channels they are a member of.
    if (!socket.data.isClient) {
      socket.join(`company:${socket.data.companyId}`);
    }
    socket.join(`user:${socket.data.userId}`);
    attachKnowledgeSocket(io!, socket);
    console.log(`User ${socket.data.userId} joined company room: company:${socket.data.companyId}`);
    const cameOnline = addConnectedUser(socket.data.companyId, socket.data.userId, socket.id);
    // Presence: only announce real online/offline transitions, not every extra
    // tab or device. Additive — existing clients that don't listen are unaffected.
    if (cameOnline) {
      io!.to(`company:${socket.data.companyId}`).emit("presence_changed", {
        userId: socket.data.userId,
        online: true,
      });
    }

    // Auto-join all channel rooms this user is a member of on connect so that
    // new_message events arrive even when the client is not on the Messages page.
    try {
      const userChannels = await storage.getChannels(socket.data.companyId, socket.data.userId);
      for (const ch of userChannels) {
        socket.join(`channel:${ch.id}`);
      }
    } catch {
      // Non-fatal — explicit join_channel calls are still available as fallback
    }

    // Channel room management — clients join/leave rooms so REST-posted messages
    // can be broadcast to all members of a channel in real-time.
    // Access control: verify the channel belongs to the user's company AND the
    // user is a member of the channel before allowing them into the socket room.
    socket.on("join_channel", async (channelId: string) => {
      try {
        const userId = socket.data.userId;
        const companyId = socket.data.companyId;

        const channel = await storage.getChannel(channelId, companyId);
        if (!channel) {
          socket.emit("error", { message: "Channel not found or access denied" });
          return;
        }

        const members = await storage.getChannelMembers(channelId);
        if (!members.some(m => m.userId === userId)) {
          socket.emit("error", { message: "Not a member of this channel" });
          return;
        }

        socket.join(`channel:${channelId}`);
      } catch {
        socket.emit("error", { message: "Failed to join channel" });
      }
    });

    socket.on("leave_channel", (channelId: string) => {
      socket.leave(`channel:${channelId}`);
    });

    // The conversation this socket has on screen, or null. Only a channel the
    // socket is already in (membership-checked on join) can be claimed.
    socket.on("viewing_channel", (channelId: string | null) => {
      const id = typeof channelId === "string" && socket.rooms.has(`channel:${channelId}`) ? channelId : null;
      setViewing(socket.data.userId, socket.id, id);
    });

    // Typing indicators — broadcast to everyone else in the channel room.
    // Guard: only emit if the socket is already in the channel room, which
    // can only happen after passing the membership checks in join_channel.
    // This prevents a crafted socket from spoofing typing events to channels
    // they never successfully joined (no extra DB round-trip required).
    socket.on("typing_start", (channelId: string) => {
      if (!socket.rooms.has(`channel:${channelId}`)) return;
      socket.to(`channel:${channelId}`).emit("user_typing", {
        channelId,
        userId: socket.data.userId,
      });
    });

    socket.on("typing_stop", (channelId: string) => {
      if (!socket.rooms.has(`channel:${channelId}`)) return;
      socket.to(`channel:${channelId}`).emit("user_stopped_typing", {
        channelId,
        userId: socket.data.userId,
      });
    });

    // Mark read — update last-read timestamp for this user/channel.
    // Room membership (established via join_channel) is the authz boundary.
    socket.on("mark_read", async (channelId: string) => {
      try {
        await storage.updateChannelMemberLastRead(channelId, socket.data.userId);
        emitMessagesRead(channelId, socket.data.userId, new Date().toISOString());
      } catch {
        // Non-critical — silently ignore
      }
    });

    // send_message — fallback socket-based send; saves and broadcasts to channel room.
    // Verifies channel membership before creating the message.
    socket.on("send_message", async (data: { channelId: string; content: string; mentions?: string[] }) => {
      try {
        const { channelId, content, mentions = [] } = data;
        const userId = socket.data.userId;
        const companyId = socket.data.companyId;

        const channel = await storage.getChannel(channelId, companyId);
        if (!channel) return;

        const members = await storage.getChannelMembers(channelId);
        if (!members.some(m => m.userId === userId)) return;

        const hasCommand = content.startsWith("/");
        const commandType = hasCommand ? content.split(" ")[0].substring(1) : undefined;

        const message = await storage.createMessage({
          channelId,
          userId,
          content,
          mentions,
          hasCommand,
          commandType,
        });

        io!.to(`channel:${channelId}`).emit("new_message", message);
      } catch {
        // Non-critical
      }
    });

    socket.on("disconnect", () => {
      console.log(`User disconnected: ${socket.data.userId}`);
      setViewing(socket.data.userId, socket.id, null);
      const wentOffline = removeConnectedUser(socket.data.companyId, socket.data.userId, socket.id);
      if (wentOffline) {
        io!.to(`company:${socket.data.companyId}`).emit("presence_changed", {
          userId: socket.data.userId,
          online: false,
        });
      }
    });
  });

  return io;
}

export function getIO(): SocketIOServer | null {
  return io;
}

export function emitTaskCreated(companyId: string, task: Task, createdByUserId: string) {
  if (!io) return;
  io.to(`company:${companyId}`).emit("task:created", {
    // Only that it changed, never what it says: this reaches the whole company,
    // private tasks included. Clients refetch what they may see.
    task: { id: task.id },
    createdBy: createdByUserId,
    timestamp: new Date().toISOString()
  });
}

export function emitTaskUpdated(companyId: string, task: Task, updatedByUserId: string) {
  if (!io) return;
  io.to(`company:${companyId}`).emit("task:updated", {
    // Only that it changed, never what it says: this reaches the whole company,
    // private tasks included. Clients refetch what they may see.
    task: { id: task.id },
    updatedBy: updatedByUserId,
    timestamp: new Date().toISOString()
  });
}

export function emitTaskDeleted(companyId: string, taskId: string, deletedByUserId: string) {
  if (!io) return;
  io.to(`company:${companyId}`).emit("task:deleted", {
    taskId,
    deletedBy: deletedByUserId,
    timestamp: new Date().toISOString()
  });
}

export function emitNotification(userId: string, notification: any) {
  if (!io) return;
  io.to(`user:${userId}`).emit("notification:new", notification);
}

export function emitReactionUpdated(channelId: string, messageId: string, reactions: any[]) {
  if (!io) return;
  io.to(`channel:${channelId}`).emit("reaction_updated", { messageId, reactions });
}

// Read receipts: tell the channel room that `userId` has now read everything up
// to `lastReadAt`. Mirrors emitReactionUpdated. Purely additive — the web client
// does not subscribe to `messages_read`, so this changes no existing behaviour.
export function emitMessagesRead(channelId: string, userId: string, lastReadAt: string) {
  if (!io) return;
  io.to(`channel:${channelId}`).emit("messages_read", { channelId, userId, lastReadAt });
}

// Returns the user IDs of all currently connected users within a company.
// Used for @here mention targeting: connected users intersected with channel membership
// gives the set of online members to notify.
// Multi-socket safe: a user is only included while at least one socket remains connected.
export function getConnectedUserIdsForCompany(companyId: string): string[] {
  const users = connectedByCompany.get(companyId);
  if (!users) return [];
  return [...users.keys()];
}
