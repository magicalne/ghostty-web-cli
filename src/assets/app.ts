import { FitAddon, Ghostty, Terminal } from 'ghostty-web';

const RECONNECT_DELAY_MS = 1000;
const TERMINAL_BACKGROUND = '#000000';
const TERMINAL_FOREGROUND = '#e5e7eb';
const TERMINAL_FONT_SIZE = 14;
const TERMINAL_SYMBOL_FONT_FAMILY = '"Symbols Nerd Font Mono"';
const TERMINAL_FONT_FAMILY =
  `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", ${TERMINAL_SYMBOL_FONT_FAMILY}, monospace`;
const MOBILE_PHONE_MAX_EDGE_PX = 900;
const MOBILE_KEYBOARD_OPEN_THRESHOLD_PX = 120;
const MOBILE_REPEAT_INITIAL_DELAY_MS = 325;
const MOBILE_REPEAT_INTERVAL_MS = 70;
const LANDSCAPE_OPEN_STORAGE_KEY = 'ghostty-web-cli.mobile.landscape-open';
const PREFIX_PRESET_STORAGE_KEY = 'ghostty-web-cli.mobile.tmux-prefix';
const SESSION_ID_STORAGE_KEY = 'ghostty-web-cli.session.id';
const TABS_STORAGE_KEY = 'ghostty-web-cli.tabs';

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export type Orientation = 'portrait' | 'landscape';
export type MobileMode = 'closed' | 'open' | 'fallback';
export type ModifierMode = 'off' | 'armed' | 'locked';
export type ModifierName = 'ctrl' | 'alt' | 'shift';
export type KeyboardLayer = 'alpha' | 'symbols' | 'tmux';
export type TmuxPrefixPreset = 'ctrl-a' | 'ctrl-b' | 'ctrl-space';

export type TabLabelSource = 'generated' | 'terminal';

export interface SavedTab {
  id: string;
  label: string;
  labelSource: TabLabelSource;
}

export interface TabsDocument {
  activeTabId: string;
  nextGeneratedIndex: number;
  tabs: SavedTab[];
}

const MODIFIER_NAMES = ['ctrl', 'alt', 'shift'] as const;
const LAYER_NAMES = ['alpha', 'symbols', 'tmux'] as const;

interface KeyboardKeyDefinition {
  key: string;
  code: string;
}

const SPECIAL_KEY_DEFINITIONS = {
  escape: { key: 'Escape', code: 'Escape' },
  tab: { key: 'Tab', code: 'Tab' },
  enter: { key: 'Enter', code: 'Enter' },
  backspace: { key: 'Backspace', code: 'Backspace' },
  home: { key: 'Home', code: 'Home' },
  end: { key: 'End', code: 'End' },
  'page-up': { key: 'PageUp', code: 'PageUp' },
  'page-down': { key: 'PageDown', code: 'PageDown' },
  'arrow-up': { key: 'ArrowUp', code: 'ArrowUp' },
  'arrow-down': { key: 'ArrowDown', code: 'ArrowDown' },
  'arrow-left': { key: 'ArrowLeft', code: 'ArrowLeft' },
  'arrow-right': { key: 'ArrowRight', code: 'ArrowRight' },
} as const;

export type SpecialKeyAction = keyof typeof SPECIAL_KEY_DEFINITIONS;

const SPECIAL_KEY_BY_KEY: Partial<Record<string, SpecialKeyAction>> = {
  Escape: 'escape',
  Tab: 'tab',
  Enter: 'enter',
  Backspace: 'backspace',
  Home: 'home',
  End: 'end',
  PageUp: 'page-up',
  PageDown: 'page-down',
  ArrowUp: 'arrow-up',
  ArrowDown: 'arrow-down',
  ArrowLeft: 'arrow-left',
  ArrowRight: 'arrow-right',
};

const REPEATABLE_SPECIAL_KEYS = new Set<SpecialKeyAction>([
  'backspace',
  'home',
  'end',
  'page-up',
  'page-down',
  'arrow-up',
  'arrow-down',
  'arrow-left',
  'arrow-right',
]);

const TMUX_PANE_DIRECTION_SEQUENCES = {
  'pane-left': '\u001b[D',
  'pane-up': '\u001b[A',
  'pane-down': '\u001b[B',
  'pane-right': '\u001b[C',
} as const;

const TMUX_ACTION_DEFINITIONS = {
  prefix: { label: 'Prefix', sequence: '', ariaLabel: 'Send tmux prefix' },
  'split-horizontal': { label: 'Split H', sequence: '"', ariaLabel: 'Split tmux pane horizontally' },
  'split-vertical': { label: 'Split V', sequence: '%', ariaLabel: 'Split tmux pane vertically' },
  'pane-left': { label: '←', sequence: TMUX_PANE_DIRECTION_SEQUENCES['pane-left'], ariaLabel: 'Pane left' },
  'pane-up': { label: '↑', sequence: TMUX_PANE_DIRECTION_SEQUENCES['pane-up'], ariaLabel: 'Pane up' },
  'pane-down': { label: '↓', sequence: TMUX_PANE_DIRECTION_SEQUENCES['pane-down'], ariaLabel: 'Pane down' },
  'pane-right': { label: '→', sequence: TMUX_PANE_DIRECTION_SEQUENCES['pane-right'], ariaLabel: 'Pane right' },
  'pane-next': { label: 'Pane', sequence: 'o', ariaLabel: 'Next tmux pane' },
  'window-list': { label: 'Wins', sequence: 'w', ariaLabel: 'List tmux windows' },
  'new-window': { label: 'New', sequence: 'c', ariaLabel: 'Create tmux window' },
  'copy-mode': { label: 'Copy', sequence: '[', ariaLabel: 'Enter tmux copy mode' },
  'window-prev': { label: 'Win ←', sequence: 'p', ariaLabel: 'Previous tmux window' },
  'window-next': { label: 'Win →', sequence: 'n', ariaLabel: 'Next tmux window' },
  'window-last': { label: 'Last', sequence: 'l', ariaLabel: 'Last tmux window' },
  'detach-client': { label: 'Detach', sequence: 'd', ariaLabel: 'Detach tmux client' },
} as const;

export type TmuxAction = keyof typeof TMUX_ACTION_DEFINITIONS;

const DEFAULT_MODIFIER_STATE: ModifierState = {
  ctrl: 'off',
  alt: 'off',
  shift: 'off',
};

const DEFAULT_MOBILE_PREFERENCES: MobileKeyboardPreferences = {
  landscapeOpen: true,
  prefixPreset: 'ctrl-space',
};

export interface ModifierState {
  ctrl: ModifierMode;
  alt: ModifierMode;
  shift: ModifierMode;
}

export interface MobileDeviceSnapshot {
  maxTouchPoints: number;
  coarsePointer: boolean;
  viewportWidth: number;
  viewportHeight: number;
}

export interface OrientationSnapshot {
  viewportWidth: number;
  viewportHeight: number;
}

export interface ViewportSnapshot {
  maxViewportHeight: number;
  viewportHeight: number;
}

export interface ViewportState {
  maxViewportHeight: number;
  viewportHeight: number;
  keyboardOpen: boolean;
}

export interface MobileKeyboardPreferences {
  landscapeOpen: boolean;
  prefixPreset: TmuxPrefixPreset;
}

export interface MobileKeyboardState {
  enabled: boolean;
  orientation: Orientation;
  portraitOpen: boolean;
  landscapeOpen: boolean;
  fallbackActive: boolean;
  activeLayer: KeyboardLayer;
  modifierState: ModifierState;
  prefixPreset: TmuxPrefixPreset;
}

export interface TextKeyDefinition {
  normal: string;
  shifted?: string;
  label?: string;
  className?: string;
  ariaLabel?: string;
}

export interface ResolvedTextKey {
  output: string;
  label: string;
  ariaLabel?: string;
}

export type RepeatableInput =
  | { kind: 'text' }
  | { kind: 'special'; action: SpecialKeyAction }
  | { kind: 'tmux'; action: TmuxAction };

type DeckKeyDefinition =
  | ({ kind: 'text' } & TextKeyDefinition)
  | {
      kind: 'special';
      action: SpecialKeyAction;
      label: string;
      className?: string;
      ariaLabel?: string;
    }
  | {
      kind: 'tmux';
      action: TmuxAction;
      label?: string;
      className?: string;
      ariaLabel?: string;
    };

type LayerLayout = readonly (readonly DeckKeyDefinition[])[];

interface MobileControllerOptions {
  appRoot: HTMLElement;
  terminalRoot: HTMLElement;
  terminal: Terminal;
  fitAddon: FitAddon;
  sendData: (data: string) => void;
}

