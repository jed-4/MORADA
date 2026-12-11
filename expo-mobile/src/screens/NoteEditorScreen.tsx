import { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  useColorScheme,
  SafeAreaView,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  Keyboard,
  Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Check, ChevronLeft, CircleAlert, Ellipsis, Image as ImageIcon } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest, uploadPhoto, getAuthedImageSource } from '../services/api';

import { useTheme, useColors, fonts, metrics, radii, size, space, type } from '../theme';
import type { TextInputInstance } from 'react-native';
import { readableFrame } from '../components/ui/ReadableColumn';
import { usePreventRemove } from '@react-navigation/native';
import { confirmDiscard } from '../lib/useDirtyGuard';
import { goBackOrHome, removeThisPage } from '../navigation/back';
import { useKeyboardAwareScroll } from '../lib/useKeyboardAwareScroll';
type Props = {
  navigation: any;
  route: any;
};

type BlockType = 'text' | 'h1' | 'h2' | 'bullet' | 'numbered' | 'todo' | 'divider' | 'image';

interface Block {
  id: string;
  type: BlockType;
  text: string;
  checked?: boolean;
  src?: string;
  uploading?: boolean;
}

let blockCounter = 0;
function makeBlockId(): string {
  blockCounter += 1;
  return `b-${Date.now()}-${blockCounter}`;
}

function defaultBlock(): Block {
  return { id: makeBlockId(), type: 'text', text: '' };
}

function blocksToHtml(blocks: Block[]): string {
  let html = '';
  let inUl = false;
  let inOl = false;
  let olIndex = 0;

  const closeList = () => {
    if (inUl) { html += '</ul>'; inUl = false; }
    if (inOl) { html += '</ol>'; inOl = false; olIndex = 0; }
  };

  for (const block of blocks) {
    if (block.type !== 'bullet' && inUl) closeList();
    if (block.type !== 'numbered' && inOl) closeList();

    switch (block.type) {
      case 'h1':
        html += `<h1>${escapeHtml(block.text)}</h1>`;
        break;
      case 'h2':
        html += `<h2>${escapeHtml(block.text)}</h2>`;
        break;
      case 'bullet':
        if (!inUl) { html += '<ul>'; inUl = true; }
        html += `<li>${escapeHtml(block.text)}</li>`;
        break;
      case 'numbered':
        if (!inOl) { html += '<ol>'; inOl = true; olIndex = 0; }
        olIndex++;
        html += `<li>${escapeHtml(block.text)}</li>`;
        break;
      case 'todo':
        html += `<ul data-type="taskList"><li data-type="taskItem" data-checked="${block.checked ? 'true' : 'false'}"><label><input type="checkbox" ${block.checked ? 'checked' : ''}><span></span></label><div>${escapeHtml(block.text)}</div></li></ul>`;
        break;
      case 'divider':
        html += '<hr>';
        break;
      case 'image':
        if (block.src) {
          html += `<img src="${escapeHtml(block.src)}" alt="${escapeHtml(block.text || '')}" />`;
          if (block.text) html += `<p data-image-caption="true"><em>${escapeHtml(block.text)}</em></p>`;
        }
        break;
      default:
        html += `<p>${escapeHtml(block.text) || '<br>'}</p>`;
    }
  }
  closeList();
  return html;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlToBlocks(html: string): Block[] {
  if (!html || html.trim().length === 0) return [defaultBlock()];

  const blocks: Block[] = [];
  let cursor = 0;

  const findClosingTag = (source: string, tag: string, startAfterOpen: number): { inner: string; endIdx: number } | null => {
    const closeTag = `</${tag}>`;
    const closeIdx = source.toLowerCase().indexOf(closeTag.toLowerCase(), startAfterOpen);
    if (closeIdx === -1) return null;
    return {
      inner: source.slice(startAfterOpen, closeIdx),
      endIdx: closeIdx + closeTag.length,
    };
  };

  while (cursor < html.length) {
    const remaining = html.slice(cursor);

    const imgMatch = remaining.match(/^[\s\n]*<img(\s[^>]*?)\s*\/?>/i);
    if (imgMatch) {
      const srcMatch = imgMatch[1].match(/src="([^"]*)"/i);
      const altMatch = imgMatch[1].match(/alt="([^"]*)"/i);
      let caption = altMatch ? altMatch[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"') : '';
      let advanceTo = remaining.indexOf(imgMatch[0]) + imgMatch[0].length;
      const afterImg = remaining.slice(advanceTo);
      const captionMatch = afterImg.match(/^[\s\n]*<p[^>]*data-image-caption="true"[^>]*><em>([\s\S]*?)<\/em><\/p>/i);
      if (captionMatch) {
        caption = stripTags(captionMatch[1]);
        advanceTo += afterImg.indexOf(captionMatch[0]) + captionMatch[0].length;
      } else if (!caption) {
        const fallbackCaption = afterImg.match(/^[\s\n]*<p[^>]*><em>([\s\S]*?)<\/em><\/p>/i);
        if (fallbackCaption) {
          caption = stripTags(fallbackCaption[1]);
          advanceTo += afterImg.indexOf(fallbackCaption[0]) + fallbackCaption[0].length;
        }
      }
      blocks.push({
        id: makeBlockId(),
        type: 'image',
        text: caption,
        src: srcMatch ? srcMatch[1].replace(/&amp;/g, '&') : '',
      });
      cursor += advanceTo;
      continue;
    }

    const openMatch = remaining.match(/^[\s\n]*<(h[1-3]|p|ul|ol|hr|blockquote)(\s[^>]*)?\s*\/?>/i);

    if (!openMatch) {
      const nextTagIdx = remaining.search(/<(h[1-3]|p|ul|ol|hr|blockquote|img)[\s>\/]/i);
      if (nextTagIdx > 0) {
        const skipped = remaining.slice(0, nextTagIdx).trim();
        if (skipped && !skipped.match(/^[\s\n]*$/)) {
          const plainText = stripTags(skipped);
          if (plainText) {
            blocks.push({ id: makeBlockId(), type: 'text', text: plainText });
          }
        }
        cursor += nextTagIdx;
        continue;
      }
      const leftover = stripTags(remaining).trim();
      if (leftover) {
        leftover.split('\n').filter(l => l.trim()).forEach(line => {
          blocks.push({ id: makeBlockId(), type: 'text', text: line });
        });
      }
      break;
    }

    const tag = openMatch[1].toLowerCase();
    const attrs = openMatch[2] || '';
    const fullOpenLen = openMatch[0].length;

    if (tag === 'hr') {
      blocks.push({ id: makeBlockId(), type: 'divider', text: '' });
      cursor += remaining.indexOf(openMatch[0]) + fullOpenLen;
      continue;
    }

    const afterOpen = cursor + remaining.indexOf(openMatch[0]) + fullOpenLen;
    const closed = findClosingTag(html, tag, afterOpen);
    if (!closed) {
      cursor = afterOpen;
      continue;
    }

    const inner = closed.inner;
    cursor = closed.endIdx;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      blocks.push({
        id: makeBlockId(),
        type: tag === 'h1' ? 'h1' : 'h2',
        text: stripTags(inner),
      });
    } else if (tag === 'p') {
      blocks.push({
        id: makeBlockId(),
        type: 'text',
        text: stripTags(inner).replace(/\n/g, ''),
      });
    } else if (tag === 'blockquote') {
      blocks.push({
        id: makeBlockId(),
        type: 'text',
        text: stripTags(inner),
      });
    } else if (tag === 'ul' || tag === 'ol') {
      const isTaskList = attrs.includes('data-type="taskList"') || inner.includes('data-type="taskItem"');

      if (isTaskList) {
        const taskItemRegex = /data-checked="(true|false)"[\s\S]*?<div>([\s\S]*?)<\/div>/gi;
        let taskMatch;
        while ((taskMatch = taskItemRegex.exec(inner)) !== null) {
          blocks.push({
            id: makeBlockId(),
            type: 'todo',
            text: stripTags(taskMatch[2]),
            checked: taskMatch[1] === 'true',
          });
        }
      } else {
        const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
        let liMatch;
        while ((liMatch = liRegex.exec(inner)) !== null) {
          blocks.push({
            id: makeBlockId(),
            type: tag === 'ul' ? 'bullet' : 'numbered',
            text: stripTags(liMatch[1]),
          });
        }
      }
    }
  }

  if (blocks.length === 0) {
    const plainText = stripTags(html).trim();
    if (plainText) {
      plainText.split('\n').filter(l => l.trim()).forEach((line) => {
        blocks.push({ id: makeBlockId(), type: 'text', text: line });
      });
    } else {
      blocks.push(defaultBlock());
    }
  }

  return blocks;
}

function stripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

// Detects HTML the flat block model can't losslessly represent. When this is
// true for a loaded note and the user hasn't made an edit, doSave preserves the
// original contentHtml (never rebuilds it from the lossy blocks) so web-authored
// formatting — inline marks, links, code/blockquote, H3+, tables, nested lists —
// survives a load -> autosave round-trip untouched.
//
// Constructs the mobile editor itself emits (task-list checkbox scaffolding and
// image-caption <em> wrappers) are stripped first so a mobile-authored note is
// never falsely flagged as "rich".
function htmlHasUnmodellableContent(html: string): boolean {
  if (!html) return false;

  const h = html
    .replace(/<p[^>]*data-image-caption="true"[^>]*>[\s\S]*?<\/p>/gi, '')
    .replace(/<input[^>]*>/gi, '')
    .replace(/<\/?(label|span)\b[^>]*>/gi, '');

  // Inline formatting marks (bold/italic/underline/strike/link/code/etc.) — the
  // \b anchor keeps <b> from matching <blockquote>/<br>, <u> from <ul>, and so on.
  if (/<(strong|em|mark|code|small|del|ins|sub|sup|b|i|u|s|a)\b/i.test(h)) return true;
  // Block-level constructs the parser can't model losslessly (pre/code blocks,
  // tables, H3-H6, figures).
  if (/<(pre|table|thead|tbody|tr|td|th|h[3-6]|figure|figcaption)\b/i.test(h)) return true;
  // Nested lists (a list item that itself contains another list).
  if (/<li\b[^>]*>[\s\S]*?<(ul|ol)\b/i.test(h)) return true;
  // Blockquotes (the parser flattens these into plain text blocks).
  if (/<blockquote\b/i.test(h)) return true;

  return false;
}

function blocksToPlainText(blocks: Block[]): string {
  return blocks
    .filter((b) => b.type !== 'divider')
    .map((b) => {
      if (b.type === 'image') return b.text ? `[Image: ${b.text}]` : '[Image]';
      return b.text;
    })
    .join('\n');
}

const TOOLBAR_ITEMS: { type: BlockType; label: string; icon: string }[] = [
  { type: 'text', label: 'Text', icon: 'text-outline' },
  { type: 'h1', label: 'H1', icon: 'text-outline' },
  { type: 'h2', label: 'H2', icon: 'text-outline' },
  { type: 'bullet', label: 'Bullet', icon: 'list-outline' },
  { type: 'numbered', label: '1.', icon: 'list-outline' },
  { type: 'todo', label: 'Todo', icon: 'checkbox-outline' },
  { type: 'divider', label: '---', icon: 'remove-outline' },
];

