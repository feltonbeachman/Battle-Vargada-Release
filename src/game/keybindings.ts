export type ControlActionId =
  | 'moveForward'
  | 'moveBack'
  | 'moveLeft'
  | 'moveRight'
  | 'jump'
  | 'useBound'
  | 'interact'
  | 'menu'
  | 'map'
  | 'worldMap'
  | 'cancel'
  | 'attackKey';

export type KeyBindings = Record<ControlActionId, string>;

export interface ControlActionMeta {
  id: ControlActionId;
  label: string;
}

export const KEYBINDINGS_STORAGE_KEY = 'battle_vargada_alpha010_keybindings';

export const DEFAULT_KEYBINDINGS: KeyBindings = {
  moveForward: 'KeyW',
  moveBack: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  jump: 'Space',
  useBound: 'KeyE',
  interact: 'KeyF',
  menu: 'KeyC',
  map: 'KeyV',
  worldMap: 'KeyX',
  cancel: 'KeyG',
  attackKey: 'KeyJ',
};

export const CONTROL_ACTION_LIST: ControlActionMeta[] = [
  { id: 'moveForward', label: 'MOVE FORWARD' },
  { id: 'moveBack', label: 'MOVE BACK' },
  { id: 'moveLeft', label: 'STRAFE LEFT' },
  { id: 'moveRight', label: 'STRAFE RIGHT' },
  { id: 'jump', label: 'JUMP' },
  { id: 'useBound', label: 'USE BOUND' },
  { id: 'interact', label: 'INTERACT' },
  { id: 'menu', label: 'MENU' },
  { id: 'map', label: 'LOCAL MAP' },
  { id: 'worldMap', label: 'WORLD MAP' },
  { id: 'cancel', label: 'CANCEL / PAUSE' },
  { id: 'attackKey', label: 'ATTACK KEY' },
];

const NON_REBINDABLE_CODES = new Set([
  '',
  'Escape',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'ContextMenu',
  'Unidentified',
]);

const SPECIAL_CODE_LABELS: Record<string, string> = {
  Space: 'SPACE',
  Tab: 'TAB',
  Enter: 'ENTER',
  Backspace: 'BKSP',
  ShiftLeft: 'L-SHIFT',
  ShiftRight: 'R-SHIFT',
  ControlLeft: 'L-CTRL',
  ControlRight: 'R-CTRL',
  AltLeft: 'L-ALT',
  AltRight: 'R-ALT',
  ArrowUp: 'UP',
  ArrowDown: 'DOWN',
  ArrowLeft: 'LEFT',
  ArrowRight: 'RIGHT',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

export function isRebindableKeyCode(code: string): boolean {
  if (typeof code !== 'string') return false;
  return !NON_REBINDABLE_CODES.has(code.trim());
}

export function formatKeyCodeLabel(code: string): string {
  if (!code) return '?';
  if (SPECIAL_CODE_LABELS[code]) return SPECIAL_CODE_LABELS[code];
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad')) {
    return `NUM ${code.slice(6).toUpperCase()}`;
  }
  return code.toUpperCase();
}

export function sanitizeKeyBindings(raw: unknown): KeyBindings {
  const next: KeyBindings = { ...DEFAULT_KEYBINDINGS };
  if (!raw || typeof raw !== 'object') return next;
  const rec = raw as Record<string, unknown>;
  const used = new Set<string>();
  const actionIds = Object.keys(DEFAULT_KEYBINDINGS) as ControlActionId[];
  for (const id of actionIds) {
    const val = rec[id];
    if (typeof val === 'string' && isRebindableKeyCode(val) && !used.has(val)) {
      next[id] = val;
      used.add(val);
    } else {
      used.add(next[id]);
    }
  }
  // Ensure uniqueness if a valid override collided with a later default
  const seen = new Set<string>();
  for (const id of actionIds) {
    if (seen.has(next[id])) {
      // Find an unused default code
      const fallback = actionIds
        .map((k) => DEFAULT_KEYBINDINGS[k])
        .find((c) => !seen.has(c));
      if (fallback) next[id] = fallback;
    }
    seen.add(next[id]);
  }
  return next;
}

export function rebindControlAction(
  current: KeyBindings,
  action: ControlActionId,
  newCode: string,
): KeyBindings {
  if (!isRebindableKeyCode(newCode)) return current;
  if (current[action] === newCode) return current;
  const next: KeyBindings = { ...current };
  const prevCode = current[action];
  const actionIds = Object.keys(DEFAULT_KEYBINDINGS) as ControlActionId[];
  for (const otherId of actionIds) {
    if (otherId !== action && next[otherId] === newCode) {
      next[otherId] = prevCode;
    }
  }
  next[action] = newCode;
  return next;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadKeyBindings(storage?: StorageLike | null): KeyBindings {
  const s = resolveStorage(storage);
  if (!s) return { ...DEFAULT_KEYBINDINGS };
  try {
    const raw = s.getItem(KEYBINDINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_KEYBINDINGS };
    return sanitizeKeyBindings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_KEYBINDINGS };
  }
}

export function saveKeyBindings(bindings: KeyBindings, storage?: StorageLike | null): void {
  const s = resolveStorage(storage);
  if (!s) return;
  try {
    s.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Ignore quota or storage restriction errors
  }
}

export function resetKeyBindings(storage?: StorageLike | null): KeyBindings {
  const s = resolveStorage(storage);
  try {
    s?.removeItem(KEYBINDINGS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return { ...DEFAULT_KEYBINDINGS };
}

export function isBoundKey(bindings: KeyBindings, action: ControlActionId, code: string): boolean {
  return bindings[action] === code;
}

export function isDefaultKeyBindings(bindings: KeyBindings): boolean {
  const actionIds = Object.keys(DEFAULT_KEYBINDINGS) as ControlActionId[];
  return actionIds.every((id) => bindings[id] === DEFAULT_KEYBINDINGS[id]);
}