interface SyntheticKeyRequest extends KeyboardKeyDefinition {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

type MobileDispatch =
  | { kind: 'modifier'; modifier: ModifierName }
  | { kind: 'special'; action: SpecialKeyAction }
  | { kind: 'tmux'; action: TmuxAction }
  | { kind: 'text'; text: string }
  | { kind: 'fallback' };

interface ActiveRepeat {
  dispatch: Extract<MobileDispatch, { kind: 'special' | 'tmux' | 'text' }>;
  timeoutId: number;
  intervalId: number | null;
}

function letterKey(letter: string): DeckKeyDefinition {
  return { kind: 'text', normal: letter, shifted: letter.toUpperCase() };
}

function textKey(normal: string, shifted?: string, options: Omit<TextKeyDefinition, 'normal' | 'shifted'> = {}): DeckKeyDefinition {
  return {
    kind: 'text',
    normal,
    shifted,
    ...options,
  };
}

function actionKey(
  action: SpecialKeyAction,
  label: string,
  options: { className?: string; ariaLabel?: string } = {},
): DeckKeyDefinition {
  return {
    kind: 'special',
    action,
    label,
    className: options.className,
    ariaLabel: options.ariaLabel,
  };
}

function tmuxKey(action: TmuxAction, options: { label?: string; className?: string; ariaLabel?: string } = {}): DeckKeyDefinition {
  const definition = TMUX_ACTION_DEFINITIONS[action];
  return {
    kind: 'tmux',
    action,
    label: options.label ?? definition.label,
    className: options.className ?? 'mobile-key--tmux',
    ariaLabel: options.ariaLabel ?? definition.ariaLabel,
  };
}

const LAYER_LAYOUTS: Record<KeyboardLayer, LayerLayout> = {
  alpha: [
    [
      letterKey('q'),
      letterKey('w'),
      letterKey('e'),
      letterKey('r'),
      letterKey('t'),
      letterKey('y'),
      letterKey('u'),
      letterKey('i'),
      letterKey('o'),
      letterKey('p'),
    ],
    [
      letterKey('a'),
      letterKey('s'),
      letterKey('d'),
      letterKey('f'),
      letterKey('g'),
      letterKey('h'),
      letterKey('j'),
      letterKey('k'),
      letterKey('l'),
      actionKey('backspace', '⌫', { ariaLabel: 'Backspace' }),
    ],
    [
      letterKey('z'),
      letterKey('x'),
      letterKey('c'),
      letterKey('v'),
      letterKey('b'),
      letterKey('n'),
      letterKey('m'),
      textKey(';', ':'),
      textKey('/', '?'),
      actionKey('enter', '↵', { ariaLabel: 'Enter' }),
    ],
    [
      textKey(',', '<'),
      textKey('.', '>'),
      textKey(' ', ' ', { label: 'Space', className: 'mobile-key--space', ariaLabel: 'Space' }),
      actionKey('arrow-left', '←', { ariaLabel: 'Arrow left' }),
      actionKey('arrow-down', '↓', { ariaLabel: 'Arrow down' }),
      actionKey('arrow-up', '↑', { ariaLabel: 'Arrow up' }),
      actionKey('arrow-right', '→', { ariaLabel: 'Arrow right' }),
    ],
  ],
  symbols: [
    [
      textKey('1', '!'),
      textKey('2', '@'),
      textKey('3', '#'),
      textKey('4', '$'),
      textKey('5', '%'),
      textKey('6', '^'),
      textKey('7', '&'),
      textKey('8', '*'),
      textKey('9', '('),
      textKey('0', ')'),
    ],
    [
      textKey('[', '{'),
      textKey(']', '}'),
      textKey('\\', '|'),
      textKey('=', '+'),
      textKey('-', '_'),
      textKey(';', ':'),
      textKey("'", '"'),
      textKey('/', '?'),
      textKey('`', '~'),
      actionKey('backspace', '⌫', { ariaLabel: 'Backspace' }),
    ],
    [
      textKey('(', '<'),
      textKey(')', '>'),
      textKey('$', '$'),
      textKey('%', '%'),
      textKey('&', '&'),
      textKey('*', '*'),
      textKey('+', '+'),
      textKey('#', '#'),
      textKey('?', '?'),
      actionKey('enter', '↵', { ariaLabel: 'Enter' }),
    ],
    [
      textKey('@', '@'),
      textKey('!', '!'),
      textKey(' ', ' ', { label: 'Space', className: 'mobile-key--space', ariaLabel: 'Space' }),
      actionKey('arrow-left', '←', { ariaLabel: 'Arrow left' }),
      actionKey('arrow-down', '↓', { ariaLabel: 'Arrow down' }),
      actionKey('arrow-up', '↑', { ariaLabel: 'Arrow up' }),
      actionKey('arrow-right', '→', { ariaLabel: 'Arrow right' }),
    ],
  ],
  tmux: [
    [tmuxKey('pane-left'), tmuxKey('pane-up'), tmuxKey('pane-down'), tmuxKey('pane-right'), tmuxKey('pane-next')],
    [tmuxKey('window-prev'), tmuxKey('window-next'), tmuxKey('window-last'), tmuxKey('window-list')],
    [tmuxKey('split-horizontal'), tmuxKey('split-vertical'), tmuxKey('new-window'), tmuxKey('copy-mode'), tmuxKey('detach-client')],
  ],
};

export function isPhoneSizedTouchDevice(snapshot: MobileDeviceSnapshot): boolean {
  const hasTouchInput = snapshot.maxTouchPoints > 0 || snapshot.coarsePointer;
  const shortestEdge = Math.min(snapshot.viewportWidth, snapshot.viewportHeight);
  return hasTouchInput && shortestEdge <= MOBILE_PHONE_MAX_EDGE_PX;
}

export function deriveOrientation(snapshot: OrientationSnapshot): Orientation {
  return snapshot.viewportWidth > snapshot.viewportHeight ? 'landscape' : 'portrait';
}

export function parseLandscapeOpenPreference(value: string | null | undefined): boolean {
  return value === 'false' ? false : DEFAULT_MOBILE_PREFERENCES.landscapeOpen;
}

export function parseTmuxPrefixPreset(value: string | null | undefined): TmuxPrefixPreset {
  switch (value) {
    case 'ctrl-a':
    case 'ctrl-b':
    case 'ctrl-space':
      return value;
    default:
      return DEFAULT_MOBILE_PREFERENCES.prefixPreset;
  }
}

export function createMobileKeyboardState(options: {
  enabled: boolean;
  orientation: Orientation;
  preferences?: Partial<MobileKeyboardPreferences>;
}): MobileKeyboardState {
  const preferences = {
    ...DEFAULT_MOBILE_PREFERENCES,
    ...options.preferences,
  };

  return {
    enabled: options.enabled,
    orientation: options.orientation,
    portraitOpen: false,
    landscapeOpen: preferences.landscapeOpen,
    fallbackActive: false,
    activeLayer: 'alpha',
    modifierState: { ...DEFAULT_MODIFIER_STATE },
    prefixPreset: preferences.prefixPreset,
  };
}

export function deriveMobileMode(
  state: Pick<MobileKeyboardState, 'enabled' | 'orientation' | 'portraitOpen' | 'landscapeOpen' | 'fallbackActive'>,
): MobileMode {
  if (!state.enabled) {
    return 'closed';
  }

  if (state.fallbackActive) {
    return 'fallback';
  }

  const open = state.orientation === 'landscape' ? state.landscapeOpen : state.portraitOpen;
  return open ? 'open' : 'closed';
}

export function setMobileOrientation(state: MobileKeyboardState, orientation: Orientation): MobileKeyboardState {
  return state.orientation === orientation ? state : { ...state, orientation };
}

export function setKeyboardVisibility(state: MobileKeyboardState, open: boolean): MobileKeyboardState {
  if (state.orientation === 'landscape') {
    if (state.landscapeOpen === open && !state.fallbackActive) {
      return state;
    }

    return {
      ...state,
      landscapeOpen: open,
      fallbackActive: open ? state.fallbackActive : false,
    };
  }

  if (state.portraitOpen === open && !state.fallbackActive) {
    return state;
  }

  return {
    ...state,
    portraitOpen: open,
    fallbackActive: open ? state.fallbackActive : false,
  };
}

export function setNativeFallbackActive(state: MobileKeyboardState, fallbackActive: boolean): MobileKeyboardState {
  return state.fallbackActive === fallbackActive ? state : { ...state, fallbackActive };
}



export function selectKeyboardLayer(state: MobileKeyboardState, layer: KeyboardLayer): MobileKeyboardState {
  return state.activeLayer === layer ? state : { ...state, activeLayer: layer };
}

export function setTmuxPrefixPreset(state: MobileKeyboardState, prefixPreset: TmuxPrefixPreset): MobileKeyboardState {
  return state.prefixPreset === prefixPreset ? state : { ...state, prefixPreset };
}

export function advanceModifierMode(mode: ModifierMode): ModifierMode {
  switch (mode) {
    case 'off':
      return 'armed';
    case 'armed':
      return 'locked';
    case 'locked':
      return 'off';
  }
}

export function toggleModifierState(state: ModifierState, modifier: ModifierName): ModifierState {
  const nextMode = advanceModifierMode(state[modifier]);
  return nextMode === state[modifier] ? state : { ...state, [modifier]: nextMode };
}

export function consumeModifierState(state: ModifierState): ModifierState {
  const nextState: ModifierState = {
    ctrl: state.ctrl === 'armed' ? 'off' : state.ctrl,
    alt: state.alt === 'armed' ? 'off' : state.alt,
    shift: state.shift === 'armed' ? 'off' : state.shift,
  };

  return nextState.ctrl === state.ctrl && nextState.alt === state.alt && nextState.shift === state.shift
    ? state
    : nextState;
}

export function applyTextModifiers(text: string, state: ModifierState): { data: string; nextState: ModifierState } {
  if (text.length === 0) {
    return { data: '', nextState: state };
  }

  const ctrlActive = state.ctrl !== 'off';
  const altActive = state.alt !== 'off';

  if (!ctrlActive && !altActive) {
    return { data: text, nextState: consumeModifierState(state) };
  }

  let data = '';
  for (const character of text) {
    let chunk = ctrlActive ? encodeCtrlCharacter(character) ?? character : character;
    if (altActive) {
      chunk = `\x1B${chunk}`;
    }

    data += chunk;
  }

  return { data, nextState: consumeModifierState(state) };
}

export function resolveTextKey(key: TextKeyDefinition, shiftMode: ModifierMode): ResolvedTextKey {
  const shiftedOutput = key.shifted ?? (key.normal.length === 1 ? key.normal.toUpperCase() : key.normal);
  const useShift = shiftMode !== 'off' && shiftedOutput !== key.normal;
  return {
    output: useShift ? shiftedOutput : key.normal,
    label: key.label ?? (useShift ? shiftedOutput : key.normal),
    ariaLabel: key.ariaLabel,
  };
}

export function encodeTmuxPrefixPreset(prefixPreset: TmuxPrefixPreset): string {
  switch (prefixPreset) {
    case 'ctrl-a':
      return '\u0001';
    case 'ctrl-b':
      return '\u0002';
    case 'ctrl-space':
      return '\u0000';
  }
}

export function formatTmuxPrefixPreset(prefixPreset: TmuxPrefixPreset): string {
  switch (prefixPreset) {
    case 'ctrl-a':
      return 'Ctrl-A';
    case 'ctrl-b':
      return 'Ctrl-B';
    case 'ctrl-space':
      return 'Ctrl-Space';
  }
}

export function encodeTmuxAction(action: TmuxAction, prefixPreset: TmuxPrefixPreset): string {
  const prefix = encodeTmuxPrefixPreset(prefixPreset);
  if (action === 'prefix') {
    return prefix;
  }

  return prefix + TMUX_ACTION_DEFINITIONS[action].sequence;
}

export function isRepeatableInput(input: RepeatableInput): boolean {
  return input.kind === 'special' && REPEATABLE_SPECIAL_KEYS.has(input.action);
}

export function deriveViewportState(snapshot: ViewportSnapshot): ViewportState {
  const maxViewportHeight = Math.max(snapshot.maxViewportHeight, snapshot.viewportHeight);
  return {
    maxViewportHeight,
    viewportHeight: snapshot.viewportHeight,
    keyboardOpen: maxViewportHeight - snapshot.viewportHeight >= MOBILE_KEYBOARD_OPEN_THRESHOLD_PX,
  };
}

async function loadTerminalSymbolFont(): Promise<void> {
  const fontSet = document.fonts;
  if (fontSet === undefined) {
    return;
  }

  try {
    await fontSet.load(`${TERMINAL_FONT_SIZE}px ${TERMINAL_SYMBOL_FONT_FAMILY}`, '\uE0B0');
  } catch {
    // Ignore font loading failures and fall back to system fonts.
  }
}

export function generateTabLabel(index: number): string {
  return `Tab ${index}`;
}

export function createInitialTabsDocument(existingSessionId?: string): TabsDocument {
  const id = existingSessionId ?? uuid();
  return {
    activeTabId: id,
    nextGeneratedIndex: 2,
    tabs: [{ id, label: generateTabLabel(1), labelSource: 'generated' }],
  };
}

export function migrateSessionToTabs(sessionId: string | null): TabsDocument {
  if (sessionId) {
    return createInitialTabsDocument(sessionId);
  }
  return createInitialTabsDocument();
}

export function readTabsDocument(): TabsDocument | null {
  const raw = readStorageItem(TABS_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  try {
    const doc = JSON.parse(raw);
    if (
      typeof doc === 'object' && doc !== null &&
      typeof doc.activeTabId === 'string' &&
      typeof doc.nextGeneratedIndex === 'number' &&
      Array.isArray(doc.tabs)
    ) {
      return doc as TabsDocument;
    }
  } catch {
    // Invalid JSON — treat as absent.
  }

  return null;
}

export function writeTabsDocument(doc: TabsDocument): void {
  writeStorageItem(TABS_STORAGE_KEY, JSON.stringify(doc));
}

export function addTabToDocument(doc: TabsDocument): { updatedDoc: TabsDocument; newTab: SavedTab } {
  const id = uuid();
  const index = doc.nextGeneratedIndex;
  const newTab: SavedTab = { id, label: generateTabLabel(index), labelSource: 'generated' };
  const tabs = [...doc.tabs, newTab];
  return {
    updatedDoc: { ...doc, nextGeneratedIndex: index + 1, tabs },
    newTab,
  };
}

export function removeTabFromDocument(doc: TabsDocument, tabId: string): TabsDocument | null {
  const idx = doc.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) {
    return doc;
  }

  const tabs = doc.tabs.filter((t) => t.id !== tabId);
  if (tabs.length === 0) {
    return null;
  }

  let activeTabId = doc.activeTabId;
  if (activeTabId === tabId) {
    activeTabId = idx < tabs.length ? tabs[idx].id : tabs[tabs.length - 1].id;
  }

  return { ...doc, activeTabId, tabs };
}

export function updateTabLabel(doc: TabsDocument, tabId: string, label: string, source: TabLabelSource): TabsDocument {
  const tabs = doc.tabs.map((t) =>
    t.id === tabId ? { ...t, label, labelSource: source } : t,
  );
  return { ...doc, tabs };
}

export function updateTabSessionId(doc: TabsDocument, oldId: string, newId: string): TabsDocument {
  const tabs = doc.tabs.map((t) => (t.id === oldId ? { ...t, id: newId } : t));
  let activeTabId = doc.activeTabId === oldId ? newId : doc.activeTabId;
  return { ...doc, activeTabId, tabs };
}

export function computeOverflowState(
  viewport: HTMLElement,
  list: HTMLElement,
): { showPrev: boolean; showNext: boolean } {
  if (!viewport.isConnected || !list.isConnected) {
    return { showPrev: false, showNext: false };
  }

  return {
    showPrev: list.scrollLeft > 1,
    showNext: list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
  };
}

/**
 * Convert client coordinates to 1-based terminal cell position, clamped to bounds.
 */
export function clientToCell(
  cx: number,
  cy: number,
  rectLeft: number,
  rectTop: number,
  charWidth: number,
  charHeight: number,
  cols: number,
  rows: number,
): { col: number; row: number } {
  return {
    col: Math.max(1, Math.min(cols, Math.floor((cx - rectLeft) / charWidth) + 1)),
    row: Math.max(1, Math.min(rows, Math.floor((cy - rectTop) / charHeight) + 1)),
  };
}

/** SGR-extended (mode 1006) mouse sequence: press/event ends with M, release with m. */
export function encodeSgrMouse(button: number, col: number, row: number, release: boolean): string {
  return `\x1b[<${button};${col};${row}${release ? 'm' : 'M'}`;
}

class TouchGestureHandler {
  private readonly canvas: HTMLCanvasElement;
  private readonly terminal: Terminal;
  private readonly abortController = new AbortController();

