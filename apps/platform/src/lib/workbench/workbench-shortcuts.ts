import type { WorkbenchStore } from './workbench-store.svelte';

export type WorkbenchHistoryShortcut = 'undo' | 'redo' | null;
export type WorkbenchActionShortcut = 'undo' | 'redo' | 'save' | 'deselect' | null;

export interface HistoryShortcutTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

export interface HistoryShortcutEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  target?: EventTarget | HistoryShortcutTargetLike | null;
  composedPath?: () => readonly EventTarget[];
}

const EDITABLE_SHORTCUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const EDITABLE_SHORTCUT_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function isEditableShortcutTarget(node: unknown): boolean {
  if (!node || typeof node !== 'object') {
    return false;
  }
  const candidate = node as HistoryShortcutTargetLike;
  const tag = typeof candidate.tagName === 'string' ? candidate.tagName.toUpperCase() : '';
  if (EDITABLE_SHORTCUT_TAGS.has(tag) || candidate.isContentEditable === true) {
    return true;
  }
  const attr = candidate.getAttribute?.('contenteditable');
  if (attr !== null && attr !== undefined && attr.toLowerCase() !== 'false') {
    return true;
  }
  return Boolean(candidate.closest?.(EDITABLE_SHORTCUT_SELECTOR));
}

function detectMacPlatform(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
}

function hasPrimaryHistoryModifier(event: HistoryShortcutEventLike, isMac: boolean): boolean {
  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

function isShortcutEventSuppressed(event: HistoryShortcutEventLike, blocked: boolean): boolean {
  if (blocked || event.defaultPrevented) {
    return true;
  }
  return Boolean(event.isComposing) || event.altKey;
}

function hasNoEscapeModifiers(event: HistoryShortcutEventLike): boolean {
  return !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

export function resolveWorkbenchHistoryShortcut(
  event: HistoryShortcutEventLike,
  blocked: boolean,
  isMac = detectMacPlatform(),
): WorkbenchHistoryShortcut {
  if (isShortcutEventSuppressed(event, blocked)) {
    return null;
  }
  if (isEditableShortcutTarget(event.composedPath?.()[0] ?? event.target)) {
    return null;
  }
  if (!hasPrimaryHistoryModifier(event, isMac)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === 'z') {
    return event.shiftKey ? 'redo' : 'undo';
  }
  return !isMac && key === 'y' && !event.shiftKey ? 'redo' : null;
}

export function resolveWorkbenchShortcut(
  event: HistoryShortcutEventLike,
  blocked: boolean,
  isMac = detectMacPlatform(),
): WorkbenchActionShortcut {
  if (isShortcutEventSuppressed(event, blocked)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (hasPrimaryHistoryModifier(event, isMac) && !event.shiftKey && key === 's') {
    return 'save';
  }
  if (isEditableShortcutTarget(event.composedPath?.()[0] ?? event.target)) {
    return null;
  }
  if (key === 'escape' && hasNoEscapeModifiers(event)) {
    return 'deselect';
  }
  return resolveWorkbenchHistoryShortcut(event, blocked, isMac);
}

export function isWorkbenchHistoryShortcutBlocked(
  store: Pick<
    WorkbenchStore,
    | 'previewOpen'
    | 'metadataOpen'
    | 'settingsOpen'
    | 'historyOpen'
    | 'publicationOpen'
    | 'parameterReviewOpen'
    | 'dataStudioSlot'
    | 'instanceState'
    | 'loading'
    | 'savePending'
  >,
  active: boolean,
): boolean {
  const settingsDialogVisible = store.settingsOpen && !store.previewOpen;
  const primaryDialogOpen = store.previewOpen || store.metadataOpen || settingsDialogVisible;
  const visibleHistoryOpen = settingsDialogVisible && store.historyOpen;
  const secondaryDialogOpen =
    visibleHistoryOpen || store.publicationOpen || store.parameterReviewOpen;
  if (!active || primaryDialogOpen || secondaryDialogOpen) {
    return true;
  }
  const instanceOpen =
    Boolean(store.instanceState.document) ||
    store.instanceState.loading ||
    Boolean(store.instanceState.error);
  if (Boolean(store.dataStudioSlot) || instanceOpen) {
    return true;
  }
  return store.loading || store.savePending;
}
