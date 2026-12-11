import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
} from 'react-native';
import { CheckCheck, Eye, Pin } from 'lucide-react-native';
import { Card, DayDivider, SheetBody, TextButton } from '../components/kit';
import { CHANNEL_EMOJIS } from '../lib/channelEmojis';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiFetch, apiRequest, getSessionId, uploadPhoto, uploadPhotoViaServer, ApiError } from '../services/api';
import { onSocketEvent, useSocketConnected } from '../services/socket';
import { usePresence } from '../lib/usePresence';
import { useTypingEmitter, useTypingUsers } from '../lib/useTypingIndicator';
import { useThreadMessages, byCreatedAsc } from '../lib/useThreadMessages';
import { haptic } from '../lib/haptics';
import { useAuth } from '../contexts/AuthContext';
import { Skeleton } from '../components/ui/Skeleton';
import { Sheet, type SheetRef } from '../components/ui/Sheet';
import { useToast } from '../components/ui/Toast';
import { MessageBubble } from '../components/messages/MessageBubble';
import { MessageActionsSheet } from '../components/messages/MessageActionsSheet';
import { ImageViewerModal } from '../components/messages/ImageViewerModal';
import DocumentViewer, { type ViewableDocument } from '../components/DocumentViewer';
import { TypingIndicator } from '../components/messages/TypingIndicator';
import { ScrollToBottomPill } from '../components/messages/ScrollToBottomPill';
import { PinnedBanner } from '../components/messages/PinnedBanner';
import { ThreadHeader } from '../components/messages/ThreadHeader';
import { MessageContent } from '../components/messages/MessageContent';
import {
  MessageComposer,
  type PendingImage,
  type MentionUser,
} from '../components/messages/MessageComposer';
import { markupToDisplay, extractMentionIds } from '../components/messages/mentions';
import type {
  Message,
  MessageAttachment,
  MessageReaction,
  ChannelMember,
} from '../components/messages/types';
import { metrics, radii, space, size, type, useColors, useTheme } from '../theme';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { readableFrame } from '../components/ui/ReadableColumn';

// route.params is typed loosely (matching the sibling screens) so the component
// is assignable to the untyped navigator's ScreenComponentType (a strict
// RouteProp<{ MessageThread: {...} }> demands more than ParamListBase provides,
// which is why registering it in AppNavigator failed to typecheck). The screen
// is only ever reached with both params present, so they are narrowed to
// required strings at the destructure below.
type Props = {
  navigation: NativeStackNavigationProp<any>;
  route: { params?: { channelId?: string; channelName?: string; focusMessageId?: string; focusAt?: number } };
  /** D07: shown in the Messages right pane on the Duo (no back, wide header). */
  embedded?: boolean;
  /** Told when the channel's emoji changes, so the Duo list beside it updates. */
  onChannelChanged?: () => void;
  /** Told after this channel is marked read, so the Duo list beside it clears its badge. */
  onMarkedRead?: (channelId: string) => void;
};

/** Below this scroll offset the inverted list counts as "at the newest". */
const AT_BOTTOM_PX = 120;

/**
 * The slice of GET /api/channels/:id this screen reads. isClientFacing is
 * deliberately sourced from this fetch rather than a route param: the thread is
 * also opened by deep links from notifications and mentions, which carry no such
 * param, and a missing param would silently render an internal-looking header on
 * a channel the client can read. The fetch is authoritative and already happens.
 */
type ChannelMeta = {
  type?: string;
  dmParticipants?: string[] | null;
  isClientFacing?: boolean;
  emoji?: string | null;
};

function getSenderName(msg: Message): string {
  if (msg.userFirstName || msg.userLastName) {
    return [msg.userFirstName, msg.userLastName].filter(Boolean).join(' ');
  }
  return msg.userEmail || 'Unknown';
}

function isSameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

function formatDateDivider(dateStr: string): string {
  const d = new Date(dateStr);
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
}

type ListItem =
  | { kind: 'message'; id: string; msg: Message; isFirstFromSender: boolean }
  | { kind: 'divider'; id: string; date: string }
  | { kind: 'seen'; id: string; label: string };

/**
 * Keyed by channel: opening another conversation on the same screen starts
 * clean, so the last one's header, messages and half-typed draft never carry over.
 */
export default function MessageThreadScreen(props: Props) {
  return <MessageThread key={props.route.params?.channelId} {...props} />;
}