  private gestureActive = false;
  private mouseTracking = false;
  private anchorX = 0;
  private anchorY = 0;
  private lastX = 0;
  private lastY = 0;
  private moved = false;
  private inSelectionMode = false;
  private scrollAccumulator = 0;
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private copyButton: HTMLButtonElement | null = null;

  constructor(canvas: HTMLCanvasElement, terminal: Terminal) {
    this.canvas = canvas;
    this.terminal = terminal;

    const signal = this.abortController.signal;
    canvas.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: false, signal });
    canvas.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: false, signal });
    canvas.addEventListener('touchend', (e) => this.onTouchEnd(e), { passive: false, signal });
    canvas.addEventListener('touchcancel', (e) => this.onTouchCancel(e), { passive: false, signal });
  }

  private get charSize(): { width: number; height: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { width: rect.width / this.terminal.cols, height: rect.height / this.terminal.rows };
  }

  dispose(): void {
    this.abortController.abort();
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    if (this.copyButton !== null) {
      this.copyButton.remove();
      this.copyButton = null;
    }
  }

  private onTouchStart(e: TouchEvent): void {
    this.hideCopyButton();
    if (e.touches.length !== 1) return;
    e.preventDefault();

    const touch = e.touches[0]!;
    this.anchorX = touch.clientX;
    this.anchorY = touch.clientY;
    this.lastX = touch.clientX;
    this.lastY = touch.clientY;
    this.moved = false;
    this.scrollAccumulator = 0;
    this.gestureActive = true;
    this.mouseTracking = this.terminal.hasMouseTracking();
    this.inSelectionMode = false;

    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      if (!this.gestureActive || this.moved) return;
      this.onLongPress();
    }, 500);
  }

  private onTouchMove(e: TouchEvent): void {
    if (!this.gestureActive || e.touches.length !== 1) return;
    e.preventDefault();

    const touch = e.touches[0]!;
    const dx = touch.clientX - this.anchorX;
    const dy = touch.clientY - this.anchorY;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (!this.moved && dist < 10) return;

    if (!this.moved) {
      this.moved = true;
      if (this.longPressTimer !== null) {
        clearTimeout(this.longPressTimer);
        this.longPressTimer = null;
      }
    }

    if (this.mouseTracking) {
      this.emitScrollWheel(touch.clientX, touch.clientY);
    } else if (this.inSelectionMode) {
      this.synthesizeMouseEvent('mousemove', touch.clientX, touch.clientY);
    } else {
      this.handleScroll(touch.clientX, touch.clientY);
    }

    this.lastX = touch.clientX;
    this.lastY = touch.clientY;
  }

  private onTouchEnd(e: TouchEvent): void {
    if (!this.gestureActive) return;
    e.preventDefault();

    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }

    if (this.mouseTracking) {
      if (!this.moved) {
        this.emitMousePress(this.anchorX, this.anchorY);
        this.emitMouseRelease(this.anchorX, this.anchorY);
      }
    } else if (this.inSelectionMode) {
      this.synthesizeSelectionEnd(this.lastX, this.lastY);
    } else if (!this.moved) {
      if (this.terminal.hasSelection()) {
        this.showCopyButton();
      } else {
        this.synthesizeMouseEvent('mousedown', this.anchorX, this.anchorY);
        this.synthesizeMouseEvent('mouseup', this.anchorX, this.anchorY);
        this.synthesizeMouseEvent('click', this.anchorX, this.anchorY);
      }
    }

    this.terminal.focus();

    this.gestureActive = false;
    this.inSelectionMode = false;
  }

  private onTouchCancel(_e: TouchEvent): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.gestureActive = false;
    this.inSelectionMode = false;
  }

  private onLongPress(): void {
    if (this.mouseTracking) {
      this.emitMousePress(this.anchorX, this.anchorY);
    } else {
      this.inSelectionMode = true;
      this.synthesizeMouseEvent('mousedown', this.anchorX, this.anchorY);
    }
  }

  private emitMousePress(cx: number, cy: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const { col, row } = clientToCell(cx, cy, rect.left, rect.top, this.charSize.width, this.charSize.height, this.terminal.cols, this.terminal.rows);
    this.terminal.input(encodeSgrMouse(0, col, row, false), true);
  }

  private emitMouseRelease(cx: number, cy: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const { col, row } = clientToCell(cx, cy, rect.left, rect.top, this.charSize.width, this.charSize.height, this.terminal.cols, this.terminal.rows);
    this.terminal.input(encodeSgrMouse(0, col, row, true), true);
  }

  private emitScrollWheel(cx: number, cy: number): void {
    this.scrollAccumulator += (this.lastY - cy) / this.charSize.height;
    const lines = Math.trunc(this.scrollAccumulator);
    if (lines === 0) return;
    this.scrollAccumulator -= lines;
    const rect = this.canvas.getBoundingClientRect();
    const { col, row } = clientToCell(cx, cy, rect.left, rect.top, this.charSize.width, this.charSize.height, this.terminal.cols, this.terminal.rows);
    for (let i = 0; i < Math.abs(lines); i++) {
      const button = lines > 0 ? 64 : 65;
      this.terminal.input(encodeSgrMouse(button, col, row, false), true);
    }
  }

  // --- Scroll (no mouse tracking) ---

  private handleScroll(cx: number, cy: number): void {
    this.scrollAccumulator += (this.lastY - cy) / this.charSize.height;
    const lines = Math.trunc(this.scrollAccumulator);
    if (lines !== 0) {
      this.scrollAccumulator -= lines;
      this.terminal.scrollLines(lines);
    }
  }

  // --- Selection (no mouse tracking) ---

  private copySelection(): void {
    const text = this.terminal.getSelection();
    if (text.length === 0) return;

    const clipboard = navigator.clipboard;
    if (clipboard !== undefined && typeof clipboard.writeText === 'function') {
      void clipboard.writeText(text).catch(() => {
        this.copySelectionFallback(text);
      });
      return;
    }
    // Non-secure context (e.g. phone accessing the LAN IP) — navigator.clipboard
    // is unavailable, so fall back to a hidden textarea + execCommand.
    this.copySelectionFallback(text);
  }

  private copySelectionFallback(text: string): void {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.append(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } catch {
      // Best-effort; environments without clipboard support simply won't copy.
    }
    textarea.remove();
  }

  private ensureCopyButton(): HTMLButtonElement {
    if (this.copyButton !== null) {
      return this.copyButton;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'terminal-copy-button';
    button.textContent = 'Copy';
    button.hidden = true;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      event.preventDefault();
      this.copySelection();
      this.terminal.clearSelection();
      this.hideCopyButton();
    });
    document.body.append(button);
    this.copyButton = button;
    return button;
  }

  private showCopyButton(): void {
    const button = this.ensureCopyButton();
    // Place off-screen while measuring so the first frame never flashes at (0,0).
    button.style.left = '-9999px';
    button.hidden = false;

    const margin = 10;
    const width = button.offsetWidth;
    const height = button.offsetHeight;
    let left = this.lastX - width / 2;
    let top = this.lastY - height - margin;

    const maxLeft = window.innerWidth - width - margin;
    left = left < margin ? margin : left > maxLeft ? maxLeft : left;
    if (top < margin) {
      top = this.lastY + margin;
    }

    button.style.left = `${Math.round(left)}px`;
    button.style.top = `${Math.round(top)}px`;
  }

  private hideCopyButton(): void {
    if (this.copyButton !== null) {
      this.copyButton.hidden = true;
    }
  }


  private synthesizeMouseEvent(type: string, cx: number, cy: number): void {
    this.canvas.dispatchEvent(new MouseEvent(type, {
      clientX: cx,
      clientY: cy,
      bubbles: true,
      cancelable: true,
    }));
  }

  /**
   * Finalize the selection with a synthesized mouseup, but suppress ghostty-web's
   * built-in copy-on-select so the Copy button is the single explicit copy action.
   */
  private synthesizeSelectionEnd(cx: number, cy: number): void {
    const clipboard = navigator.clipboard;
    const hasClipboardApi = clipboard !== undefined && typeof clipboard.writeText === 'function';
    const realWriteText = hasClipboardApi ? clipboard!.writeText.bind(clipboard!) : null;
    const realExecCommand = document.execCommand.bind(document);

    if (hasClipboardApi) {
      clipboard!.writeText = () => Promise.resolve();
    }
    document.execCommand = (command: string, showUI?: boolean, value?: string): boolean =>
      command === 'copy' ? false : realExecCommand(command, showUI, value);

    try {
      this.synthesizeMouseEvent('mouseup', cx, cy);
    } finally {
      if (hasClipboardApi && realWriteText !== null) {
        clipboard!.writeText = realWriteText;
      }
      document.execCommand = realExecCommand;
    }
  }
}