export default function NoteEditorScreen({ navigation, route }: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const { user } = useAuth();

  const noteId = route.params?.noteId || null;
  // When the editor is opened from a project's notes list, the auto-create POST
  // must tag the new note with that project (and 'project' scope) — otherwise a
  // note born here silently becomes personal and vanishes from the project.
  const noteProjectId: string | null = route.params?.projectId || null;

  const [title, setTitle] = useState('');
  const [blocks, setBlocks] = useState<Block[]>([defaultBlock()]);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(noteId);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [loadingNote, setLoadingNote] = useState(!!noteId);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [collapsedBlocks, setCollapsedBlocks] = useState<Record<string, boolean>>({});
  // True from the first keystroke until a save lands with nothing newer
  // waiting (debounce pending, save in flight, or last save failed). While
  // true, leaving the screen saves first — see usePreventRemove below.
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  // Set right before a deliberate exit that must NOT save (note deleted).
  const skipSaveOnLeaveRef = useRef(false);
  const leavingRef = useRef(false);
  // Keeps the line being typed above the keyboard AND the format toolbar that
  // sits on top of it (~50pt) — the toolbar only appears once the keyboard is
  // up, which shrinks the editor a second time.
  const noteKb = useKeyboardAwareScroll({ extraSpace: 66 });

  const toggleBlockCollapsed = (blockId: string) => {
    setCollapsedBlocks(prev => ({ ...prev, [blockId]: !prev[blockId] }));
  };

  const [visibility, setVisibility] = useState<'private' | 'team_only' | 'everyone'>(
    // A job's note is the team's unless you choose Just Me (Jed, Dec 1).
    noteProjectId ? 'team_only' : 'private',
  );

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRefs = useRef<Record<string, TextInputInstance | null>>({});
  const blocksRef = useRef(blocks);
  const titleRef = useRef(title);
  const savedNoteIdRef = useRef(savedNoteId);
  const visibilityRef = useRef(visibility);
  const isCreatingRef = useRef(false);
  // Data-loss guard: when a loaded note contains HTML the block model can't
  // faithfully represent, we must not clobber contentHtml with lossy block output
  // until the user actually edits. hasUnmodellableHtmlRef records that state at
  // load; userEditedRef flips true the moment any edit schedules a save.
  const hasUnmodellableHtmlRef = useRef(false);
  const userEditedRef = useRef(false);

  blocksRef.current = blocks;
  titleRef.current = title;
  savedNoteIdRef.current = savedNoteId;
  visibilityRef.current = visibility;

  const theme = useTheme();
  const k = useColors();
  // Revamp tokens: the page is bg, the toolbar sits on the same bg with a 1dp rule.
  const colors = {
    bg: k.bg,
    text: k.textLong,
    secondary: k.muted,
    border: k.border,
    accent: k.accent,
    placeholder: k.placeholderLarge,
    toolbarBg: k.bg,
    toolbarBorder: k.border,
    activeBtn: k.accent,
    inactiveBtn: k.faint,
    checkboxBg: k.border,
    checkboxChecked: k.accent,
    dividerColor: k.border,
    danger: k.danger,
  };

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
      // Flush (not just clear) any pending debounced save so a quick exit
      // doesn't silently drop the last edit. Fire-and-forget on unmount.
      flushPendingSaveRef.current();
    };
  }, []);

  // The note autosaves (1.5s after the last edit), so there's no "Discard
  // changes?" prompt. What was missing: leaving fired the pending save and
  // forgot about it — if it failed (no signal on site) the last edits were
  // lost silently, and a note whose last autosave had already failed was left
  // without retrying. Now leaving with anything unsaved (back button, swipe,
  // Android back) waits for the save; only if it fails does it ask.
  usePreventRemove(hasUnsavedEdits, ({ data }) => {
    if (skipSaveOnLeaveRef.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (leavingRef.current) return;
    leavingRef.current = true;
    (async () => {
      let result = await saveNowRef.current();
      // A first save (POST) is still creating the note — wait for it, then
      // save the latest edits on top.
      for (let i = 0; result === 'deferred' && i < 20; i++) {
        await new Promise(r => setTimeout(r, 300));
        result = await saveNowRef.current();
      }
      leavingRef.current = false;
      if (result === 'saved' || result === 'empty') {
        navigation.dispatch(data.action);
        return;
      }
      confirmDiscard(
        () => navigation.dispatch(data.action),
        "Your latest changes couldn't be saved — check your connection. Leave anyway and lose them?",
        'Note not saved',
      );
    })();
  });

  useEffect(() => {
    if (noteId) {
      loadNote(noteId);
    }
  }, [noteId]);

  // A load that failed while you were elsewhere is tried again when you come
  // back (the editor stays on its spinner: an empty one could overwrite the note).
  const loadFailedRef = useRef(false);
  useEffect(
    () => navigation.addListener('focus', () => {
      if (noteId && loadFailedRef.current) loadNote(noteId);
    }),
    [navigation, noteId],
  );

  const loadNote = async (id: string) => {
    setLoadingNote(true);
    loadFailedRef.current = false;
    // Fresh load: assume modellable until we inspect the HTML, and clear any
    // prior "user edited" state so a pristine open never rewrites contentHtml.
    hasUnmodellableHtmlRef.current = false;
    userEditedRef.current = false;
    try {
      const response = await apiRequest(`/api/notes/${id}`);
      const note = await response.json();
      setTitle(note.title === 'Untitled' ? '' : (note.title || ''));
      if (note.visibility === 'team_only' || note.visibility === 'everyone' || note.visibility === 'private') {
        setVisibility(note.visibility);
      }
      if (note.contentHtml) {
        hasUnmodellableHtmlRef.current = htmlHasUnmodellableContent(note.contentHtml);
        setBlocks(htmlToBlocks(note.contentHtml));
      } else if (note.content) {
        const lines = note.content.split('\n');
        setBlocks(
          lines.length > 0
            ? lines.map((l: string) => ({ id: makeBlockId(), type: 'text' as BlockType, text: l }))
            : [defaultBlock()]
        );
      } else {
        setBlocks([defaultBlock()]);
      }
      setLoadingNote(false);
    } catch (err) {
      loadFailedRef.current = true;
      // Gone, or looking at something else by now: don't kick you out of that.
      if (!navigation.isFocused()) return;
      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to load note.');
      goBackOrHome(navigation);
    }
  };

  const scheduleSave = useCallback(() => {
    // Every user edit funnels through here — record it so doSave knows the blocks
    // now reflect an intentional change and may safely be serialised back to HTML.
    userEditedRef.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaveStatus('idle');
    setHasUnsavedEdits(true);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      doSave();
    }, 1500);
  }, []);

  type SaveResult = 'saved' | 'empty' | 'deferred' | 'failed';
  // Nothing newer is waiting once this save lands -> the note is clean.
  const markCleanIfIdle = () => {
    if (!saveTimerRef.current) setHasUnsavedEdits(false);
  };

  const doSave = async (): Promise<SaveResult> => {
    const currentTitle = titleRef.current;
    const currentBlocks = blocksRef.current;
    const currentSavedId = savedNoteIdRef.current;

    if (!currentTitle.trim() && currentBlocks.every((b) => !b.text.trim() && b.type !== 'divider' && b.type !== 'image')) {
      markCleanIfIdle();
      return 'empty';
    }

    if (!currentSavedId && isCreatingRef.current) {
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        doSave();
      }, 500);
      return 'deferred';
    }

    const contentHtml = blocksToHtml(currentBlocks);
    const plainBody = blocksToPlainText(currentBlocks);
    const content = [currentTitle, plainBody].filter(Boolean).join('\n');
    const contentText = plainBody;

    // The block model can't faithfully round-trip this note's HTML (it has rich
    // content authored elsewhere) AND the user hasn't edited it here — so writing
    // block-generated HTML would permanently destroy that formatting. Persist the
    // title and plain-text mirrors (keeps search current) but leave the server's
    // original contentHtml untouched. Once the user edits, userEditedRef flips and
    // we resume serialising blocks normally.
    const preserveOriginalHtml = hasUnmodellableHtmlRef.current && !userEditedRef.current;

    setSaveStatus('saving');

    try {
      if (currentSavedId) {
        const patchBody: Record<string, unknown> = {
          title: currentTitle || 'Untitled',
          content,
          contentText,
        };
        if (!preserveOriginalHtml) patchBody.contentHtml = contentHtml;
        await apiRequest(`/api/notes/${currentSavedId}`, 'PATCH', patchBody);
        setSaveStatus('saved');
        markCleanIfIdle();
        return 'saved';
      } else {
        isCreatingRef.current = true;
        try {
          const response = await apiRequest('/api/notes', 'POST', {
            title: currentTitle || 'Untitled',
            content,
            contentHtml,
            contentText,
            type: 'note',
            ...(noteProjectId ? { scope: 'project', projectId: noteProjectId } : { scope: 'personal' }),
            visibility: visibilityRef.current,
            category: 'General',
            priority: 'low',
          });
          const newNote = await response.json();
          setSavedNoteId(newNote.id);
          savedNoteIdRef.current = newNote.id;
          setSaveStatus('saved');
          markCleanIfIdle();
          return 'saved';
        } finally {
          isCreatingRef.current = false;
        }
      }
    } catch {
      isCreatingRef.current = false;
      setSaveStatus('error');
      return 'failed';
    }
  };

  // Flush a pending debounced save immediately — used when leaving the screen
  // (unmount / beforeRemove) so the last edit isn't silently dropped.
  const flushPendingSave = () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      doSave();
    }
  };
  const flushPendingSaveRef = useRef(flushPendingSave);
  flushPendingSaveRef.current = flushPendingSave;

  // Leave path: cancel the debounce and save right now, whatever the state.
  const saveNow = (): Promise<SaveResult> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    return doSave();
  };
  const saveNowRef = useRef(saveNow);
  saveNowRef.current = saveNow;

  const updateTitle = (val: string) => {
    setTitle(val);
    scheduleSave();
  };

  const updateBlockText = (blockId: string, newText: string) => {
    const normalized = newText.replace(/\r\n/g, '\n');
    const nlIdx = normalized.indexOf('\n');
    if (nlIdx !== -1) {
      const lines = normalized.split('\n');
      const firstLine = lines[0];
      const remainingLines = lines.slice(1);
      const block = blocksRef.current.find((b) => b.id === blockId);
      if (!block) return;

      const isListType = block.type === 'bullet' || block.type === 'numbered' || block.type === 'todo';
      if (isListType && firstLine === '' && remainingLines.length === 1 && remainingLines[0] === '') {
        setBlocks((prev) => prev.map((b) => (b.id === blockId ? { ...b, type: 'text' as BlockType, text: '' } : b)));
        scheduleSave();
        return;
      }

      const nextType: BlockType = isListType ? block.type : 'text';
      const newBlocks: Block[] = remainingLines.map((line) => {
        const nb: Block = { id: makeBlockId(), type: nextType, text: line };
        if (nextType === 'todo') nb.checked = false;
        return nb;
      });
      const lastNewBlock = newBlocks[newBlocks.length - 1];

      setBlocks((prev) => {
        const idx = prev.findIndex((b) => b.id === blockId);
        const updated = prev.map((b) => (b.id === blockId ? { ...b, text: firstLine } : b));
        updated.splice(idx + 1, 0, ...newBlocks);
        return updated;
      });
      setTimeout(() => {
        if (lastNewBlock) {
          inputRefs.current[lastNewBlock.id]?.focus();
          setFocusedBlockId(lastNewBlock.id);
        }
      }, 50);
      scheduleSave();
      return;
    }

    setBlocks((prev) => prev.map((b) => (b.id === blockId ? { ...b, text: normalized } : b)));
    scheduleSave();
  };

  const updateBlockType = (blockId: string, type: BlockType) => {
    if (type === 'divider') {
      insertDividerAfter(blockId);
      return;
    }
    setBlocks((prev) => prev.map((b) => (b.id === blockId ? { ...b, type } : b)));
    scheduleSave();
  };

  const toggleTodoCheck = (blockId: string) => {
    setBlocks((prev) =>
      prev.map((b) => (b.id === blockId ? { ...b, checked: !b.checked } : b))
    );
    scheduleSave();
  };

  const insertDividerAfter = (afterId: string) => {
    const divBlock: Block = { id: makeBlockId(), type: 'divider', text: '' };
    const textBlock: Block = { id: makeBlockId(), type: 'text', text: '' };
    setBlocks((prev) => {
      const idx = prev.findIndex((b) => b.id === afterId);
      const updated = [...prev];
      updated.splice(idx + 1, 0, divBlock, textBlock);
      return updated;
    });
    setTimeout(() => {
      inputRefs.current[textBlock.id]?.focus();
      setFocusedBlockId(textBlock.id);
    }, 100);
    scheduleSave();
  };

  const removeBlock = (blockId: string) => {
    setBlocks((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((b) => b.id === blockId);
      const updated = prev.filter((b) => b.id !== blockId);
      const focusIdx = Math.max(0, idx - 1);
      setTimeout(() => {
        const focusBlock = updated[focusIdx];
        if (focusBlock && focusBlock.type !== 'divider') {
          inputRefs.current[focusBlock.id]?.focus();
          setFocusedBlockId(focusBlock.id);
        }
      }, 50);
      return updated;
    });
    scheduleSave();
  };

  const handleBlockKeyPress = (blockId: string, key: string) => {
    if (key === 'Backspace') {
      const block = blocksRef.current.find((b) => b.id === blockId);
      if (block && block.text === '' && blocksRef.current.length > 1) {
        removeBlock(blockId);
      }
    }
  };

  const getBlockStyle = (blockType: BlockType) => {
    switch (blockType) {
      case 'h1':
        return { fontSize: type.heading.fontSize, fontFamily: fonts.bold, lineHeight: type.headingSemi.lineHeight };
      case 'h2':
        return { fontSize: type.pageTitle.fontSize, fontFamily: fonts.semibold, lineHeight: type.pageTitle.lineHeight + space.inlineSm };
      default:
        return { fontSize: type.bodyLong.fontSize, fontFamily: fonts.regular, lineHeight: type.bodyLong.lineHeight };
    }
  };

  const getNumberForBlock = (blockId: string): number => {
    // Numbering restarts for each contiguous run of numbered blocks.
    let count = 0;
    for (const b of blocksRef.current) {
      if (b.type === 'numbered') count++;
      else count = 0;
      if (b.id === blockId) return count || 1;
    }
    return 1;
  };

  const renderBlock = (block: Block, index: number) => {
    if (block.type === 'divider') {
      return (
        <View key={block.id} style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: colors.dividerColor }]} />
          <TouchableOpacity
            style={styles.dividerDelete}
            onPress={() => removeBlock(block.id)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="close-circle" size={16} color={colors.placeholder} />
          </TouchableOpacity>
        </View>
      );
    }

    if (block.type === 'image') {
      const isCollapsed = !!collapsedBlocks[block.id];
      const displayName = block.text?.trim()
        || (block.src ? block.src.split('/').pop()?.split('?')[0] || 'Image' : 'Uploading...');

      if (isCollapsed) {
        return (
          <View key={block.id} style={[styles.imageBlockCollapsed, { borderColor: colors.border, backgroundColor: colors.toolbarBg }]}>
            <TouchableOpacity
              onPress={() => toggleBlockCollapsed(block.id)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="chevron-forward" size={16} color={colors.secondary} />
            </TouchableOpacity>
            <Ionicons name="image-outline" size={16} color={colors.accent} />
            <Text style={[styles.imageCollapsedName, { color: colors.text }]} numberOfLines={1}>{displayName}</Text>
            <TouchableOpacity
              onPress={() => {
                Alert.alert('Remove Image', 'Remove this image from the note?', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => removeBlock(block.id) },
                ]);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={16} color={colors.placeholder} />
            </TouchableOpacity>
          </View>
        );
      }

      return (
        <View key={block.id} style={[styles.imageBlock, { borderColor: colors.border }]}>
          {block.uploading ? (
            <View style={[styles.imagePlaceholder, { backgroundColor: colors.border }]}>
              <ActivityIndicator size="large" color={colors.accent} />
              <Text style={[styles.uploadingText, { color: colors.secondary }]}>Uploading...</Text>
            </View>
          ) : block.src ? (
            <Image
              // Resolves relative paths against our API host and attaches the
              // session header ONLY for our own host — never third parties.
              source={getAuthedImageSource(block.src)}
              style={styles.blockImage}
              resizeMode="cover"
            />
          ) : null}
          <View style={styles.imageCaptionRow}>
            <TextInput
              ref={(r) => { inputRefs.current[block.id] = r; }}
              style={[styles.imageCaption, { color: colors.secondary }]}
              placeholder="Add a caption..."
              placeholderTextColor={colors.placeholder}
              value={block.text}
              onChangeText={(val) => {
                setBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, text: val } : b)));
                scheduleSave();
              }}
              onFocus={() => { setFocusedBlockId(block.id); noteKb.onInputFocus(); }}
              multiline
              scrollEnabled={false}
              autoCapitalize="sentences"
              autoCorrect
            />
            <TouchableOpacity
              onPress={() => toggleBlockCollapsed(block.id)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="chevron-up" size={16} color={colors.secondary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                Alert.alert('Remove Image', 'Remove this image from the note?', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Remove', style: 'destructive', onPress: () => removeBlock(block.id) },
                ]);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close-circle" size={18} color={colors.placeholder} />
            </TouchableOpacity>
          </View>
        </View>
      );
    }

    const blockStyle = getBlockStyle(block.type);
    const prefix =
      block.type === 'bullet'
        ? '\u2022  '
        : block.type === 'numbered'
        ? `${getNumberForBlock(block.id)}.  `
        : '';

    return (
      <View key={block.id} style={styles.blockRow}>
        {block.type === 'todo' && (
          <TouchableOpacity
            onPress={() => toggleTodoCheck(block.id)}
            style={[
              styles.checkbox,
              {
                backgroundColor: block.checked ? colors.checkboxChecked : 'transparent',
                borderColor: block.checked ? colors.checkboxChecked : colors.secondary,
              },
            ]}
          >
            {block.checked && <Check size={size.icon.caret} color={k.onAccent} strokeWidth={metrics.iconStrokeActive} />}
          </TouchableOpacity>
        )}
        {prefix !== '' && (
          <Text
            style={[
              styles.blockPrefix,
              { color: colors.secondary, fontSize: blockStyle.fontSize },
            ]}
          >
            {prefix}
          </Text>
        )}
        <TextInput
          ref={(r) => { inputRefs.current[block.id] = r; }}
          style={[
            styles.blockInput,
            {
              color: block.type === 'todo' && block.checked ? colors.secondary : colors.text,
              fontSize: blockStyle.fontSize,
              fontFamily: blockStyle.fontFamily,
              lineHeight: blockStyle.lineHeight,
              textDecorationLine: block.type === 'todo' && block.checked ? 'line-through' : 'none',
            },
          ]}
          value={block.text}
          onChangeText={(val) => updateBlockText(block.id, val)}
          onKeyPress={({ nativeEvent }) => handleBlockKeyPress(block.id, nativeEvent.key)}
          onFocus={() => { setFocusedBlockId(block.id); noteKb.onInputFocus(); }}
          placeholder={
            index === 0 && blocks.length === 1
              ? 'Start writing...'
              : block.type === 'todo'
              ? 'To-do'
              : ''
          }
          placeholderTextColor={colors.placeholder}
          multiline
          scrollEnabled={false}
          // Prose: keep autocorrect on so the keyboard's dictation mic works.
          autoCapitalize="sentences"
          autoCorrect
        />
      </View>
    );
  };

  const VISIBILITY_LABELS: Record<string, string> = {
    private: 'Just Me (Private)',
    team_only: 'My Team',
    everyone: 'Everyone in Company',
  };

  const handleChangeVisibility = () => {
    const current = visibilityRef.current;
    Alert.alert(
      'Who can see this note?',
      `Currently: ${VISIBILITY_LABELS[current] || current}`,
      [
        {
          text: 'Just Me (Private)',
          onPress: () => applyVisibility('private'),
        },
        {
          text: 'My Team',
          onPress: () => applyVisibility('team_only'),
        },
        {
          text: 'Everyone in Company',
          onPress: () => applyVisibility('everyone'),
        },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const applyVisibility = async (newVisibility: 'private' | 'team_only' | 'everyone') => {
    setVisibility(newVisibility);
    const currentSavedId = savedNoteIdRef.current;
    if (currentSavedId) {
      try {
        await apiRequest(`/api/notes/${currentSavedId}`, 'PATCH', { visibility: newVisibility });
      } catch {
        // Non-critical — next auto-save will persist it
      }
    }
  };

  const handleTapBelow = () => {
    const lastBlock = blocks[blocks.length - 1];
    if (lastBlock && lastBlock.type === 'text' && lastBlock.text === '') {
      inputRefs.current[lastBlock.id]?.focus();
      setFocusedBlockId(lastBlock.id);
    } else {
      const newBlock = defaultBlock();
      setBlocks((prev) => [...prev, newBlock]);
      setTimeout(() => {
        inputRefs.current[newBlock.id]?.focus();
        setFocusedBlockId(newBlock.id);
      }, 50);
    }
  };

  const handleImagePick = () => pickImage('library');
  const handleCameraPick = () => pickImage('camera');

  const handleImageToolbar = () => {
    Alert.alert(
      'Add Photo',
      undefined,
      [
        { text: 'Choose from Library', onPress: () => pickImage('library') },
        { text: 'Take Photo', onPress: () => pickImage('camera') },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  const pickImage = async (source: 'library' | 'camera') => {
    try {
      if (source === 'library') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission Required', 'Please allow access to your photo library in Settings.');
          return;
        }
      } else {
        const { status } = await ImagePicker.requestCameraPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('Permission Required', 'Please allow camera access in Settings.');
          return;
        }
      }

      const imageBlock: Block = {
        id: makeBlockId(),
        type: 'image',
        text: '',
        uploading: true,
      };

      const focusedIdx = focusedBlockId
        ? blocksRef.current.findIndex((b) => b.id === focusedBlockId)
        : -1;
      const insertAfterIdx = focusedIdx >= 0 ? focusedIdx : blocksRef.current.length - 1;

      setBlocks((prev) => {
        const updated = [...prev];
        updated.splice(insertAfterIdx + 1, 0, imageBlock);
        return updated;
      });

      const result = source === 'library'
        ? await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: true,
            quality: 0.8,
          })
        : await ImagePicker.launchCameraAsync({
            allowsEditing: true,
            quality: 0.8,
          });

      if (result.canceled || !result.assets?.[0]) {
        setBlocks((prev) => prev.filter((b) => b.id !== imageBlock.id));
        return;
      }

      const imageUri = result.assets[0].uri;

      try {
        const { objectPath } = await uploadPhoto(imageUri);
        // Store the relative path — resolved to an absolute authed source at
        // render time (getAuthedImageSource) so stored HTML never bakes in a
        // host. Already-stored absolute URLs keep working the same way.
        setBlocks((prev) =>
          prev.map((b) =>
            b.id === imageBlock.id ? { ...b, src: objectPath, uploading: false } : b
          )
        );
        scheduleSave();
      } catch (uploadErr: unknown) {
        const uploadMsg = uploadErr instanceof Error ? uploadErr.message : undefined;
        Alert.alert('Upload Failed', uploadMsg || 'Could not upload the photo. Please try again.');
        setBlocks((prev) => prev.filter((b) => b.id !== imageBlock.id));
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : undefined;
      Alert.alert('Error', errMsg || 'Could not access photos. Please check permissions in Settings.');
    }
  };

  // Share into Morada (#44): photos shared from another app open a NEW note
  // with them as image blocks, uploaded the same way as a picked photo.
  const sharedImageUris: string[] | undefined = route.params?.sharedImageUris;
  const sharedHandledRef = useRef(false);
  useEffect(() => {
    if (sharedHandledRef.current || noteId || !sharedImageUris?.length) return;
    sharedHandledRef.current = true;
    navigation.setParams({ sharedImageUris: undefined });
    const added = sharedImageUris.map((uri) => ({ uri, block: { id: makeBlockId(), type: 'image' as const, text: '', uploading: true } }));
    setBlocks((prev) => {
      // Replace the lone empty starter block; otherwise add to the end.
      const start = prev.length === 1 && prev[0].type === 'text' && !prev[0].text ? [] : prev;
      return [...start, ...added.map((a) => a.block), defaultBlock()];
    });
    (async () => {
      let failed = 0;
      for (const { uri, block } of added) {
        try {
          const { objectPath } = await uploadPhoto(uri);
          setBlocks((prev) => prev.map((b) => (b.id === block.id ? { ...b, src: objectPath, uploading: false } : b)));
        } catch {
          failed += 1;
          setBlocks((prev) => prev.filter((b) => b.id !== block.id));
        }
      }
      if (failed < added.length) scheduleSave();
      if (failed) {
        Alert.alert('Upload Failed', `${failed === 1 ? 'A photo' : `${failed} photos`} couldn't be uploaded. Check your connection and add ${failed === 1 ? 'it' : 'them'} again.`);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const focusedBlock = blocks.find((b) => b.id === focusedBlockId);

  if (loadingNote) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]}>
        <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
          <TouchableOpacity onPress={() => goBackOrHome(navigation)} style={styles.backBtn} accessibilityRole="button" accessibilityLabel="Back">
            <ChevronLeft size={metrics.pageHeader.back} color={k.accent} strokeWidth={metrics.iconStroke} />
          </TouchableOpacity>
        </View>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]}>
      <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <ChevronLeft size={metrics.pageHeader.back} color={k.accent} strokeWidth={metrics.iconStroke} />
        </TouchableOpacity>
        <View style={styles.saveIndicator}>
          {saveStatus === 'saving' && (
            <>
              <ActivityIndicator size="small" color={colors.secondary} />
              <Text style={[styles.saveText, { color: colors.secondary }]}>Saving...</Text>
            </>
          )}
          {saveStatus === 'saved' && (
            <>
              <Check size={size.icon.meta} color={k.muted} strokeWidth={metrics.iconStroke} />
              <Text style={[styles.saveText, { color: k.muted }]}>Saved</Text>
            </>
          )}
          {saveStatus === 'error' && (
            <TouchableOpacity style={styles.saveIndicator} onPress={() => doSave()}>
              <CircleAlert size={size.icon.meta} color={k.danger} strokeWidth={metrics.iconStroke} />
              <Text style={[styles.saveText, { color: colors.danger }]}>Unsaved — tap to retry</Text>
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          onPress={handleImagePick}
          style={styles.attachBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <ImageIcon size={size.icon.header} color={k.icon} strokeWidth={metrics.iconStroke} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleChangeVisibility}
          style={styles.visibilityBtn}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons
            name={
              visibility === 'private'
                ? 'lock-closed-outline'
                : visibility === 'everyone'
                ? 'earth-outline'
                : 'people-outline'
            }
            size={16}
            color={visibility === 'private' ? colors.secondary : colors.accent}
          />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            if (savedNoteId) {
              Alert.alert('Note Options', undefined, [
                {
                  text: 'Pin / Unpin',
                  onPress: async () => {
                    try {
                      const noteRes = await apiRequest(`/api/notes/${savedNoteId}`);
                      const n = await noteRes.json();
                      await apiRequest(`/api/notes/${savedNoteId}`, 'PATCH', { pinned: !n.pinned });
                    } catch (err) {
                      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to update note.');
                    }
                  },
                },
                {
                  text: `Visibility: ${VISIBILITY_LABELS[visibility] || visibility}`,
                  onPress: handleChangeVisibility,
                },
                {
                  text: 'Archive',
                  onPress: async () => {
                    try {
                      await apiRequest(`/api/notes/${savedNoteId}/archive`, 'POST');
                      removeThisPage(navigation);
                    } catch (err) {
                      Alert.alert('Error', err instanceof Error ? err.message : 'Failed to archive note.');
                    }
                  },
                },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () => {
                    Alert.alert('Delete note?', 'This note will be permanently deleted.', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: async () => {
                          try {
                            await apiRequest(`/api/notes/${savedNoteId}`, 'DELETE');
                            // Don't flush a pending autosave into a deleted note.
                            if (saveTimerRef.current) {
                              clearTimeout(saveTimerRef.current);
                              saveTimerRef.current = null;
                            }
                            skipSaveOnLeaveRef.current = true;
                            removeThisPage(navigation);
                          } catch (err) {
                            Alert.alert('Error', err instanceof Error ? err.message : 'Failed to delete note.');
                          }
                        },
                      },
                    ]);
                  },
                },
                { text: 'Cancel', style: 'cancel' },
              ]);
            }
          }}
          style={styles.moreBtn}
        >
          <Ellipsis size={size.icon.header} color={k.icon} strokeWidth={metrics.iconStroke} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.editorContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          {...noteKb.scrollProps}
          style={styles.scrollView}
          contentContainerStyle={[styles.scrollContent, readableFrame]}
        >
          <TextInput
            style={[styles.titleInput, { color: colors.text }]}
            value={title}
            onChangeText={updateTitle}
            onFocus={noteKb.onInputFocus}
            placeholder="Untitled"
            placeholderTextColor={colors.placeholder}
            multiline
            autoCapitalize="sentences"
            autoCorrect
            returnKeyType="next"
            blurOnSubmit
            onSubmitEditing={() => {
              const firstBlock = blocks[0];
              if (firstBlock && firstBlock.type !== 'divider') {
                inputRefs.current[firstBlock.id]?.focus();
              }
            }}
          />
          {blocks.map((block, index) => renderBlock(block, index))}
          <TouchableOpacity
            style={styles.tapBelowZone}
            activeOpacity={1}
            onPress={handleTapBelow}
          />
        </ScrollView>

        <View style={[styles.toolbar, { backgroundColor: colors.toolbarBg, borderTopColor: colors.toolbarBorder }, !keyboardVisible && styles.toolbarHidden]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.toolbarContent}
            keyboardShouldPersistTaps="always"
          >
            {TOOLBAR_ITEMS.map((item) => {
              const isActive = focusedBlock?.type === item.type;
              return (
                <TouchableOpacity
                  key={item.type}
                  style={[
                    styles.toolbarBtn,
                    { backgroundColor: isActive ? colors.activeBtn + '33' : 'transparent' },
                  ]}
                  onPress={() => {
                    if (focusedBlockId) {
                      updateBlockType(focusedBlockId, item.type);
                    }
                  }}
                >
                  <Text style={[styles.toolbarLabel, { color: isActive ? colors.activeBtn : colors.inactiveBtn }]}>
                    {item.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <View style={[styles.toolbarDivider, { backgroundColor: colors.dividerColor }]} />
            <TouchableOpacity
              style={styles.toolbarBtn}
              onPress={handleImageToolbar}
            >
              <Ionicons name="image-outline" size={20} color={colors.inactiveBtn} />
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderBottomWidth: size.border,
  },
  backBtn: {
    padding: 8,
  },
  saveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    justifyContent: 'center',
  },
  saveText: { ...type.caption },
  moreBtn: {
    padding: 8,
  },
  visibilityBtn: {
    padding: 8,
  },
  editorContainer: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: { paddingHorizontal: space.screenX, paddingTop: space.section, flexGrow: 1 },
  titleInput: { ...type.title, marginBottom: space.section, minHeight: metrics.minHit },
  blockRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 2,
    minHeight: 32,
  },
  blockPrefix: {
    paddingTop: Platform.OS === 'ios' ? 0 : 2,
    fontFamily: fonts.medium,
    width: 24,
  },
  blockInput: {
    flex: 1,
    padding: 0,
    margin: 0,
    minHeight: 28,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: radii.xs + 1,
    borderWidth: metrics.checkbox.borderWidth,
    marginRight: 10,
    marginTop: 3,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  dividerLine: {
    height: 1,
    flex: 1,
  },
  dividerDelete: {
    marginLeft: 8,
    opacity: 0.6,
  },
  tapBelowZone: {
    minHeight: 300,
    flex: 1,
  },
  toolbar: {
    borderTopWidth: 1,
    paddingVertical: 6,
  },
  toolbarContent: {
    paddingHorizontal: 12,
    gap: 4,
    alignItems: 'center',
    flexGrow: 1,
  },
  toolbarBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    minWidth: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolbarLabel: { ...type.metaMedium },
  toolbarSpacer: {
    flex: 1,
    minWidth: 20,
  },
  attachBtn: {
    padding: 8,
  },
  toolbarDivider: {
    width: size.border,
    alignSelf: 'stretch',
    marginHorizontal: 6,
    opacity: 0.4,
  },
  toolbarHidden: {
    height: 0,
    overflow: 'hidden',
    borderTopWidth: 0,
  },
  imageBlock: {
    marginVertical: 8,
    borderRadius: 8,
    borderWidth: size.border,
    overflow: 'hidden',
  },
  imageBlockCollapsed: {
    marginVertical: 4,
    marginHorizontal: 0,
    borderRadius: 8,
    borderWidth: size.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  imageCollapsedName: { ...type.metaMedium, flex: 1 },
  imagePlaceholder: {
    height: 200,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
    gap: 8,
  },
  uploadingText: { ...type.metaMedium },
  blockImage: {
    width: '100%',
    height: 250,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
  },
  imageCaptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 8,
  },
  imageCaption: {
    flex: 1,
    fontSize: 13,
    fontStyle: 'italic',
    padding: 0,
    minHeight: 20,
  },
});