function MessageThread({ navigation, route, embedded, onChannelChanged, onMarkedRead }: Props) {
  // Both params are always supplied when this screen is opened (nav + deep links).
  const { channelId, channelName, focusMessageId, focusAt } = route.params as { channelId: string; channelName: string; focusMessageId?: string; focusAt?: number };
  const { user } = useAuth();
  const isClient = user?.userCategory === 'client';
  const theme = useTheme();
  const toast = useToast();
  const k = useColors();
  // Revamp tokens for the thread's inline colours.
  const colors = {
    bg: k.bg,
    card: k.surface,
    text: k.text,
    secondary: k.muted,
    border: k.border,
    accent: k.accent,
    muted: k.muted,
    input: k.surface,
  };

  const [mentionUsers, setMentionUsers] = useState<MentionUser[]>([]);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [menuMessage, setMenuMessage] = useState<Message | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [viewerAttachment, setViewerAttachment] = useState<MessageAttachment | null>(null);
  // PDFs and other files open in the in-app viewer (downloaded with the
  // session — a plain link can't carry it), with Share for saving/printing.
  const [openDoc, setOpenDoc] = useState<ViewableDocument | null>(null);
  const openFileAttachment = useCallback((att: MessageAttachment) => {
    const path = att.fileUrl || (att as any).objectPath;
    if (path) setOpenDoc({ path, name: att.fileName || 'Attachment' });
  }, []);
  const [members, setMembers] = useState<ChannelMember[]>([]);
  const [readState, setReadState] = useState<Record<string, string>>({});
  const [channelMeta, setChannelMeta] = useState<ChannelMeta | null>(null);
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const [pinnedPreview, setPinnedPreview] = useState<Message | null>(null);
  // The preview sheet shows a pinned message or a search hit that isn't loaded.
  const [previewTitle, setPreviewTitle] = useState('Pinned message');
  // Search → open thread: the message to scroll to, briefly tinted.
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const jumpTargetRef = useRef<Message | null>(null);
  // The jump last acted on: message + when it was asked for, so tapping the same hit again counts.
  const focusedRef = useRef<string | null>(null);
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [atBottom, setAtBottom] = useState(true);
  const [hasNew, setHasNew] = useState(false);

  const flatListRef = useRef<FlatList<ListItem>>(null);
  const menuSheetRef = useRef<SheetRef>(null);
  const pinnedSheetRef = useRef<SheetRef>(null);
  const emojiSheetRef = useRef<SheetRef>(null);
  // Local image assets per optimistic temp id, kept for retries.
  const tempImagesRef = useRef<Record<string, PendingImage[]>>({});
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const socketConnected = useSocketConnected();

  // Mirrors state for socket callbacks, which capture their closure at
  // subscribe time and would otherwise read a stale value.
  const atBottomRef = useRef(atBottom);
  atBottomRef.current = atBottom;

  const onlineUserIds = usePresence(isFocused);
  const typingUserIds = useTypingUsers(channelId, user?.id);
  const { setTyping, stopTyping } = useTypingEmitter(channelId);

  const scrollToNewest = useCallback((animated = true) => {
    // Inverted list: the newest message lives at offset 0, NOT scrollToEnd()
    // (which would jump to the oldest loaded message).
    flatListRef.current?.scrollToOffset({ offset: 0, animated });
    setHasNew(false);
  }, []);

  // Through a ref so a new callback from the list doesn't re-run the focus effect.
  const onMarkedReadRef = useRef(onMarkedRead);
  onMarkedReadRef.current = onMarkedRead;
  const markRead = useCallback(async () => {
    try {
      await apiRequest(`/api/channels/${channelId}/read`, 'POST');
      onMarkedReadRef.current?.(channelId);
    } catch {
      // silently fail
    }
  }, [channelId]);

  // A newer message landed. Your own send always follows the message down;
  // someone else's only steals the viewport if you were already at the newest.
  const onNewest = useCallback(({ isOwn }: { isOwn: boolean }) => {
    if (isOwn || atBottomRef.current) scrollToNewest();
    else setHasNew(true);
  }, [scrollToNewest]);

  const {
    messages,
    setMessages,
    reactionsMap,
    setReactionsMap,
    loading,
    loadingOlder,
    loadOlder,
    fetchMessages,
  } = useThreadMessages({ channelId, userId: user?.id, isFocused, socketConnected, markRead, onNewest });

  const fetchMentionUsers = useCallback(async () => {
    try {
      const users = await apiFetch<MentionUser[]>('/api/users/assignable');
      // You can't usefully mention yourself — drop self from the suggestions.
      setMentionUsers((users || []).filter(u => u.id !== user?.id));
    } catch {
      // non-critical: autocomplete just won't offer suggestions
    }
  }, [user?.id]);

  // Members carry lastReadAt (read receipts) and role (pin permissions).
  const fetchMembers = useCallback(async () => {
    try {
      const ms = await apiFetch<ChannelMember[]>(`/api/channels/${channelId}/members`);
      setMembers(ms || []);
      const seeded: Record<string, string> = {};
      for (const m of ms || []) if (m.lastReadAt) seeded[m.userId] = m.lastReadAt;
      setReadState(seeded);
    } catch {
      // non-critical: no receipts rather than a broken thread
    }
  }, [channelId]);

  const fetchChannelMeta = useCallback(async () => {
    try {
      setChannelMeta(await apiFetch<ChannelMeta>(`/api/channels/${channelId}`));
    } catch {
      // non-critical: presence dot and the CLIENT badge just won't render
    }
  }, [channelId]);

  // Channel / DM icon. Saved straight away; put back if the save fails.
  const setEmoji = useCallback(async (emoji: string | null) => {
    emojiSheetRef.current?.dismiss();
    const before = channelMeta?.emoji ?? null;
    if (before === emoji) return;
    setChannelMeta(m => ({ ...(m || {}), emoji }));
    try {
      await apiRequest(`/api/channels/${channelId}`, 'PATCH', { emoji });
      onChannelChanged?.();
    } catch {
      setChannelMeta(m => ({ ...(m || {}), emoji: before }));
      toast.error("Couldn't change the icon");
    }
  }, [channelId, channelMeta?.emoji, onChannelChanged, toast]);

  const fetchPinned = useCallback(async () => {
    try {
      setPinnedMessages((await apiFetch<Message[]>(`/api/channels/${channelId}/pinned`)) || []);
    } catch {
      // non-critical: banner just won't render
    }
  }, [channelId]);

  useFocusEffect(
    useCallback(() => {
      fetchMessages(true).then(markRead);
      fetchMentionUsers();
      fetchMembers();
      fetchChannelMeta();
      fetchPinned();
      return () => {
        markRead();
        stopTyping();
      };
    }, [fetchMessages, markRead, fetchMentionUsers, fetchMembers, fetchChannelMeta, fetchPinned, stopTyping])
  );

  // Read receipts: emitted to the channel room from the REST read endpoint and
  // the socket mark_read handler (server/socketManager.ts emitMessagesRead).
  // The rest of the socket feed lives in useThreadMessages.
  useEffect(() => {
    return onSocketEvent('messages_read', (payload: { channelId?: string; userId?: string; lastReadAt?: string }) => {
      if (payload?.channelId !== channelId || !payload?.userId || !payload?.lastReadAt) return;
      setReadState(prev => ({ ...prev, [payload.userId!]: payload.lastReadAt! }));
    });
  }, [channelId]);

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Inverted: offset 0 == newest message.
    const nearNewest = e.nativeEvent.contentOffset.y < AT_BOTTOM_PX;
    setAtBottom(nearNewest);
    if (nearNewest) setHasNew(false);
  }, []);

  // ── Send / retry (optimistic temps, unchanged from Phase 1; images upload
  // via the presigned flow first, then ride the POST as pendingAttachmentPaths) ──

  const deliver = useCallback(async (tempId: string, text: string, images: PendingImage[], isRetry: boolean) => {
    const session = getSessionId();
    try {
      const pendingAttachmentPaths: { objectPath: string; fileName: string; fileSize?: number; mimeType: string }[] = [];
      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        setMessages(prev => prev.map(m => (
          m.id === tempId ? { ...m, uploadStatus: `Uploading ${i + 1} of ${images.length}…` } : m
        )));
        // Clients may only upload through the server route (see uploadPhotoViaServer).
        const { objectPath } = await (isClient ? uploadPhotoViaServer : uploadPhoto)(img.uri);
        pendingAttachmentPaths.push({
          objectPath,
          fileName: img.fileName || `photo-${Date.now()}.jpg`,
          ...(typeof img.fileSize === 'number' ? { fileSize: img.fileSize } : {}),
          mimeType: img.mimeType || 'image/jpeg',
        });
      }
      if (images.length > 0) {
        setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, uploadStatus: 'Sending…' } : m)));
      }

      // Signed out while the photos went up: never post as the next person.
      if (getSessionId() !== session) throw new Error('Signed out');
      const body: Record<string, unknown> = { content: text, mentions: extractMentionIds(text) };
      if (pendingAttachmentPaths.length > 0) body.pendingAttachmentPaths = pendingAttachmentPaths;
      const res = await apiRequest(`/api/channels/${channelId}/messages`, 'POST', body);
      const saved: Message = await res.json();
      delete tempImagesRef.current[tempId];
      setMessages(prev => {
        const withoutTemp = prev.filter(m => m.id !== tempId);
        if (withoutTemp.some(m => m.id === saved.id)) return withoutTemp; // socket delivered it first
        return [...withoutTemp, saved];
      });
    } catch {
      setMessages(prev => prev.map(m => (m.id === tempId ? { ...m, pending: false, failed: true, uploadStatus: undefined } : m)));
      if (isRetry) toast.error('Message failed to send');
    }
  }, [channelId, toast, isClient]);

  // The composer hands up the already-resolved markup + staged images.
  const handleSend = useCallback((markup: string, images: PendingImage[]) => {
    if (!markup && images.length === 0) return;
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const temp: Message = {
      id: tempId,
      channelId,
      userId: user?.id || '',
      content: markup,
      createdAt: new Date().toISOString(),
      userFirstName: user?.firstName ?? null,
      userLastName: user?.lastName ?? null,
      userEmail: user?.email ?? null,
      pending: true,
      localUris: images.map(i => i.uri),
    };
    tempImagesRef.current[tempId] = images;
    setMessages(prev => [...prev, temp]);
    haptic.light();
    stopTyping();
    scrollToNewest();
    deliver(tempId, markup, images, false);
  }, [channelId, user, deliver, scrollToNewest, stopTyping]);

  const retrySend = useCallback((msg: Message) => {
    haptic.light();
    setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, pending: true, failed: false } : m)));
    // The temp images live in this screen; a message kept from an earlier visit
    // still has its local photo paths.
    const images = tempImagesRef.current[msg.id] || (msg.localUris || []).map((uri): PendingImage => ({ uri }));
    deliver(msg.id, msg.content, images, true);
  }, [deliver]);

  const discardFailed = useCallback((id: string) => {
    haptic.select();
    delete tempImagesRef.current[id];
    setMessages(prev => prev.filter(m => m.id !== id));
  }, []);

  // ── Reactions ──

  const toggleReaction = useCallback(async (msg: Message, emoji: string) => {
    if (msg.pending || msg.failed) return;
    haptic.select();
    const before = reactionsMap[msg.id] || [];
    const mine = before.find(r => r.userId === user?.id && r.emoji === emoji);
    const optimistic = mine
      ? before.filter(r => r !== mine)
      : [...before, {
          id: `temp-reaction-${Date.now()}`,
          messageId: msg.id,
          userId: user?.id || '',
          emoji,
          userFirstName: user?.firstName ?? null,
          userLastName: user?.lastName ?? null,
        }];
    setReactionsMap(prev => ({ ...prev, [msg.id]: optimistic }));
    try {
      const res = await apiRequest(`/api/messages/${msg.id}/reactions`, 'POST', { emoji });
      const { reactions }: { reactions: MessageReaction[] } = await res.json();
      setReactionsMap(prev => ({ ...prev, [msg.id]: reactions }));
    } catch {
      setReactionsMap(prev => ({ ...prev, [msg.id]: before }));
      toast.error('Could not update reaction');
    }
  }, [reactionsMap, user, toast]);

  // ── Long-press message menu ──

  const openMenu = useCallback((msg: Message) => {
    setMenuMessage(msg);
    setConfirmingDelete(false);
    menuSheetRef.current?.present();
  }, []);

  const handleCopy = useCallback(async () => {
    if (!menuMessage) return;
    try {
      await Clipboard.setStringAsync(markupToDisplay(menuMessage.content));
      haptic.select();
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Could not copy message');
    }
    menuSheetRef.current?.dismiss();
  }, [menuMessage, toast]);

  const handleMenuReaction = useCallback((emoji: string) => {
    if (menuMessage) toggleReaction(menuMessage, emoji);
    menuSheetRef.current?.dismiss();
  }, [menuMessage, toggleReaction]);

  const startEdit = useCallback(() => {
    if (!menuMessage) return;
    // The composer prefills itself from editingMessage.
    setEditingMessage(menuMessage);
    menuSheetRef.current?.dismiss();
  }, [menuMessage]);

  const cancelEdit = useCallback(() => {
    setEditingMessage(null);
  }, []);

  const handleSaveEdit = useCallback(async (markup: string) => {
    if (!editingMessage || !markup) return;
    const id = editingMessage.id;
    const original = editingMessage;
    // Optimistic local update; PATCH /api/messages/:id is author-only.
    setMessages(prev => prev.map(m => (m.id === id ? { ...m, content: markup, isEdited: true } : m)));
    cancelEdit();
    try {
      await apiRequest(`/api/messages/${id}`, 'PATCH', { content: markup, isEdited: true });
      haptic.success();
    } catch {
      setMessages(prev => prev.map(m => (m.id === id ? { ...m, content: original.content, isEdited: original.isEdited } : m)));
      // Roll back the bubble, but drop the user back into edit mode holding the
      // text they tried to save rather than discarding their work.
      setEditingMessage({ ...original, content: markup });
      toast.error('Could not save changes');
    }
  }, [editingMessage, cancelEdit, toast]);

  const handleDelete = useCallback(async () => {
    if (!menuMessage) return;
    const target = menuMessage;
    menuSheetRef.current?.dismiss();
    haptic.warning();
    // Optimistic removal — the server has no undo, so failures restore in place.
    setMessages(prev => prev.filter(m => m.id !== target.id));
    try {
      await apiRequest(`/api/messages/${target.id}`, 'DELETE');
      toast.success('Message deleted');
      if (target.isPinned) fetchPinned();
    } catch {
      setMessages(prev => [...prev, target].sort(byCreatedAsc));
      toast.error('Could not delete message');
    }
  }, [menuMessage, toast, fetchPinned]);

  // ── Pinning ──

  const handleTogglePin = useCallback(async () => {
    if (!menuMessage) return;
    const target = menuMessage;
    menuSheetRef.current?.dismiss();
    try {
      const res = await apiRequest(`/api/messages/${target.id}/pin`, 'POST');
      const updated: Message = await res.json();
      setMessages(prev => prev.map(m => (
        m.id === target.id
          ? { ...m, isPinned: updated.isPinned, pinnedAt: updated.pinnedAt, pinnedByUserId: updated.pinnedByUserId }
          : m
      )));
      haptic.success();
      toast.success(updated.isPinned ? 'Message pinned' : 'Message unpinned');
      fetchPinned();
    } catch (err) {
      // The server rejects unpinning someone else's pin unless you're an
      // owner/admin — surface its reason rather than a generic failure.
      toast.error(err instanceof ApiError ? err.message : 'Could not update pin');
    }
  }, [menuMessage, toast, fetchPinned]);

  // ── Derived: read receipts, typing names, presence ──

  const lastOwnMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.userId === user?.id && !m.pending && !m.failed) return m.id;
    }
    return null;
  }, [messages, user?.id]);

  const seenLabel = useMemo(() => {
    if (!lastOwnMessageId) return '';
    const own = messages.find(m => m.id === lastOwnMessageId);
    if (!own) return '';
    const sentAt = new Date(own.createdAt).getTime();
    const others = members.filter(m => m.userId !== user?.id);
    if (others.length === 0) return '';
    const seenBy = others.filter(m => {
      const at = readState[m.userId];
      return !!at && new Date(at).getTime() >= sentAt;
    });
    if (seenBy.length === 0) return '';
    // A DM has exactly one other member, so a bare "Seen" is unambiguous.
    return others.length === 1 ? 'Seen' : `Seen by ${seenBy.length}`;
  }, [lastOwnMessageId, messages, members, readState, user?.id]);

  const typingNames = useMemo(() => {
    return typingUserIds.map(id => {
      const u = mentionUsers.find(mu => mu.id === id);
      if (!u) return 'Someone';
      const name = [u.firstName, u.lastName].filter(Boolean).join(' ');
      // First name alone keeps the row short enough to never wrap.
      return (u.firstName || name || u.email || 'Someone') as string;
    });
  }, [typingUserIds, mentionUsers]);

  const dmOtherUserId = useMemo(() => {
    if (channelMeta?.type !== 'dm') return null;
    const ids = channelMeta.dmParticipants || [];
    return ids.find(id => id !== user?.id) || null;
  }, [channelMeta, user?.id]);
  // Never show presence for yourself.
  const dmOtherOnline = !!dmOtherUserId && dmOtherUserId !== user?.id && onlineUserIds.has(dmOtherUserId);

  // ── List data ──
  //
  // Ordering, spelled out because an inverted list makes it easy to get wrong:
  //   1. `messages` is ascending (oldest -> newest).
  //   2. `rows` is built ascending, exactly as the non-inverted list did: a day
  //      divider immediately BEFORE the first message of each day, and the
  //      "Seen" row immediately AFTER my latest delivered message.
  //   3. `rows.reverse()` produces the descending array the inverted list wants.
  //
  // An inverted FlatList renders index 0 at the BOTTOM and increasing indices
  // upward. Reversing therefore maps "immediately before X in ascending order"
  // to "immediately above X on screen", so dividers still head their day and the
  // Seen row still sits under my message. Worked example — ascending
  //   [Div(Mon), M1, M2, Div(Tue), M3]
  // reverses to
  //   [M3, Div(Tue), M2, M1, Div(Mon)]
  // which paints bottom-up as M3, Div(Tue), M2, M1, Div(Mon) — i.e. top-down:
  // Div(Mon), M1, M2, Div(Tue), M3. Correct.
  const listData = useMemo(() => {
    const rows: ListItem[] = [];
    messages.forEach((msg, idx) => {
      const prev = messages[idx - 1];
      const newDay = !prev || !isSameDay(prev.createdAt, msg.createdAt);
      if (newDay) rows.push({ kind: 'divider', id: `divider-${msg.id}`, date: msg.createdAt });
      // Matches the previous logic: a divider between two messages also breaks
      // the sender grouping (the old code tested `'type' in prevMsg`).
      const isFirstFromSender = !prev || newDay || prev.userId !== msg.userId;
      rows.push({ kind: 'message', id: msg.id, msg, isFirstFromSender });
      if (seenLabel && msg.id === lastOwnMessageId) {
        rows.push({ kind: 'seen', id: `seen-${msg.id}`, label: seenLabel });
      }
    });
    rows.reverse();
    return rows;
  }, [messages, seenLabel, lastOwnMessageId]);

  const renderItem = useCallback(({ item }: { item: ListItem }) => {
    if (item.kind === 'divider') {
      return (
        <View style={styles.dividerRow}>
          <DayDivider label={formatDateDivider(item.date)} />
        </View>
      );
    }

    if (item.kind === 'seen') {
      return (
        <View style={styles.seenRow}>
          <CheckCheck size={size.icon.caret} color={colors.muted} strokeWidth={metrics.iconStroke} />
          <Text style={[type.caption, { color: colors.muted }]}>{item.label}</Text>
        </View>
      );
    }

    const msg = item.msg;
    const bubble = (
      <MessageBubble
        msg={msg}
        isMe={msg.userId === user?.id}
        isFirstFromSender={item.isFirstFromSender}
        senderName={getSenderName(msg)}
        reactions={reactionsMap[msg.id] || []}
        currentUserId={user?.id}
        theme={theme}
        onLongPress={openMenu}
        onToggleReaction={toggleReaction}
        onRetry={retrySend}
        onDiscard={discardFailed}
        onPressImage={setViewerAttachment}
        onPressFile={openFileAttachment}
      />
    );
    return msg.id === highlightId ? <View style={[styles.highlight, { backgroundColor: k.tint }]}>{bubble}</View> : bubble;
  }, [colors.border, colors.secondary, colors.bg, colors.muted, user?.id, reactionsMap, theme, openMenu, toggleReaction, retrySend, discardFailed, openFileAttachment, highlightId, k.tint]);

  // ── Pinned banner ──

  const topPinned = pinnedMessages[0] || null;

  const handlePressPinned = useCallback(() => {
    if (!topPinned) return;
    // A search jump must not land on top of this, or answer for it.
    clearTimeout(jumpTimerRef.current);
    jumpTargetRef.current = null;
    const idx = listData.findIndex(r => r.kind === 'message' && r.id === topPinned.id);
    if (idx >= 0) {
      haptic.light();
      flatListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
      return;
    }
    // Not in the loaded window — show the text rather than paging back to it.
    setPreviewTitle('Pinned message');
    setPinnedPreview(topPinned);
    pinnedSheetRef.current?.present();
  }, [topPinned, listData]);

  // Opened from message search: scroll to the hit and tint it for a moment.
  // Older than the loaded window → show it in the preview sheet instead.
  const showPreview = useCallback((msg: Message) => {
    setPreviewTitle('Message');
    setPinnedPreview(msg);
    pinnedSheetRef.current?.present();
  }, []);
  useEffect(() => {
    const request = `${focusMessageId}:${focusAt ?? ''}`;
    if (!focusMessageId || loading || focusedRef.current === request) return;
    focusedRef.current = request;
    clearTimeout(jumpTimerRef.current);
    const idx = listData.findIndex(r => r.kind === 'message' && r.id === focusMessageId);
    if (idx >= 0) {
      const row = listData[idx];
      setHighlightId(focusMessageId);
      jumpTimerRef.current = setTimeout(() => {
        // onScrollToIndexFailed runs inside this call, so the target is only
        // needed for its length.
        jumpTargetRef.current = row.kind === 'message' ? row.msg : null;
        flatListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 });
        jumpTargetRef.current = null;
      }, metrics.sheetSwapMs);
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => setHighlightId(null), metrics.messages.highlightMs);
      return;
    }
    apiFetch<Message>(`/api/messages/${focusMessageId}`)
      .then(msg => { if (focusedRef.current === request) showPreview(msg); })
      .catch(() => {});
  }, [focusMessageId, focusAt, loading, listData, showPreview]);
  useEffect(() => () => {
    clearTimeout(jumpTimerRef.current);
    clearTimeout(highlightTimerRef.current);
  }, []);

  // Clients can react and copy, but the server refuses them edit, delete and
  // pin (clientAccess ALLOW_RULES), so those actions aren't offered.
  const isOwnMenuMessage = !!menuMessage && menuMessage.userId === user?.id && !isClient;
  const menuReactions = menuMessage ? reactionsMap[menuMessage.id] || [] : [];
  const myRole = members.find(m => m.userId === user?.id)?.role;
  const isChannelAdmin = myRole === 'owner' || myRole === 'admin';
  // Server rule (storage.toggleMessagePin): anyone may pin; only the pinner or
  // an owner/admin may unpin. Hide the action instead of offering a sure 403.
  const canPinMenuMessage =
    !isClient &&
    !!menuMessage &&
    !menuMessage.pending &&
    !menuMessage.failed &&
    (!menuMessage.isPinned || menuMessage.pinnedByUserId === user?.id || isChannelAdmin);

  const typingVisible = typingNames.length > 0;
  // A DM is never client-facing, whatever the row happens to carry.
  const clientFacingChannel = channelMeta?.type !== 'dm' && !!channelMeta?.isClientFacing;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={0}
    >
      <ThreadHeader
        channelName={channelName}
        isDm={channelMeta?.type === 'dm'}
        showPresence={dmOtherOnline}
        isClientFacing={!!channelMeta?.isClientFacing}
        emoji={channelMeta?.emoji}
        onPressIcon={isClient || !channelMeta ? undefined : () => emojiSheetRef.current?.present()}
        theme={theme}
        paddingTop={embedded ? insets.top : insets.top + 8}
        onBack={embedded ? undefined : () => navigation.goBack()}
        wide={embedded}
        memberCount={embedded ? members.length : undefined}
        actions={embedded && topPinned ? [{ icon: Pin, label: 'Pinned messages', onPress: handlePressPinned }] : undefined}
      />

      {/* Pinned banner */}
      {topPinned && (
        <PinnedBanner
          message={topPinned}
          count={pinnedMessages.length}
          theme={theme}
          onPress={handlePressPinned}
        />
      )}

      {loading ? (
        <View style={styles.skeletonThread}>
          {([['flex-start', '58%'], ['flex-start', '42%'], ['flex-end', '50%'], ['flex-start', '64%'], ['flex-end', '36%'], ['flex-start', '48%']] as const).map(([side, width], i) => (
            <Skeleton key={i} width={width} height={38} borderRadius={16} style={{ alignSelf: side }} />
          ))}
        </View>
      ) : (
        <View style={styles.listWrap}>
          <FlatList
            ref={flatListRef}
            data={listData}
            inverted
            keyExtractor={item => item.id}
            renderItem={renderItem}
            contentContainerStyle={[styles.messageList, embedded ? styles.messageListWide : readableFrame]}
            onScroll={onScroll}
            scrollEventThrottle={16}
            onEndReached={loadOlder}
            onEndReachedThreshold={0.4}
            // Inverted: the footer renders at the TOP, which is exactly where a
            // "loading older history" spinner belongs. RN un-flips header/footer
            // and the empty component for us.
            ListFooterComponent={
              loadingOlder ? (
                <View style={styles.olderSpinner}>
                  <ActivityIndicator size="small" color={colors.muted} />
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={styles.emptyThread}>
                <Text style={[type.body, { color: colors.secondary }]}>
                  No messages yet. Say hello!
                </Text>
              </View>
            }
            // Keeps the viewport steady when a new message is inserted at index
            // 0 (the bottom) while the user is reading history further up.
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            onScrollToIndexFailed={() => {
              // Target hasn't been measured yet — fall back to the text preview.
              if (jumpTargetRef.current) {
                showPreview(jumpTargetRef.current);
                jumpTargetRef.current = null;
              } else if (topPinned) {
                setPreviewTitle('Pinned message');
                setPinnedPreview(topPinned);
                pinnedSheetRef.current?.present();
              }
            }}
          />

          <ScrollToBottomPill
            visible={!atBottom || hasNew}
            hasNew={hasNew}
            theme={theme}
            onPress={() => {
              haptic.light();
              scrollToNewest();
            }}
            bottomOffset={typingVisible ? 34 : 12}
          />

          {/* Absolute overlay: showing/hiding it never reflows the list. */}
          <TypingIndicator names={typingNames} theme={theme} />
        </View>
      )}

      {/* Client-facing hint, at the point of consequence: right above the input.
          Safe next to the typing overlay — that overlay is absolutely positioned
          within listWrap, so this sibling row stacks under it, never over it. */}
      {clientFacingChannel && !loading && (
        <View style={styles.clientHint}>
          <Eye size={size.icon.caret} color={k.status.pendingText} strokeWidth={metrics.iconStroke} />
          <Text style={[type.caption, { color: k.status.pendingText }]} numberOfLines={1}>
            The client can see this channel
          </Text>
        </View>
      )}

      {/* Composer: mention autocomplete + edit bar + staged images + input bar */}
      <MessageComposer
        key={channelId}
        theme={theme}
        editingMessage={editingMessage}
        mentionUsers={mentionUsers}
        onSend={handleSend}
        onSaveEdit={handleSaveEdit}
        onCancelEdit={cancelEdit}
        onTypingChange={setTyping}
        wide={embedded}
      />

      {/* Long-press message menu */}
      <MessageActionsSheet
        ref={menuSheetRef}
        message={menuMessage}
        reactions={menuReactions}
        currentUserId={user?.id}
        isOwn={isOwnMenuMessage}
        canPin={canPinMenuMessage}
        confirmingDelete={confirmingDelete}
        theme={theme}
        onReact={handleMenuReaction}
        onCopy={handleCopy}
        onEdit={startEdit}
        onTogglePin={handleTogglePin}
        onRequestDelete={() => setConfirmingDelete(true)}
        onConfirmDelete={handleDelete}
        onCancelDelete={() => setConfirmingDelete(false)}
        onDismiss={() => {
          setMenuMessage(null);
          setConfirmingDelete(false);
        }}
      />

      {/* Channel / DM icon picker — the same set as the web. */}
      <Sheet ref={emojiSheetRef} title="Icon" scrollable>
        <SheetBody>
          <View style={styles.emojiGrid}>
            {CHANNEL_EMOJIS.map(e => {
              const on = channelMeta?.emoji === e;
              return (
                <Pressable
                  key={e}
                  onPress={() => setEmoji(e)}
                  accessibilityRole="button"
                  accessibilityLabel={e}
                  accessibilityState={{ selected: on }}
                  style={({ pressed }) => [
                    styles.emojiCell,
                    on && { backgroundColor: k.tint },
                    pressed && { opacity: metrics.pressedOpacity },
                  ]}
                >
                  <Text style={styles.emojiGlyph}>{e}</Text>
                </Pressable>
              );
            })}
          </View>
          {channelMeta?.emoji ? <TextButton label="Remove icon" tone="danger" center onPress={() => setEmoji(null)} /> : null}
        </SheetBody>
      </Sheet>

      {/* Pinned message preview (when the message isn't in the loaded window) */}
      <Sheet ref={pinnedSheetRef} title={previewTitle} scrollable onDismiss={() => setPinnedPreview(null)}>
        <SheetBody>
          {pinnedPreview && (
            <Card variant="notes">
              <Text style={[type.metaSemi, { color: k.text }]}>{getSenderName(pinnedPreview)}</Text>
              <MessageContent content={pinnedPreview.content} isOwn={false} theme={theme} />
            </Card>
          )}
        </SheetBody>
      </Sheet>

      {/* Full-screen attachment viewer */}
      <ImageViewerModal attachment={viewerAttachment} onClose={() => setViewerAttachment(null)} />
      <DocumentViewer document={openDoc} onClose={() => setOpenDoc(null)} />
    </KeyboardAvoidingView>
  );
}

const EM = metrics.messages;

const styles = StyleSheet.create({
  highlight: { borderRadius: radii.md },
  emojiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: EM.emojiGridGap, justifyContent: 'center' },
  emojiCell: { width: EM.emojiCell, height: EM.emojiCell, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  emojiGlyph: { fontSize: EM.emojiPick },
  container: { flex: 1 },
  skeletonThread: { flex: 1, paddingHorizontal: space.screenX, paddingTop: space.screenBottom, gap: metrics.sheet.gap },
  listWrap: { flex: 1 },
  messageList: { paddingHorizontal: space.screenX, paddingVertical: metrics.sheet.gap },
  messageListWide: { paddingHorizontal: metrics.messages.duoPadX, paddingVertical: metrics.messages.duoThreadPadY },
  olderSpinner: { paddingVertical: metrics.sheet.gap, alignItems: 'center' },
  dividerRow: { paddingVertical: metrics.messages.msgGap },
  seenRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.inlineSm, paddingTop: space.inlineSm },
  emptyThread: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: space.screenBottom * 2 },
  clientHint: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.inlineSm,
    paddingHorizontal: space.screenX,
    paddingVertical: space.inlineSm,
  },
});