class BrowserTabSession {
  readonly terminal: Terminal;
  readonly fitAddon: FitAddon;
  readonly pane: HTMLElement;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private unloading = false;
  private currentSessionId: string | null;
  private readonly onSessionIdUpdate: (oldId: string, newId: string) => void;
  private readonly onTitleChange: (id: string, title: string) => void;
  private readonly terminalDataDispose: { dispose(): void };
  private readonly terminalResizeDispose: { dispose(): void };
  private readonly touchHandler: TouchGestureHandler;

  constructor(options: {
    ghostty: Ghostty;
    paneParent: HTMLElement;
    sessionId: string | null;
    onSessionIdUpdate: (oldId: string, newId: string) => void;
    onTitleChange: (id: string, title: string) => void;
  }) {
    this.currentSessionId = options.sessionId;
    this.onSessionIdUpdate = options.onSessionIdUpdate;
    this.onTitleChange = options.onTitleChange;

    this.terminal = new Terminal({
      ghostty: options.ghostty,
      cursorBlink: true,
      fontSize: TERMINAL_FONT_SIZE,
      fontFamily: TERMINAL_FONT_FAMILY,
      scrollback: 10000,
      theme: {
        background: TERMINAL_BACKGROUND,
        foreground: TERMINAL_FOREGROUND,
      },
    });

    this.fitAddon = new FitAddon();
    this.terminal.loadAddon(this.fitAddon);

    this.pane = document.createElement('div');
    this.pane.className = 'terminal-pane';
    this.pane.dataset.tabId = this.id;
    this.pane.hidden = true;

    this.terminal.open(this.pane);
    options.paneParent.append(this.pane);

    this.fitAddon.fit();
    this.fitAddon.observeResize();

    this.terminal.attachCustomKeyEventHandler((event: KeyboardEvent): boolean => {
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey || event.metaKey) {
        return false;
      }
      const encoded = encodeCtrlKey(event);
      if (encoded === null) return false;
      event.preventDefault();
      event.stopPropagation();
      this.sendSocketData(encoded);
      return true;
    });

    this.terminal.onTitleChange((title: string) => {
      if (title.length > 0) {
        this.onTitleChange(this.id, title);
      }
    });

    this.terminalDataDispose = this.terminal.onData((data) => {
      this.sendSocketData(data);
    });

    this.terminalResizeDispose = this.terminal.onResize(({ cols, rows }) => {
      this.sendResize(cols, rows);
    });

    const canvas = this.pane.querySelector('canvas');
    this.touchHandler = new TouchGestureHandler(canvas!, this.terminal);
  }

  get id(): string {
    return this.currentSessionId ?? '';
  }

  activate(): void {
    this.pane.hidden = false;
    this.fitAddon.fit();
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.connect();
    }
  }

  deactivate(): void {
    this.pane.hidden = true;
  }

  focus(): void {
    this.terminal.focus();
  }

  connect(): void {
    if (this.unloading) {
      return;
    }
    if (this.socket && this.socket.readyState <= WebSocket.CONNECTING) {
      return;
    }

    this.socket = new WebSocket(
      createWebSocketUrl(this.terminal.cols, this.terminal.rows, this.currentSessionId ?? undefined),
    );

    this.socket.addEventListener('open', () => {
      this.sendResize(this.terminal.cols, this.terminal.rows);
    });

    this.socket.addEventListener('message', (event) => {
      void this.writeSocketData(event.data);
    });

    this.socket.addEventListener('close', () => {
      if (this.unloading) {
        return;
      }

      this.terminal.write('\r\n\u001b[31mConnection lost. Reconnecting...\u001b[0m\r\n');
      this.scheduleReconnect();
    });
  }

  dispose(): void {
    this.unloading = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.touchHandler.dispose();
    this.terminalDataDispose.dispose();
    this.terminalResizeDispose.dispose();
    this.socket?.close();
    this.pane.remove();
  }

  sendSocketData(data: string): void {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return;
    }

    this.socket.send(data);
  }

  private sendResize(cols: number, rows: number): void {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return;
    }

    this.socket.send(JSON.stringify({ type: 'resize', cols, rows }));
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null || this.unloading) {
      return;
    }

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, RECONNECT_DELAY_MS);
  }

  private handleControlMessage(text: string): boolean {
    if (text.charCodeAt(0) !== 0x00) {
      return false;
    }

    try {
      const payload = JSON.parse(text.slice(1).trim());
      if (payload.type === 'session' && typeof payload.id === 'string') {
        const oldId = this.currentSessionId;
        this.currentSessionId = payload.id;
        if (oldId && oldId !== payload.id) {
          this.onSessionIdUpdate(oldId, payload.id);
        }

        return true;
      }
    } catch {
      // Not a valid control message — treat as terminal data.
    }

    return false;
  }

  private async writeSocketData(data: Blob | string | ArrayBuffer): Promise<void> {
    let text: string;
    if (typeof data === 'string') {
      text = data;
    } else if (data instanceof Blob) {
      text = await data.text();
    } else {
      text = new TextDecoder().decode(data);
    }

    if (this.handleControlMessage(text)) {
      return;
    }

    this.terminal.write(text);
  }
}

class TabManager {
  private readonly appRoot: HTMLElement;
  private readonly panesContainer: HTMLElement;
  private readonly menuButton: HTMLButtonElement;
  private readonly stripList: HTMLOListElement;
  private readonly stripPrev: HTMLButtonElement;
  private readonly stripNext: HTMLButtonElement;
  private readonly addButton: HTMLButtonElement;
  private readonly drawerBackdrop: HTMLElement;
  private readonly drawer: HTMLElement;
  private readonly drawerList: HTMLOListElement;
  private readonly mobileSheet: HTMLElement;
  private readonly mobileSheetList: HTMLOListElement;
  private readonly stripViewport: HTMLElement;
  private readonly ghostty: Ghostty;
  private readonly mobileInput: MobileInputController;
  private readonly abortController = new AbortController();
  private sessions = new Map<string, BrowserTabSession>();
  private tabsDoc: TabsDocument;
  private menuOpen = false;

