import { useState, useCallback, useEffect, useLayoutEffect, useRef, type SetStateAction } from 'react';
import { AppState } from 'react-native';
import { apiFetch } from '../services/api';
import { onSocketEvent, emitSocketEvent } from '../services/socket';
import { usePolling } from './usePolling';
import {
  deliveredTempIds, onlyChannel, rememberUnsent, seenBefore, threadKey, unsentFor, updateUnsentOffScreen,
} from './unsentMessages';
import type { Message, MessageAttachment, MessageReaction } from '../components/messages/types';

// The message data layer for MessageThreadScreen: initial load, history
// pagination, the socket feed, and the polling fallback. Extracted so the screen
// can stay focused on actions and rendering.
//
// INVARIANT: `messages` is always ascending (oldest -> newest). Every merge path
// here maintains it — socket/optimistic messages append, older pages prepend —
// and the screen reverses once when building the inverted list's data.

/** History page size. Also the `limit` the poll uses for its recent window. */
export const PAGE_SIZE = 50;

export const byCreatedAsc = (a: Message, b: Message) =>
  new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();

/** A thread on screen. Its list here is the truth; React state mirrors it. */
interface LiveThread {
  key: string;
  channelId: string;
  userId?: string;
  messages: Message[];
  show: (messages: Message[]) => void;
}

const liveThreads = new Set<LiveThread>();

const setLive = (live: LiveThread, next: Message[]) => {
  const own = onlyChannel(next, live.channelId);
  if (own === live.messages) return;
  live.messages = own;
  rememberUnsent(live.userId, live.channelId, own);
  live.show(own);
};

/**
 * The screen's setMessages. A send can finish after its thread was left or
 * another channel opened, so a change is offered to every thread on screen and
 * to the unsent messages kept for the rest; each takes only its own channel's
 * messages. (Temp ids are unique, so a change finds just the one it is about.)
 */
const updateMessages = (action: SetStateAction<Message[]>) => {
  const update = typeof action === 'function' ? action : () => action;
  for (const live of liveThreads) setLive(live, update(live.messages));
  updateUnsentOffScreen(update, new Set([...liveThreads].map(l => l.key)));
};

interface Options {
  channelId: string;
  userId?: string;
  isFocused: boolean;
  socketConnected: boolean;
  /** Marks the channel read; called when a message lands while focused. */
  markRead: () => void;
  /**
   * A newer message arrived (socket or poll) after the first load. The screen
   * decides whether to follow it down or raise the "New messages" pill.
   */
  onNewest: (info: { isOwn: boolean }) => void;
}

