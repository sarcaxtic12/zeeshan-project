export const SHORTCUTS_DISABLED_STORAGE_KEY = 'meridian:shortcutsDisabled';

export type ShortcutActionId =
  | 'open-search'
  | 'toggle-privacy'
  | 'go-feed'
  | 'go-stocks'
  | 'go-verify'
  | 'go-settings';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  keys: string;
  description: string;
  requiresModifier?: boolean;
}

export const SHORTCUT_REGISTRY: readonly ShortcutDefinition[] = [
  {
    id: 'open-search',
    keys: 'Ctrl/Cmd+K or /',
    description: 'Open quick search palette',
  },
  {
    id: 'toggle-privacy',
    keys: 'p',
    description: 'Toggle Privacy Mode (mask personal amounts)',
  },
  {
    id: 'go-feed',
    keys: 'g then f',
    description: 'Go to Verified Feed',
  },
  {
    id: 'go-stocks',
    keys: 'g then s',
    description: 'Go to Stocks & Holdings',
  },
  {
    id: 'go-verify',
    keys: 'g then v',
    description: 'Go to Verify Claim',
  },
  {
    id: 'go-settings',
    keys: 'g then ,',
    description: 'Go to Settings',
  },
];

const listeners = new Set<() => void>();

export function isShortcutsDisabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SHORTCUTS_DISABLED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setShortcutsDisabled(disabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SHORTCUTS_DISABLED_STORAGE_KEY, String(disabled));
    }
  } catch {
    // ignore storage failures
  }
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeShortcutsPreference(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * WCAG 2.1.4 Character Key Shortcuts: suppress all single-key and chorded
 * character shortcuts when focus is inside an editable field.
 */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as HTMLElement;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (el.isContentEditable) {
    return true;
  }
  if (typeof el.getAttribute === 'function') {
    const attr = el.getAttribute('contenteditable');
    if (attr !== null && attr !== 'false') {
      return true;
    }
  }
  return false;
}

export interface ShortcutHandlers {
  onOpenSearch: () => void;
  onTogglePrivacy: () => void;
  onNavigate: (path: string) => void;
}

export function createGlobalShortcutListener(
  handlers: ShortcutHandlers,
): (event: KeyboardEvent) => void {
  let pendingChord: 'g' | null = null;
  let chordTimer: ReturnType<typeof setTimeout> | null = null;

  const clearChord = () => {
    pendingChord = null;
    if (chordTimer !== null) {
      clearTimeout(chordTimer);
      chordTimer = null;
    }
  };

  return (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();

    // Modifier-based Ctrl/Cmd+K always works unless shortcuts are disabled
    if ((event.metaKey || event.ctrlKey) && !event.altKey && key === 'k') {
      if (isShortcutsDisabled()) return;
      event.preventDefault();
      clearChord();
      handlers.onOpenSearch();
      return;
    }

    // All character-key shortcuts respect WCAG 2.1.4 disable toggle & editable target suppression
    if (isShortcutsDisabled()) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isEditableEventTarget(event.target)) {
      clearChord();
      return;
    }

    if (pendingChord === 'g') {
      clearChord();
      if (key === 'f') {
        event.preventDefault();
        handlers.onNavigate('/');
      } else if (key === 's') {
        event.preventDefault();
        handlers.onNavigate('/stocks');
      } else if (key === 'v') {
        event.preventDefault();
        handlers.onNavigate('/verify');
      } else if (key === ',') {
        event.preventDefault();
        handlers.onNavigate('/settings');
      }
      return;
    }

    if (key === '/') {
      event.preventDefault();
      handlers.onOpenSearch();
      return;
    }

    if (key === 'p') {
      event.preventDefault();
      handlers.onTogglePrivacy();
      return;
    }

    if (key === 'g') {
      pendingChord = 'g';
      chordTimer = setTimeout(clearChord, 900);
    }
  };
}