  constructor(options: {
    appRoot: HTMLElement;
    ghostty: Ghostty;
    mobileInput: MobileInputController;
  }) {
    this.appRoot = options.appRoot;
    this.ghostty = options.ghostty;
    this.mobileInput = options.mobileInput;
    this.panesContainer = requireElement('terminal-panes');
    this.menuButton = requireButtonElement(document, '#tab-menu-button');
    this.stripList = requireElement('tab-strip-list') as HTMLOListElement;
    this.stripPrev = requireButtonElement(document, '#tab-strip-prev');
    this.stripNext = requireButtonElement(document, '#tab-strip-next');
    this.addButton = requireButtonElement(document, '#tab-add-button');
    this.drawerBackdrop = requireElement('tab-drawer-backdrop');
    this.drawer = requireElement('tab-drawer');
    this.drawerList = requireElement('tab-drawer-list') as HTMLOListElement;
    this.mobileSheet = requireElement('tab-mobile-sheet');
    this.mobileSheetList = requireElement('tab-mobile-sheet-list') as HTMLOListElement;
    this.stripViewport = requireElement('tab-strip-viewport');

    // Load or migrate persisted tab state.
    this.tabsDoc = readTabsDocument() ?? migrateSessionToTabs(readStorageItem(SESSION_ID_STORAGE_KEY));
    writeTabsDocument(this.tabsDoc);
  }

  initialize(): void {
    const signal = this.abortController.signal;

    this.menuButton.addEventListener('click', () => this.toggleMenu(), { signal });
    this.addButton.addEventListener('click', () => this.addTab(), { signal });
    this.stripPrev.addEventListener('click', () => this.scrollStrip(-1), { signal });
    this.stripNext.addEventListener('click', () => this.scrollStrip(1), { signal });
    this.stripList.addEventListener('click', (e) => this.handleStripClick(e), { signal });
    this.drawerList.addEventListener('click', (e) => this.handleMenuListClick(e, 'drawer'), { signal });
    this.mobileSheetList.addEventListener('click', (e) => this.handleMenuListClick(e, 'sheet'), { signal });
    this.drawerBackdrop.addEventListener('click', () => this.closeMenu(), { signal });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.menuOpen) {
        this.closeMenu();
      }
    }, { signal });

    window.addEventListener('resize', () => {
      this.fitActiveTab();
      this.syncOverflow();
    }, { signal });

    this.stripList.addEventListener('scroll', () => this.syncOverflow(), { signal });

    // Restore all saved tabs (don't connect yet).
    for (const saved of this.tabsDoc.tabs) {
      this.restoreTab(saved, false);
    }

    // Activate the active tab (this connects it).
    this.activateTab(this.tabsDoc.activeTabId);

    // Connect remaining inactive tabs in the background.
    for (const [id, session] of this.sessions) {
      if (id !== this.tabsDoc.activeTabId) {
        session.connect();
      }
    }
  }

  dispose(): void {
    this.abortController.abort();
    for (const session of this.sessions.values()) {
      session.dispose();
    }
  }

  save(): void {
    writeTabsDocument(this.tabsDoc);
  }

  private restoreTab(saved: SavedTab, autoConnect: boolean): void {
    const session = new BrowserTabSession({
      ghostty: this.ghostty,
      paneParent: this.panesContainer,
      sessionId: saved.id,
      onSessionIdUpdate: (oldId, newId) => this.handleSessionIdUpdate(oldId, newId),
      onTitleChange: (id, title) => this.handleTitleChange(id, title),
    });
    this.sessions.set(saved.id, session);
    if (autoConnect) {
      session.connect();
    }
  }

  private activateTab(tabId: string): void {
    const session = this.sessions.get(tabId);
    if (!session) {
      return;
    }

    const prev = this.tabsDoc.activeTabId;
    if (prev && prev !== tabId) {
      const prevSession = this.sessions.get(prev);
      prevSession?.deactivate();
    }

    this.tabsDoc = { ...this.tabsDoc, activeTabId: tabId };
    writeTabsDocument(this.tabsDoc);

    session.activate();
    this.mobileInput.setActiveTabSession({
      terminalRoot: session.pane,
      terminal: session.terminal,
      fitAddon: session.fitAddon,
      sendData: (data) => session.sendSocketData(data),
    });

    this.renderStrip();
    this.renderMenu();
    this.syncOverflow();

    if (!this.mobileInput.isEnabled()) {
      session.focus();
    }
  }

  private addTab(): void {
    const { updatedDoc, newTab } = addTabToDocument(this.tabsDoc);
    this.tabsDoc = updatedDoc;
    writeTabsDocument(this.tabsDoc);

    const session = new BrowserTabSession({
      ghostty: this.ghostty,
      paneParent: this.panesContainer,
      sessionId: newTab.id,
      onSessionIdUpdate: (oldId, newId) => this.handleSessionIdUpdate(oldId, newId),
      onTitleChange: (id, title) => this.handleTitleChange(id, title),
    });
    this.sessions.set(newTab.id, session);
    session.connect();
    this.activateTab(newTab.id);
  }

  private closeTab(tabId: string): void {
    if (this.sessions.size <= 1) {
      return;
    }

    const updated = removeTabFromDocument(this.tabsDoc, tabId);
    if (!updated) {
      return;
    }

    const session = this.sessions.get(tabId);
    if (session) {
      session.dispose();
      this.sessions.delete(tabId);
    }

    this.tabsDoc = updated;
    writeTabsDocument(this.tabsDoc);
    this.closeMenu();
    this.activateTab(this.tabsDoc.activeTabId);
  }

  private toggleMenu(): void {
    if (this.menuOpen) {
      this.closeMenu();
    } else {
      this.openMenu();
    }
  }

  private openMenu(): void {
    this.menuOpen = true;
    this.menuButton.setAttribute('aria-expanded', 'true');

    if (this.mobileInput.isEnabled()) {
      this.mobileSheet.hidden = false;
    } else {
      this.drawerBackdrop.hidden = false;
      this.drawer.hidden = false;
    }

    this.renderMenu();
  }

  private closeMenu(): void {
    if (!this.menuOpen) {
      return;
    }

    this.menuOpen = false;
    this.menuButton.setAttribute('aria-expanded', 'false');
    this.drawerBackdrop.hidden = true;
    this.drawer.hidden = true;
    this.mobileSheet.hidden = true;
  }

  private handleStripClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    const li = target.closest('[data-tab-id]');
    if (!li) {
      return;
    }

    const tabId = (li as HTMLElement).dataset.tabId;
    if (tabId) {
      this.activateTab(tabId);
    }
  }

  private handleMenuListClick(event: MouseEvent, mode: 'drawer' | 'sheet'): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }

    // Check for close button click.
    const closeBtn = target.closest('.tab-drawer-close');
    if (closeBtn) {
      const li = closeBtn.closest('[data-tab-id]');
      const tabId = (li as HTMLElement)?.dataset.tabId;
      if (tabId) {
        this.closeTab(tabId);
      }
      return;
    }

    // Tab row click — switch and close menu.
    const li = target.closest('[data-tab-id]');
    const tabId = (li as HTMLElement)?.dataset.tabId;
    if (tabId) {
      this.closeMenu();
      this.activateTab(tabId);
    }
  }

  private handleSessionIdUpdate(oldId: string, newId: string): void {
    const session = this.sessions.get(oldId);
    if (session) {
      this.sessions.delete(oldId);
      this.sessions.set(newId, session);
    }

    this.tabsDoc = updateTabSessionId(this.tabsDoc, oldId, newId);
    writeTabsDocument(this.tabsDoc);
    this.renderStrip();
  }

  private handleTitleChange(tabId: string, title: string): void {
    const saved = this.tabsDoc.tabs.find((t) => t.id === tabId);
    if (saved && saved.labelSource === 'terminal' && saved.label === title) {
      return;
    }

    this.tabsDoc = updateTabLabel(this.tabsDoc, tabId, title, 'terminal');
    writeTabsDocument(this.tabsDoc);
    this.renderStrip();
    if (this.menuOpen) {
      this.renderMenu();
    }
  }

  private fitActiveTab(): void {
    const session = this.sessions.get(this.tabsDoc.activeTabId);
    if (session) {
      session.fitAddon.fit();
    }
  }

  private scrollStrip(direction: -1 | 1): void {
    const amount = this.stripViewport.clientWidth * direction;
    this.stripList.scrollBy({ left: amount, behavior: 'smooth' });
  }

  private syncOverflow(): void {
    const { showPrev, showNext } = computeOverflowState(this.stripViewport, this.stripList);
    this.stripPrev.hidden = !showPrev;
    this.stripNext.hidden = !showNext;
  }

  private renderStrip(): void {
    const fragment = document.createDocumentFragment();
    for (const tab of this.tabsDoc.tabs) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tab-strip-item';
      button.textContent = tab.label;
      button.dataset.tabId = tab.id;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', tab.id === this.tabsDoc.activeTabId ? 'true' : 'false');
      if (tab.id === this.tabsDoc.activeTabId) {
        button.dataset.active = 'true';
      }

      li.append(button);
      fragment.append(li);
    }

    this.stripList.replaceChildren(fragment);

    // Scroll active tab into view.
    const activeBtn = this.stripList.querySelector('[data-active="true"]');
    if (activeBtn) {
      activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }

    this.syncOverflow();
  }

  private renderMenu(): void {
    const drawerFragment = document.createDocumentFragment();
    const sheetFragment = document.createDocumentFragment();

    for (const tab of this.tabsDoc.tabs) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.className = 'tab-drawer-item';
      row.dataset.tabId = tab.id;
      if (tab.id === this.tabsDoc.activeTabId) {
        row.dataset.active = 'true';
      }

      const label = document.createElement('span');
      label.className = 'tab-drawer-label';
      label.textContent = tab.label;

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'tab-drawer-close';
      close.textContent = '×';
      close.setAttribute('aria-label', `Close ${tab.label}`);

      row.append(label, close);
      li.append(row);
      drawerFragment.append(li);
      sheetFragment.append(li.cloneNode(true));
    }

    this.drawerList.replaceChildren(drawerFragment);
    this.mobileSheetList.replaceChildren(sheetFragment);
  }
}