export function useThreadMessages({
  channelId,
  userId,
  isFocused,
  socketConnected,
  markRead,
  onNewest,
}: Options) {
  const [messages, showMessages] = useState<Message[]>(() => unsentFor(userId, channelId));
  const [reactionsMap, setReactionsMap] = useState<Record<string, MessageReaction[]>>({});
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const latestMessageIdRef = useRef<string | null>(null);
  const hasMoreRef = useRef(true);
  const loadingOlderRef = useRef(false);
  // The channel on screen changed on this same screen: start again with only
  // that channel's unsent messages, before anything of the old one is drawn.
  const key = threadKey(userId, channelId);
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    showMessages(unsentFor(userId, channelId));
    setReactionsMap({});
    setLoading(true);
    setLoadingOlder(false);
  }
  const liveRef = useRef<LiveThread | null>(null);
  useLayoutEffect(() => {
    const live: LiveThread = { key, channelId, userId, messages: unsentFor(userId, channelId), show: showMessages };
    liveRef.current = live;
    liveThreads.add(live);
    // Anything that changed between the render and now.
    showMessages(live.messages);
    latestMessageIdRef.current = null;
    hasMoreRef.current = true;
    loadingOlderRef.current = false;
    return () => {
      liveThreads.delete(live);
      if (liveRef.current === live) liveRef.current = null;
    };
  }, [key, channelId, userId]);
  const setMessages = updateMessages;
  /** Change this thread's own list. */
  const change = useCallback((update: (prev: Message[]) => Message[]) => {
    const live = liveRef.current;
    if (live) setLive(live, update(live.messages));
  }, []);

  const isFocusedRef = useRef(isFocused);
  isFocusedRef.current = isFocused;
  const onNewestRef = useRef(onNewest);
  onNewestRef.current = onNewest;
  const markReadRef = useRef(markRead);
  markReadRef.current = markRead;

  const fetchMessages = useCallback(async (initial = false) => {
    // Which thread this answer is for: a late one must not touch the next.
    const onScreen = () => liveRef.current?.key === threadKey(userId, channelId);
    try {
      const [msgs, reactions] = await Promise.all([
        apiFetch<Message[]>(`/api/channels/${channelId}/messages?limit=${PAGE_SIZE}`),
        apiFetch<Record<string, MessageReaction[]>>(`/api/channels/${channelId}/reactions`).catch(() => null),
      ]);
      if (!onScreen()) return;
      const sorted = (msgs || []).sort(byCreatedAsc);
      if (reactions) setReactionsMap(reactions);
      // A short first page means there is no history behind it.
      if (initial) hasMoreRef.current = sorted.length >= PAGE_SIZE;

      change(prev => {
        // Keep unsent messages (in flight or failed) the server doesn't have
        // yet. Image-only temps (empty content) are never matched by content —
        // they are removed by id when their own POST resolves.
        const unsent = prev.filter(m => m.pending || m.failed);
        const seen = new Set(seenBefore(userId, channelId));
        for (const m of prev) if (!m.pending && !m.failed) seen.add(m.id);
        const delivered = deliveredTempIds(unsent, sorted, seen);
        const locals = unsent.filter(m => !delivered.has(m.id));
        // This request only returns the most recent PAGE_SIZE messages, so any
        // older pages the user has scrolled back through must be retained —
        // otherwise a poll tick would silently discard their loaded history.
        const freshIds = new Set(sorted.map(s => s.id));
        const freshOldest = sorted.length > 0 ? new Date(sorted[0].createdAt).getTime() : Infinity;
        const older = prev.filter(
          m => !m.pending && !m.failed && !freshIds.has(m.id) &&
            new Date(m.createdAt).getTime() < freshOldest
        );
        const next = [...older, ...sorted, ...locals];
        if (!initial && next.length === prev.length && next[next.length - 1]?.id === prev[prev.length - 1]?.id) {
          return prev;
        }
        return next;
      });

      if (sorted.length > 0) {
        const last = sorted[sorted.length - 1];
        if (last.id !== latestMessageIdRef.current) {
          const firstLoad = latestMessageIdRef.current === null;
          latestMessageIdRef.current = last.id;
          // Inverted lists already sit at the newest, so there is no initial
          // scroll to choreograph — only the "you're reading history" case.
          if (!initial && !firstLoad) onNewestRef.current({ isOwn: last.userId === userId });
        }
      }
    } catch {
      // silently fail on poll
    } finally {
      if (initial && onScreen()) setLoading(false);
    }
  }, [channelId, userId, change]);

  // Older history. On an inverted list onEndReached fires when the user scrolls
  // UP past the oldest loaded message. The server's `before` param takes a
  // message ID (storage.getMessages resolves its created_at via subquery) and
  // returns the page ascending.
  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMoreRef.current) return;
    const live = liveRef.current;
    const oldest = live?.messages.find(m => !m.pending && !m.failed);
    if (!live || !oldest) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const page = await apiFetch<Message[]>(
        `/api/channels/${channelId}/messages?limit=${PAGE_SIZE}&before=${oldest.id}`
      );
      if (liveRef.current !== live) return;
      const sorted = (page || []).sort(byCreatedAsc);
      // A short page means we've reached the start of the channel.
      if (sorted.length < PAGE_SIZE) hasMoreRef.current = false;
      if (sorted.length > 0) {
        change(prev => {
          const existing = new Set(prev.map(m => m.id));
          const add = sorted.filter(m => !existing.has(m.id));
          if (add.length === 0) return prev;
          // Older messages are ascending and all predate `prev` — prepend.
          return [...add, ...prev];
        });
      }
    } catch {
      // silent — scrolling up again retries
    } finally {
      if (liveRef.current === live) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [channelId, change]);

  const upsertMessage = useCallback((incoming: Message) => {
    change(prev => {
      if (prev.some(m => m.id === incoming.id)) return prev;
      // Replace the message's own optimistic temp if present.
      const [tempId] = deliveredTempIds(prev.filter(m => m.pending || m.failed), [incoming], new Set());
      const tempIdx = tempId ? prev.findIndex(m => m.id === tempId) : -1;
      if (tempIdx >= 0) {
        const next = [...prev];
        next[tempIdx] = incoming;
        return next;
      }
      // Socket messages are newer than everything loaded — append (ascending).
      return [...prev, incoming];
    });
  }, [change]);

  // The server only relays typing events from sockets already in the channel
  // room (socketManager.ts guards on socket.rooms). Connect auto-joins every
  // channel the user belongs to, but a channel created after connect wouldn't
  // be — this join is idempotent and closes that gap.
  useEffect(() => {
    if (!socketConnected) return;
    emitSocketEvent('join_channel', channelId);
  }, [socketConnected, channelId]);

  // Tell the server this conversation is on screen, so it skips the push only
  // while you're reading it. Cleared when the screen loses focus or the app
  // goes to the background; re-sent after a reconnect (the server forgets it
  // with the old socket). See server/utils/chatNotifications.ts.
  useEffect(() => {
    if (!socketConnected) return;
    const report = () => {
      emitSocketEvent('viewing_channel', isFocused && AppState.currentState === 'active' ? channelId : null);
    };
    report();
    const sub = AppState.addEventListener('change', report);
    return () => {
      sub.remove();
      emitSocketEvent('viewing_channel', null);
    };
  }, [socketConnected, channelId, isFocused]);

  // Real-time delivery. While the socket is connected the poll is only a 60s
  // safety net; when it drops, polling returns to 5s. (usePolling skips
  // overlapping ticks and pauses while backgrounded.)
  usePolling(() => fetchMessages(false), socketConnected ? 60000 : 5000, isFocused);

  useEffect(() => {
    const unsubNew = onSocketEvent('new_message', (msg: Message) => {
      if (!msg || msg.channelId !== channelId) return;
      upsertMessage(msg);
      latestMessageIdRef.current = msg.id;
      if (isFocusedRef.current) markReadRef.current();
      onNewestRef.current({ isOwn: msg.userId === userId });
    });
    const unsubUpdated = onSocketEvent('message_updated', (msg: Message) => {
      if (!msg || msg.channelId !== channelId) return;
      change(prev => prev.map(m => (m.id === msg.id ? { ...m, ...msg } : m)));
    });
    // Live reactions: server emits { messageId, reactions } to the channel room
    // (server/socketManager.ts emitReactionUpdated).
    const unsubReactions = onSocketEvent('reaction_updated', (payload: { messageId?: string; reactions?: MessageReaction[] }) => {
      if (!payload?.messageId || !Array.isArray(payload.reactions)) return;
      setReactionsMap(prev => ({ ...prev, [payload.messageId!]: payload.reactions! }));
    });
    const unsubAttachments = onSocketEvent('message_attachments_updated', (payload: { messageId?: string; attachment?: MessageAttachment }) => {
      if (!payload?.messageId || !payload.attachment) return;
      change(prev => prev.map(m => {
        if (m.id !== payload.messageId) return m;
        const existing = m.attachments || [];
        if (existing.some(a => a.id === payload.attachment!.id)) return m;
        return { ...m, attachments: [...existing, payload.attachment!] };
      }));
    });
    return () => {
      unsubNew();
      unsubUpdated();
      unsubReactions();
      unsubAttachments();
    };
  }, [channelId, upsertMessage, userId, change]);

  return {
    messages,
    setMessages,
    reactionsMap,
    setReactionsMap,
    loading,
    loadingOlder,
    loadOlder,
    fetchMessages,
  };
}