async function bootstrap(): Promise<void> {
  const appRoot = requireElement('app');
  const [ghostty] = await Promise.all([Ghostty.load('/ghostty-vt.wasm'), loadTerminalSymbolFont()]);

  const mobileInput = new MobileInputController({
    appRoot,
    terminalRoot: document.createElement('div'),
    terminal: new Terminal({ ghostty, scrollback: 10000 }),
    fitAddon: new FitAddon(),
    sendData: () => {},
  });
  mobileInput.initialize();

  const tabManager = new TabManager({ appRoot, ghostty, mobileInput });
  tabManager.initialize();

  window.addEventListener('beforeunload', () => {
    tabManager.save();
  });
}

class MobileInputController {
  private readonly appRoot: HTMLElement;
  private terminalRoot: HTMLElement;
  private terminal: Terminal;
  private fitAddon: FitAddon;
  private sendData: (data: string) => void;
  private readonly controls: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  private readonly fallbackBanner: HTMLElement;
  private readonly workspace: HTMLElement;
  private readonly prefixButton: HTMLButtonElement;
  private readonly prefixSelect: HTMLSelectElement;
  private readonly fullscreenButton: HTMLButtonElement;
  private readonly layerRail: HTMLElement;
  private readonly layerButtons: Record<KeyboardLayer, HTMLButtonElement>;
  private readonly layerPanels: Record<KeyboardLayer, HTMLElement>;
  private readonly modifierButtons: Record<ModifierName, HTMLButtonElement>;
  private readonly dismissButton: HTMLButtonElement;
  private readonly returnButton: HTMLButtonElement;
  private readonly input: HTMLTextAreaElement;
  private readonly abortController = new AbortController();

  private state: MobileKeyboardState;
  private maxViewportHeight = getViewportHeight();
  private composing = false;
  private fitFrame: number | null = null;
  private activeRepeat: ActiveRepeat | null = null;
  private pressedButton: HTMLButtonElement | null = null;
  private fullscreenSupported = false;
  private fullscreenActive = false;
  private fullscreenPending = false;

  constructor(options: MobileControllerOptions) {
    this.appRoot = options.appRoot;
    this.terminalRoot = options.terminalRoot;
    this.terminal = options.terminal;
    this.fitAddon = options.fitAddon;
    this.sendData = options.sendData;
    this.controls = requireElement('mobile-controls');
    this.trigger = requireButtonElement(document, '#mobile-trigger');
    this.fallbackBanner = requireElement('mobile-fallback-banner');
    this.workspace = requireElement('mobile-workspace');
    this.prefixButton = requireButtonElement(document, '#mobile-prefix-button');
    this.prefixSelect = requireSelectElement('mobile-prefix-select');
    this.fullscreenButton = requireButtonElement(document, '#mobile-fullscreen-toggle');
    this.layerRail = requireElement('mobile-layer-rail');
    this.layerButtons = {
      alpha: requireButtonElement(document, '#mobile-layer-alpha'),
      symbols: requireButtonElement(document, '#mobile-layer-symbols'),
      tmux: requireButtonElement(document, '#mobile-layer-tmux'),
    };
    this.layerPanels = {
      alpha: requireElement('mobile-layer-panel-alpha'),
      symbols: requireElement('mobile-layer-panel-symbols'),
      tmux: requireElement('mobile-layer-panel-tmux'),
    };
    this.modifierButtons = {
      ctrl: requireButtonElement(document, '[data-modifier="ctrl"]'),
      alt: requireButtonElement(document, '[data-modifier="alt"]'),
      shift: requireButtonElement(document, '[data-modifier="shift"]'),
    };
    this.dismissButton = requireButtonElement(document, '#mobile-dismiss');
    this.returnButton = requireButtonElement(document, '#mobile-return-button');
    this.input = requireTextAreaElement('mobile-input');
    this.state = createMobileKeyboardState({
      enabled: false,
      orientation: deriveOrientation({
        viewportWidth: getViewportWidth(),
        viewportHeight: getViewportHeight(),
      }),
      preferences: readMobileKeyboardPreferences(),
    });
  }

  initialize(): void {
    const signal = this.abortController.signal;
    this.workspace.addEventListener('pointerdown', this.handleWorkspacePointerDown, { signal });
    this.workspace.addEventListener('click', this.handleWorkspaceClick, { signal });
    this.layerRail.addEventListener('click', this.handleLayerRailClick, { signal });
    this.trigger.addEventListener('click', this.handleTriggerClick, { signal });
    this.fullscreenButton.addEventListener('click', this.handleFullscreenClick, { signal });
    this.dismissButton.addEventListener('click', this.handleDismissClick, { signal });
    this.returnButton.addEventListener('click', this.handleReturnClick, { signal });
    this.prefixSelect.addEventListener('change', this.handlePrefixChange, { signal });
    this.input.addEventListener('beforeinput', this.handleBeforeInput, { signal });
    this.input.addEventListener('input', this.handleInput, { signal });
    this.input.addEventListener('keydown', this.handleKeyDown, { signal });
    this.input.addEventListener('compositionstart', this.handleCompositionStart, { signal });
    this.input.addEventListener('compositionend', this.handleCompositionEnd, { signal });
    this.input.addEventListener('paste', this.handlePaste, { signal });
    window.addEventListener('resize', this.handleViewportChange, { signal });
    window.addEventListener('pointerup', this.stopRepeat, { signal });
    window.addEventListener('pointercancel', this.stopRepeat, { signal });
    window.addEventListener('blur', this.stopRepeat, { signal });
    document.addEventListener('fullscreenchange', this.handleFullscreenChange, { signal });
    document.addEventListener('fullscreenerror', this.handleFullscreenError, { signal });
    document.addEventListener('visibilitychange', this.handleVisibilityChange, { signal });
    window.visualViewport?.addEventListener('resize', this.handleViewportChange, { signal });
    window.visualViewport?.addEventListener('scroll', this.handleViewportChange, { signal });

    this.syncFullscreenState();
    this.handleViewportChange();
  }

  isEnabled(): boolean {
    return this.state.enabled;
  }

  setActiveTabSession(options: {
    terminalRoot: HTMLElement;
    terminal: Terminal;
    fitAddon: FitAddon;
    sendData: (data: string) => void;
  }): void {
    this.terminalRoot = options.terminalRoot;
    this.terminal = options.terminal;
    this.fitAddon = options.fitAddon;
    this.sendData = options.sendData;
    this.scheduleFit();
  }

  handleTerminalTap(): boolean {
    if (!this.state.enabled) {
      return false;
    }

    if (this.state.fallbackActive) {
      this.focusInput();
    }

    return true;
  }

  dispose(): void {
    this.abortController.abort();
    this.stopRepeat();
    if (this.fitFrame !== null) {
      window.cancelAnimationFrame(this.fitFrame);
      this.fitFrame = null;
    }
  }

  private readonly handleWorkspacePointerDown = (event: PointerEvent): void => {
    if (!this.state.enabled) {
      return;
    }

    const button = getButtonTarget(event.target);
    if (!button) {
      return;
    }

    const dispatch = getDispatchForButton(button);
    if (!dispatch) {
      return;
    }

    event.preventDefault();
    this.setPressedButton(button);
    this.executeDispatch(dispatch);

    if (dispatch.kind === 'special' || dispatch.kind === 'tmux' || dispatch.kind === 'text') {
      if (isRepeatableInput(dispatch)) {
        this.startRepeat(dispatch);
      }
    }
  };

  private readonly handleWorkspaceClick = (event: MouseEvent): void => {
    const button = getButtonTarget(event.target);
    const dispatch = button ? getDispatchForButton(button) : null;
    if (!dispatch) {
      return;
    }

    event.preventDefault();
    if (!this.state.enabled || event.detail !== 0) {
      return;
    }

    this.executeDispatch(dispatch);
  };

  private readonly handleLayerRailClick = (event: MouseEvent): void => {
    if (!this.state.enabled) {
      return;
    }

    const button = getButtonTarget(event.target);
    if (!button) {
      return;
    }

    const nextLayer = button.dataset.layerToggle;
    if (!isKeyboardLayer(nextLayer)) {
      return;
    }

    event.preventDefault();
    this.state = selectKeyboardLayer(this.state, nextLayer);
    this.render();
  };

  private readonly handleTriggerClick = (event: MouseEvent): void => {
    if (!this.state.enabled) {
      return;
    }

    event.preventDefault();
    this.state = setKeyboardVisibility(this.state, true);
    this.persistLandscapeVisibility();
    this.render();
  };

  private readonly handleFullscreenClick = (event: MouseEvent): void => {
    if (!this.state.enabled || deriveMobileMode(this.state) === 'closed' || !this.fullscreenSupported || this.fullscreenPending) {
      return;
    }

    event.preventDefault();
    this.fullscreenPending = true;
    void this.toggleFullscreen();
  };

  private readonly handleDismissClick = (event: MouseEvent): void => {
    if (!this.state.enabled) {
      return;
    }

    event.preventDefault();
    this.closeMobileControls();
  };

  private readonly handleReturnClick = (event: MouseEvent): void => {
    if (!this.state.enabled) {
      return;
    }

    event.preventDefault();
    this.state = setNativeFallbackActive(this.state, false);
    this.clearInput();
    this.input.blur();
    this.render();
  };

  private readonly handlePrefixChange = (): void => {
    const prefixPreset = parseTmuxPrefixPreset(this.prefixSelect.value);
    this.state = setTmuxPrefixPreset(this.state, prefixPreset);
    writeStorageItem(PREFIX_PRESET_STORAGE_KEY, prefixPreset);
    this.render();
  };

  private readonly handleFullscreenChange = (): void => {
    this.fullscreenPending = false;
    this.syncFullscreenState();
    this.render();
  };

  private readonly handleFullscreenError = (): void => {
    this.fullscreenPending = false;
    this.syncFullscreenState();
    this.render();
  };

  private readonly handleBeforeInput = (event: InputEvent): void => {
    if (!this.state.enabled || !this.state.fallbackActive || event.isComposing) {
      return;
    }

    switch (event.inputType) {
      case 'insertLineBreak':
      case 'insertParagraph':
        event.preventDefault();
        this.dispatchSpecialAction('enter');
        this.clearInput();
        break;
      case 'deleteContentBackward':
      case 'deleteSoftLineBackward':
      case 'deleteWordBackward':
        event.preventDefault();
        this.dispatchSpecialAction('backspace');
        this.clearInput();
        break;
      default:
        break;
    }
  };

  private readonly handleInput = (): void => {
    if (!this.state.enabled || !this.state.fallbackActive || this.composing) {
      return;
    }

    this.commitInputValue();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.state.enabled || !this.state.fallbackActive) {
      return;
    }

    const specialAction = SPECIAL_KEY_BY_KEY[event.key];
    if (specialAction) {
      event.preventDefault();
      this.dispatchSpecialAction(specialAction);
      return;
    }

    if (!event.ctrlKey && !event.altKey && !event.metaKey) {
      return;
    }

    if (!event.code) {
      return;
    }

    event.preventDefault();
    this.dispatchTerminalKey({
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
    });
  };

  private readonly handleCompositionStart = (): void => {
    this.composing = true;
  };

  private readonly handleCompositionEnd = (): void => {
    this.composing = false;
    if (this.state.enabled && this.state.fallbackActive) {
      this.commitInputValue();
    }
  };

  private readonly handlePaste = (event: ClipboardEvent): void => {
    if (!this.state.enabled || !this.state.fallbackActive) {
      return;
    }

    const text = event.clipboardData?.getData('text/plain');
    if (!text) {
      return;
    }

    event.preventDefault();
    if (hasTransmissionModifiers(this.state.modifierState)) {
      this.commitText(text);
    } else {
      this.terminal.paste(text);
      this.clearInput();
    }

    this.focusInput();
  };

  private readonly handleViewportChange = (): void => {
    const viewportWidth = getViewportWidth();
    const viewportHeight = getViewportHeight();
    const viewportState = deriveViewportState({
      maxViewportHeight: this.maxViewportHeight,
      viewportHeight,
    });

    this.maxViewportHeight = viewportState.maxViewportHeight;
    this.appRoot.style.setProperty('--viewport-height', `${Math.round(viewportState.viewportHeight)}px`);
    this.syncFullscreenState();

    const enabled = isPhoneSizedTouchDevice({
      maxTouchPoints: navigator.maxTouchPoints,
      coarsePointer: window.matchMedia('(pointer: coarse)').matches,
      viewportWidth,
      viewportHeight,
    });
    const orientation = deriveOrientation({ viewportWidth, viewportHeight });

    let nextState = this.state;
    if (nextState.enabled !== enabled) {
      nextState = {
        ...nextState,
        enabled,
        fallbackActive: enabled ? nextState.fallbackActive : false,
      };
    }

    nextState = setMobileOrientation(nextState, orientation);
    const mode = deriveMobileMode(nextState);

    this.state = nextState;

    if (!enabled || mode === 'closed') {
      this.stopRepeat();
      this.input.blur();
      this.clearInput();
    }

    if ((!enabled || mode === 'closed') && this.fullscreenActive) {
      void this.exitFullscreenIfNeeded();
    }

    this.render();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') {
      this.stopRepeat();
    }
  };

  private readonly stopRepeat = (): void => {
    if (this.activeRepeat) {
      window.clearTimeout(this.activeRepeat.timeoutId);
      if (this.activeRepeat.intervalId !== null) {
        window.clearInterval(this.activeRepeat.intervalId);
      }
      this.activeRepeat = null;
    }

    this.clearPressedButton();
  };

  private executeDispatch(dispatch: MobileDispatch): void {
    switch (dispatch.kind) {
      case 'modifier':
        this.state = {
          ...this.state,
          modifierState: toggleModifierState(this.state.modifierState, dispatch.modifier),
        };
        this.render();
        return;
      case 'special':
        this.dispatchSpecialAction(dispatch.action);
        return;
      case 'tmux':
        this.sendTmuxAction(dispatch.action);
        return;
      case 'text':
        this.commitText(dispatch.text);
        return;
      case 'fallback':
        this.openNativeFallback();
        return;
    }
  }

  private startRepeat(dispatch: Extract<MobileDispatch, { kind: 'special' | 'tmux' | 'text' }>): void {
    this.stopRepeat();
    if (!isRepeatableInput(dispatch)) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      const activeRepeat = this.activeRepeat;
      if (!activeRepeat) {
        return;
      }

      activeRepeat.intervalId = window.setInterval(() => {
        this.executeDispatch(dispatch);
      }, MOBILE_REPEAT_INTERVAL_MS);
    }, MOBILE_REPEAT_INITIAL_DELAY_MS);

    this.activeRepeat = {
      dispatch,
      timeoutId,
      intervalId: null,
    };
  }

  private openNativeFallback(): void {
    this.stopRepeat();
    this.state = setNativeFallbackActive(this.state, true);
    this.render();
    this.focusInput();
  }

  private focusInput(): void {
    this.input.focus({ preventScroll: true });
    const selectionStart = this.input.value.length;
    this.input.setSelectionRange(selectionStart, selectionStart);
  }

  private render(): void {
    this.syncFullscreenState();
    const mode = deriveMobileMode(this.state);

    this.appRoot.dataset.mobileControls = this.state.enabled ? 'enabled' : 'hidden';
    this.appRoot.dataset.mobileOrientation = this.state.orientation;
    this.appRoot.dataset.mobileMode = mode;
    this.appRoot.dataset.mobileFallback = String(this.state.fallbackActive);
    this.appRoot.dataset.mobileFullscreen = String(this.fullscreenActive);
    this.appRoot.dataset.mobileLayer = this.state.activeLayer;

    this.controls.hidden = !this.state.enabled || mode === 'closed';
    this.trigger.hidden = !this.state.enabled || mode !== 'closed';
    this.trigger.textContent = this.state.orientation === 'landscape' ? 'Keyboard' : '●';
    this.trigger.setAttribute('aria-expanded', mode === 'open' ? 'true' : 'false');
    this.trigger.setAttribute(
      'aria-label',
      this.state.orientation === 'landscape' ? 'Show custom keyboard workspace' : 'Open custom keyboard',
    );

    this.workspace.hidden = mode !== 'open';
    this.fallbackBanner.hidden = mode !== 'fallback';
    this.input.tabIndex = mode === 'fallback' ? 0 : -1;

    if (mode !== 'fallback' && document.activeElement === this.input) {
      this.input.blur();
    }

    this.renderLayerPanels();
    this.syncLayerTabs();
    this.syncModifierButtons();
    this.syncPrefixControls();
    this.syncUtilityControls(mode);
    this.scheduleFit();
  }

  private renderLayerPanels(): void {
    for (const layer of LAYER_NAMES) {
      const panel = this.layerPanels[layer];
      panel.hidden = layer !== this.state.activeLayer;
      panel.replaceChildren(buildLayerPanel(layer, this.state.modifierState.shift));
    }
  }

  private syncLayerTabs(): void {
    for (const layer of LAYER_NAMES) {
      const button = this.layerButtons[layer];
      const active = layer === this.state.activeLayer;
      button.dataset.active = String(active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
    }
  }

  private syncModifierButtons(): void {
    for (const modifier of MODIFIER_NAMES) {
      const button = this.modifierButtons[modifier];
      const mode = this.state.modifierState[modifier];
      button.dataset.mode = mode;
      button.textContent = formatModifierText(modifier, mode);
      button.setAttribute('aria-pressed', mode === 'off' ? 'false' : 'true');
      button.setAttribute('aria-label', formatModifierLabel(modifier, mode));
    }
  }

  private syncPrefixControls(): void {
    const label = formatTmuxPrefixPreset(this.state.prefixPreset);
    this.prefixButton.textContent = `Prefix ${label}`;
    this.prefixButton.setAttribute('aria-label', `Send tmux prefix ${label}`);
    this.prefixSelect.value = this.state.prefixPreset;
  }

  private syncUtilityControls(mode: MobileMode): void {
    const showUtilityControls = this.state.enabled && mode !== 'closed';
    const showFullscreenToggle = showUtilityControls && (this.fullscreenSupported || this.fullscreenActive);

    this.fullscreenButton.hidden = !showFullscreenToggle;
    this.fullscreenButton.dataset.active = String(this.fullscreenActive);
    this.fullscreenButton.setAttribute('aria-pressed', this.fullscreenActive ? 'true' : 'false');
    this.fullscreenButton.textContent = this.fullscreenActive ? 'Exit Full' : 'Full';
    this.fullscreenButton.setAttribute(
      'aria-label',
      this.fullscreenActive ? 'Exit browser fullscreen' : 'Enter browser fullscreen',
    );

    this.dismissButton.textContent = this.state.orientation === 'landscape' ? 'Hide' : 'Dismiss';
    this.dismissButton.setAttribute(
      'aria-label',
      this.state.orientation === 'landscape' ? 'Hide custom keyboard' : 'Dismiss custom keyboard',
    );
  }

  private closeMobileControls(): void {
    this.state = setKeyboardVisibility(this.state, false);
    this.persistLandscapeVisibility();
    this.clearInput();
    this.input.blur();
    this.syncFullscreenState();
    if (this.fullscreenActive) {
      void this.exitFullscreenIfNeeded();
    }
    this.render();
  }

  private syncFullscreenState(): void {
    this.fullscreenSupported = Boolean(
      document.fullscreenEnabled && typeof this.appRoot.requestFullscreen === 'function' && typeof document.exitFullscreen === 'function',
    );
    this.fullscreenActive = document.fullscreenElement === this.appRoot;
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      this.syncFullscreenState();
      if (this.fullscreenActive) {
        await document.exitFullscreen();
        return;
      }

      await this.appRoot.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      // Ignore fullscreen activation failures and keep the current layout.
    } finally {
      this.fullscreenPending = false;
      this.syncFullscreenState();
      this.render();
    }
  }

  private async exitFullscreenIfNeeded(): Promise<void> {
    this.syncFullscreenState();
    if (!this.fullscreenActive) {
      this.fullscreenPending = false;
      return;
    }

    try {
      await document.exitFullscreen();
    } catch {
      // Ignore fullscreen exit failures and leave manual browser controls available.
    } finally {
      this.fullscreenPending = false;
      this.syncFullscreenState();
      this.render();
    }
  }

  private persistLandscapeVisibility(): void {
    if (this.state.orientation === 'landscape') {
      writeStorageItem(LANDSCAPE_OPEN_STORAGE_KEY, String(this.state.landscapeOpen));
    }
  }

  private commitInputValue(): void {
    this.commitText(this.input.value);
  }

  private commitText(text: string): void {
    const { data, nextState } = applyTextModifiers(text, this.state.modifierState);
    if (data.length > 0) {
      this.sendData(data);
    }

    this.state = {
      ...this.state,
      modifierState: nextState,
    };
    this.clearInput();
    this.render();
  }

  private clearInput(): void {
    if (this.input.value.length > 0) {
      this.input.value = '';
    }
  }

  private sendTmuxAction(action: TmuxAction): void {
    const data = encodeTmuxAction(action, this.state.prefixPreset);
    if (data.length > 0) {
      this.sendData(data);
    }

    const nextModifierState = consumeModifierState(this.state.modifierState);
    if (nextModifierState !== this.state.modifierState) {
      this.state = {
        ...this.state,
        modifierState: nextModifierState,
      };
      this.render();
    }
  }

  private dispatchSpecialAction(action: SpecialKeyAction): void {
    const definition = SPECIAL_KEY_DEFINITIONS[action];
    this.dispatchTerminalKey({
      key: definition.key,
      code: definition.code,
      ctrlKey: this.state.modifierState.ctrl !== 'off',
      altKey: this.state.modifierState.alt !== 'off',
      shiftKey: this.state.modifierState.shift !== 'off',
      metaKey: false,
    });

    this.state = {
      ...this.state,
      modifierState: consumeModifierState(this.state.modifierState),
    };
    this.render();
  }

  private dispatchTerminalKey(request: SyntheticKeyRequest): void {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: request.key,
      code: request.code,
      ctrlKey: request.ctrlKey,
      altKey: request.altKey,
      shiftKey: request.shiftKey,
      metaKey: request.metaKey,
    });

    this.terminalRoot.dispatchEvent(event);
  }

  private scheduleFit(): void {
    if (this.fitFrame !== null) {
      return;
    }

    this.fitFrame = window.requestAnimationFrame(() => {
      this.fitFrame = null;
      this.fitAddon.fit();
    });
  }

  private setPressedButton(button: HTMLButtonElement): void {
    this.clearPressedButton();
    this.pressedButton = button;
    button.dataset.pressed = 'true';
  }

  private clearPressedButton(): void {
    if (this.pressedButton?.isConnected) {
      delete this.pressedButton.dataset.pressed;
    }

    this.pressedButton = null;
  }
}

function buildLayerPanel(layer: KeyboardLayer, shiftMode: ModifierMode): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const rowDefinition of LAYER_LAYOUTS[layer]) {
    const row = document.createElement('div');
    row.className = 'mobile-key-row';
    for (const keyDefinition of rowDefinition) {
      row.append(createDeckButton(keyDefinition, shiftMode));
    }
    fragment.append(row);
  }

  return fragment;
}

function createDeckButton(keyDefinition: DeckKeyDefinition, shiftMode: ModifierMode): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = keyDefinition.className ? `mobile-key ${keyDefinition.className}` : 'mobile-key';

  switch (keyDefinition.kind) {
    case 'text': {
      const resolved = resolveTextKey(keyDefinition, shiftMode);
      button.textContent = resolved.label;
      button.dataset.keyKind = 'text';
      button.dataset.keyOutput = resolved.output;
      button.setAttribute('aria-label', resolved.ariaLabel ?? resolved.label);
      break;
    }
    case 'special': {
      button.textContent = keyDefinition.label;
      button.dataset.keyKind = 'special';
      button.dataset.action = keyDefinition.action;
      button.setAttribute('aria-label', keyDefinition.ariaLabel ?? keyDefinition.label);
      if (isRepeatableInput({ kind: 'special', action: keyDefinition.action })) {
        button.dataset.repeatable = 'true';
      }
      break;
    }
    case 'tmux': {
      const definition = TMUX_ACTION_DEFINITIONS[keyDefinition.action];
      const label = keyDefinition.label ?? definition.label;
      button.textContent = label;
      button.dataset.keyKind = 'tmux';
      button.dataset.tmuxAction = keyDefinition.action;
      button.setAttribute('aria-label', keyDefinition.ariaLabel ?? definition.ariaLabel ?? label);
      break;
    }
  }

  return button;
}

function getDispatchForButton(button: HTMLButtonElement): MobileDispatch | null {
  const modifier = button.dataset.modifier;
  if (modifier === 'ctrl' || modifier === 'alt' || modifier === 'shift') {
    return { kind: 'modifier', modifier };
  }

  if (button.dataset.nativeFallback === 'true') {
    return { kind: 'fallback' };
  }

  const action = button.dataset.action;
  if (isSpecialKeyAction(action)) {
    return { kind: 'special', action };
  }

  const tmuxAction = button.dataset.tmuxAction;
  if (isTmuxAction(tmuxAction)) {
    return { kind: 'tmux', action: tmuxAction };
  }

  const keyKind = button.dataset.keyKind;
  if (keyKind === 'text') {
    return { kind: 'text', text: button.dataset.keyOutput ?? '' };
  }

  return null;
}

function readMobileKeyboardPreferences(): MobileKeyboardPreferences {
  return {
    landscapeOpen: parseLandscapeOpenPreference(readStorageItem(LANDSCAPE_OPEN_STORAGE_KEY)),
    prefixPreset: parseTmuxPrefixPreset(readStorageItem(PREFIX_PRESET_STORAGE_KEY)),
  };
}

function readStorageItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorageItem(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage persistence failures.
  }
}

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Missing element #${id}`);
  }

  return element;
}

function requireTextAreaElement(id: string): HTMLTextAreaElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLTextAreaElement)) {
    throw new Error(`Missing textarea #${id}`);
  }

  return element;
}

function requireSelectElement(id: string): HTMLSelectElement {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLSelectElement)) {
    throw new Error(`Missing select #${id}`);
  }

  return element;
}

function requireButtonElement(parent: ParentNode, selector: string): HTMLButtonElement {
  const element = parent.querySelector(selector);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`Missing button ${selector}`);
  }

  return element;
}
function createWebSocketUrl(cols: number, rows: number, sessionId?: string): string {
  const url = new URL('/ws', window.location.href);
  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('cols', String(cols));
  url.searchParams.set('rows', String(rows));
  if (sessionId != null) {
    url.searchParams.set('id', sessionId);
  }
  return url.toString();
}

function encodeCtrlCharacter(character: string): string | null {
  const codePoint = character.codePointAt(0);
  if (codePoint === undefined || codePoint > 0x7f) {
    return null;
  }

  const upper = character.toUpperCase();
  if (upper >= 'A' && upper <= 'Z') {
    return String.fromCharCode(upper.charCodeAt(0) - 64);
  }

  switch (upper) {
    case '@':
    case ' ':
      return '\x00';
    case '[':
      return '\x1B';
    case '\\':
      return '\x1C';
    case ']':
      return '\x1D';
    case '^':
      return '\x1E';
    case '_':
      return '\x1F';
    case '?':
      return '\x7F';
    default:
      return null;
  }
}

function encodeCtrlKey(event: KeyboardEvent): string | null {
  if (!event.ctrlKey || event.altKey || event.metaKey) return null;
  const key = event.key;
  if (key.length !== 1) return null;
  return encodeCtrlCharacter(key);
}

function hasTransmissionModifiers(state: ModifierState): boolean {
  return state.ctrl !== 'off' || state.alt !== 'off';
}

function getViewportHeight(): number {
  return window.visualViewport?.height ?? window.innerHeight;
}

function getViewportWidth(): number {
  return window.visualViewport?.width ?? window.innerWidth;
}

function formatModifierText(modifier: ModifierName, mode: ModifierMode): string {
  const baseLabel = modifier === 'ctrl' ? 'Ctrl' : modifier === 'alt' ? 'Alt' : '⇧';
  switch (mode) {
    case 'off':
      return baseLabel;
    case 'armed':
      return `${baseLabel}•`;
    case 'locked':
      return `${baseLabel}⇪`;
  }
}

function formatModifierLabel(modifier: ModifierName, mode: ModifierMode): string {
  const baseLabel = modifier === 'ctrl' ? 'Ctrl' : modifier === 'alt' ? 'Alt' : 'Shift';
  switch (mode) {
    case 'off':
      return baseLabel;
    case 'armed':
      return `${baseLabel} armed for the next key`;
    case 'locked':
      return `${baseLabel} locked`;
  }
}

function isSpecialKeyAction(action: string | undefined): action is SpecialKeyAction {
  return action !== undefined && action in SPECIAL_KEY_DEFINITIONS;
}

function isTmuxAction(action: string | undefined): action is TmuxAction {
  return action !== undefined && action in TMUX_ACTION_DEFINITIONS;
}

function isKeyboardLayer(layer: string | undefined): layer is KeyboardLayer {
  return layer !== undefined && layer in LAYER_LAYOUTS;
}

function getButtonTarget(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof Element)) {
    return null;
  }

  const button = target.closest('button');
  return button instanceof HTMLButtonElement ? button : null;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  void bootstrap().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    document.body.textContent = `ghostty-web-cli failed to start: ${message}`;
  });
}
