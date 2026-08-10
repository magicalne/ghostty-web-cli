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
const SESSION_ID_STORAGE_KEY = 'wraith.session.id';
const TABS_STORAGE_KEY = 'wraith.tabs';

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
export type ModifierMode = 'off' | 'armed' | 'locked';
export type ModifierName = 'ctrl' | 'alt' | 'shift';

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

export interface ModifierState {
  ctrl: ModifierMode;
  alt: ModifierMode;
  shift: ModifierMode;
}

const DEFAULT_MODIFIER_STATE: ModifierState = {
  ctrl: 'off',
  alt: 'off',
  shift: 'off',
};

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
  | { kind: 'special'; action: SpecialKeyAction };

type RepeatableInput = Extract<MobileDispatch, { kind: 'special' }>;

interface ActiveRepeat {
  dispatch: RepeatableInput;
  timeoutId: number;
  intervalId: number | null;
}

export function isPhoneSizedTouchDevice(snapshot: MobileDeviceSnapshot): boolean {
  const hasTouchInput = snapshot.maxTouchPoints > 0 || snapshot.coarsePointer;
  const shortestEdge = Math.min(snapshot.viewportWidth, snapshot.viewportHeight);
  return hasTouchInput && shortestEdge <= MOBILE_PHONE_MAX_EDGE_PX;
}

export function deriveOrientation(snapshot: OrientationSnapshot): Orientation {
  return snapshot.viewportWidth > snapshot.viewportHeight ? 'landscape' : 'portrait';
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

export function isRepeatableInput(input: RepeatableInput): boolean {
  return REPEATABLE_SPECIAL_KEYS.has(input.action);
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

export interface SelectionCellRange {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/**
 * Row-major hit test for a 0-based buffer cell against an ordered selection
 * range (inclusive of both ends, matching the rendered highlight).
 */
export function isCellInSelection(col: number, row: number, range: SelectionCellRange): boolean {
  const { start, end } = range;
  if (row < start.y || row > end.y) {
    return false;
  }
  if (row === start.y && col < start.x) {
    return false;
  }
  if (row === end.y && col > end.x) {
    return false;
  }
  return true;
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
      this.handleTap();
    }

    // Keep focus off the terminal while the mobile key bar owns text input —
    // stealing focus here would collapse the OS keyboard mid-gesture.
    if (document.getElementById('app')?.dataset.mobileControls !== 'enabled') {
      this.terminal.focus();
    }

    this.gestureActive = false;
    this.inSelectionMode = false;
  }

  /**
   * Tap with no mouse tracking and no active selection drag. The copy
   * affordance is deliberately lazy: it appears only when the tap lands
   * inside an existing selection; a tap anywhere else dismisses the
   * selection instead of popping the button back up.
   */
  private handleTap(): void {
    if (!this.terminal.hasSelection()) {
      this.synthesizeMouseEvent('mousedown', this.anchorX, this.anchorY);
      this.synthesizeMouseEvent('mouseup', this.anchorX, this.anchorY);
      this.synthesizeMouseEvent('click', this.anchorX, this.anchorY);
      return;
    }

    if (this.isPointInSelection(this.anchorX, this.anchorY)) {
      this.showCopyButton();
      return;
    }

    this.terminal.clearSelection();
  }

  private isPointInSelection(cx: number, cy: number): boolean {
    const range = this.terminal.getSelectionPosition();
    if (!range) {
      return false;
    }

    const rect = this.canvas.getBoundingClientRect();
    const { width, height } = this.charSize;
    const col = Math.floor((cx - rect.left) / width);
    const row = Math.floor((cy - rect.top) / height) + this.terminal.getViewportY();
    return isCellInSelection(col, row, range);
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

  hideCopyButton(): void {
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
  private controlSocket: WebSocket | null = null;
  private dataSocket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private unloading = false;
  private exited = false;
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
    this.currentSessionId = options.sessionId ?? uuid();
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
        selectionBackground: 'rgba(63, 207, 142, 0.32)',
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
    if (!this.controlSocket || this.controlSocket.readyState !== WebSocket.OPEN) {
      this.connect();
    }
  }

  deactivate(): void {
    this.pane.hidden = true;
    this.touchHandler.hideCopyButton();
  }

  focus(): void {
    this.terminal.focus();
  }

  connect(): void {
    if (this.unloading) {
      return;
    }
    if (this.controlSocket && this.controlSocket.readyState <= WebSocket.CONNECTING) {
      return;
    }

    if (this.currentSessionId == null) {
      this.currentSessionId = uuid();
    }

    this.exited = false;
    this.controlSocket = new WebSocket(
      createControlSocketUrl(this.terminal.cols, this.terminal.rows, this.currentSessionId),
    );

    this.controlSocket.addEventListener('open', () => {
      this.sendResize(this.terminal.cols, this.terminal.rows);
    });

    this.controlSocket.addEventListener('message', (event) => {
      void this.handleControlEvent(event.data);
    });

    this.controlSocket.addEventListener('close', (event) => {
      this.handleSocketClose(event.code);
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
    this.teardownSockets();
    this.pane.remove();
  }

  sendSocketData(data: string): void {
    if (this.dataSocket?.readyState !== WebSocket.OPEN) {
      return;
    }

    this.dataSocket.send(data);
  }

  private sendResize(cols: number, rows: number): void {
    if (this.controlSocket?.readyState !== WebSocket.OPEN) {
      return;
    }

    this.controlSocket.send(JSON.stringify({ type: 'resize', cols, rows }));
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

  private teardownSockets(): void {
    this.controlSocket?.close();
    this.dataSocket?.close();
    this.controlSocket = null;
    this.dataSocket = null;
  }

  private handleSocketClose(code: number): void {
    if (this.unloading || this.reconnectTimer !== null) {
      return;
    }

    // 1000 = clean server-side close (the shell exited). Do not auto-respawn.
    if (code === 1000) {
      if (!this.exited) {
        this.exited = true;
        this.terminal.write('\r\n\u001b[33mSession ended.\u001b[0m\r\n');
      }
      return;
    }

    this.terminal.write('\r\n\u001b[31mConnection lost. Reconnecting...\u001b[0m\r\n');
    this.teardownSockets();
    this.scheduleReconnect();
  }

  private async handleControlEvent(data: Blob | string | ArrayBuffer): Promise<void> {
    const text = await decodePayload(data);

    let payload: {
      type?: string;
      id?: unknown;
      exitCode?: unknown;
      signal?: unknown;
      message?: unknown;
    };
    try {
      payload = JSON.parse(text) as typeof payload;
    } catch {
      return;
    }

    if (payload.type === 'session' && typeof payload.id === 'string') {
      this.applySessionId(payload.id);
      this.openDataSocket();
      return;
    }

    if (payload.type === 'exit') {
      this.exited = true;
      const code = typeof payload.exitCode === 'number' ? payload.exitCode : 0;
      const signal = typeof payload.signal === 'number' ? payload.signal : undefined;
      const suffix = signal !== undefined ? ` (signal ${signal})` : '';
      this.terminal.write(`\r\n\u001b[33mSession exited with code ${code}${suffix}.\u001b[0m\r\n`);
      return;
    }

    if (payload.type === 'error' && typeof payload.message === 'string') {
      this.exited = true;
      this.terminal.write(`\r\n\u001b[31m${payload.message}\u001b[0m\r\n`);
    }
  }

  private applySessionId(id: string): void {
    const oldId = this.currentSessionId;
    this.currentSessionId = id;
    if (oldId != null && oldId !== id) {
      this.onSessionIdUpdate(oldId, id);
    }
  }

  private openDataSocket(): void {
    if (this.dataSocket && this.dataSocket.readyState <= WebSocket.CONNECTING) {
      return;
    }
    const id = this.currentSessionId;
    if (id == null) {
      return;
    }

    this.dataSocket = new WebSocket(createDataSocketUrl(id));

    this.dataSocket.addEventListener('message', (event) => {
      void this.writeTerminalData(event.data);
    });

    this.dataSocket.addEventListener('close', (event) => {
      this.handleSocketClose(event.code);
    });
  }

  private async writeTerminalData(data: Blob | string | ArrayBuffer): Promise<void> {
    const text = await decodePayload(data);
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
  private readonly moreToggle: HTMLButtonElement;
  private readonly extraRow: HTMLElement;
  private extraRowVisible = false;
  private readonly fullscreenButton: HTMLButtonElement;
  private readonly keyboardToggle: HTMLButtonElement;
  private readonly pasteButton: HTMLButtonElement;
  private readonly pasteSheet: HTMLElement;
  private readonly pasteField: HTMLTextAreaElement;
  private readonly pasteClose: HTMLButtonElement;
  private readonly modifierButtons: Record<ModifierName, HTMLButtonElement>;
  private readonly input: HTMLTextAreaElement;
  private readonly abortController = new AbortController();

  private enabled = false;
  private orientation: Orientation;
  private keyboardOpen = false;
  private modifierState: ModifierState = { ...DEFAULT_MODIFIER_STATE };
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
    this.moreToggle = requireButtonElement(document, '#mobile-more-toggle');
    this.extraRow = requireElement('mobile-key-row-extra');
    this.fullscreenButton = requireButtonElement(document, '#mobile-fullscreen-toggle');
    this.keyboardToggle = requireButtonElement(document, '#mobile-keyboard-toggle');
    this.pasteButton = requireButtonElement(document, '#mobile-paste-button');
    this.pasteSheet = requireElement('mobile-paste-sheet');
    this.pasteField = requireTextAreaElement('mobile-paste-field');
    this.pasteClose = requireButtonElement(document, '#mobile-paste-close');
    this.modifierButtons = {
      ctrl: requireButtonElement(document, '[data-modifier="ctrl"]'),
      alt: requireButtonElement(document, '[data-modifier="alt"]'),
      shift: requireButtonElement(document, '[data-modifier="shift"]'),
    };
    this.input = requireTextAreaElement('mobile-input');
    this.orientation = deriveOrientation({
      viewportWidth: getViewportWidth(),
      viewportHeight: getViewportHeight(),
    });
  }

  initialize(): void {
    const signal = this.abortController.signal;
    this.controls.addEventListener('pointerdown', this.handleControlsPointerDown, { signal });
    this.controls.addEventListener('mousedown', this.handleControlsMouseDown, { signal });
    this.controls.addEventListener('click', this.handleBarClick, { signal });
    this.controls.addEventListener('pointerdown', this.handleBarPointerDown, { signal });
    this.moreToggle.addEventListener('click', this.handleMoreToggleClick, { signal });
    this.fullscreenButton.addEventListener('click', this.handleFullscreenClick, { signal });
    this.keyboardToggle.addEventListener('click', this.handleKeyboardToggleClick, { signal });
    this.pasteButton.addEventListener('click', this.handlePasteClick, { signal });
    this.pasteField.addEventListener('paste', this.handlePasteFieldPaste, { signal });
    this.pasteClose.addEventListener('click', this.handlePasteCloseClick, { signal });
    this.input.addEventListener('beforeinput', this.handleBeforeInput, { signal });
    this.input.addEventListener('input', this.handleInput, { signal });
    this.input.addEventListener('keydown', this.handleKeyDown, { signal });
    this.input.addEventListener('compositionstart', this.handleCompositionStart, { signal });
    this.input.addEventListener('compositionend', this.handleCompositionEnd, { signal });
    this.input.addEventListener('paste', this.handlePaste, { signal });
    this.input.addEventListener('focus', this.handleInputFocus, { signal });
    this.input.addEventListener('blur', this.handleInputBlur, { signal });
    window.addEventListener('resize', this.handleViewportChange, { signal });
    window.addEventListener('pointerup', this.stopRepeat, { signal });
    window.addEventListener('pointercancel', this.stopRepeat, { signal });
    window.addEventListener('blur', this.stopRepeat, { signal });
    document.addEventListener('fullscreenchange', this.handleFullscreenChange, { signal });
    document.addEventListener('fullscreenerror', this.handleFullscreenError, { signal });
    document.addEventListener('visibilitychange', this.handleVisibilityChange, { signal });
    window.addEventListener('pageshow', this.handleViewportChange, { signal });
    window.visualViewport?.addEventListener('resize', this.handleViewportChange, { signal });
    window.visualViewport?.addEventListener('scroll', this.handleViewportChange, { signal });

    this.syncFullscreenState();
    this.handleViewportChange();
  }

  isEnabled(): boolean {
    return this.enabled;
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

  /**
   * Focus contract: no button inside the mobile controls may ever take focus.
   * Canceling pointerdown (and mousedown for parity) keeps focus on the hidden
   * input, so the OS keyboard never collapses as a side effect of using the bar.
   * The keyboard is toggled exclusively by the dedicated keyboard button.
   */
  private readonly handleControlsPointerDown = (event: PointerEvent): void => {
    if (!this.enabled) {
      return;
    }

    if (getButtonTarget(event.target)) {
      event.preventDefault();
    }
  };

  private readonly handleControlsMouseDown = (event: MouseEvent): void => {
    if (!this.enabled) {
      return;
    }

    if (getButtonTarget(event.target)) {
      event.preventDefault();
    }
  };

  private readonly handleBarPointerDown = (event: PointerEvent): void => {
    if (!this.enabled) {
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


    if (dispatch.kind === 'special') {
      this.setPressedButton(button);
    }

    this.executeDispatch(dispatch);

    if (dispatch.kind === 'special' && isRepeatableInput(dispatch)) {
      this.startRepeat(dispatch);
    }
  };

  private readonly handleBarClick = (event: MouseEvent): void => {
    if (!this.enabled || event.detail !== 0) {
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

    this.executeDispatch(dispatch);
  };

  private readonly handleMoreToggleClick = (event: MouseEvent): void => {
    if (!this.enabled) {
      return;
    }

    event.preventDefault();
    this.setExtraRowVisible(!this.extraRowVisible);
  };

  private readonly handleFullscreenClick = (event: MouseEvent): void => {
    if (!this.enabled || !this.fullscreenSupported || this.fullscreenPending) {
      return;
    }

    event.preventDefault();
    this.fullscreenPending = true;
    void this.toggleFullscreen();
  };

  private readonly handleKeyboardToggleClick = (event: MouseEvent): void => {
    if (!this.enabled) {
      return;
    }

    event.preventDefault();
    this.toggleKeyboard();
  };

  private readonly handleInputFocus = (): void => {
    if (this.keyboardOpen) {
      return;
    }

    this.keyboardOpen = true;
    this.handleViewportChange();
    window.setTimeout(this.handleViewportChange, 100);
    window.setTimeout(this.handleViewportChange, 350);
  };

  private readonly handleInputBlur = (): void => {
    this.composing = false;
    if (!this.keyboardOpen) {
      return;
    }

    this.keyboardOpen = false;
    // Keyboard-dismiss viewport events arrive late or not at all on some
    // mobile browsers; re-measure now and after the animation settles so
    // --viewport-height does not stay stuck at the keyboard-open size.
    this.handleViewportChange();
    window.setTimeout(this.handleViewportChange, 100);
    window.setTimeout(this.handleViewportChange, 350);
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
    if (!this.enabled || event.isComposing) {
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
    if (!this.enabled || this.composing) {
      return;
    }

    this.commitInputValue();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) {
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
    if (this.enabled) {
      this.commitInputValue();
    }
  };

  private readonly handlePaste = (event: ClipboardEvent): void => {
    if (!this.enabled) {
      return;
    }

    const text = event.clipboardData?.getData('text/plain');
    if (!text) {
      return;
    }

    event.preventDefault();
    if (hasTransmissionModifiers(this.modifierState)) {
      this.commitText(text);
    } else {
      this.terminal.paste(text);
      this.clearInput();
    }

    this.focusInput();
  };

  private readonly handlePasteClick = async (event: MouseEvent): Promise<void> => {
    if (!this.enabled) {
      return;
    }
    event.preventDefault();

    // Secure context (localhost / HTTPS): read the clipboard directly.
    if (window.isSecureContext && navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text.length > 0) {
          this.terminal.paste(text);
        }
        return;
      } catch {
        // Permission denied or unavailable — fall back to the paste sheet.
      }
    }

    // Non-secure context (LAN IP): the OS paste gesture is the only way in.
    this.showPasteSheet();
  };

  private readonly handlePasteFieldPaste = (event: ClipboardEvent): void => {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (text.length > 0) {
      event.preventDefault();
      this.terminal.paste(text);
    }
    this.hidePasteSheet();
  };

  private readonly handlePasteCloseClick = (event: MouseEvent): void => {
    event.preventDefault();
    this.hidePasteSheet();
  };

  private showPasteSheet(): void {
    this.pasteSheet.hidden = false;
    this.pasteField.value = '';
    this.pasteField.focus();
  }

  private hidePasteSheet(): void {
    this.pasteSheet.hidden = true;
    if (this.pasteField.value.length > 0) {
      this.pasteField.value = '';
    }
  }

  private readonly handleViewportChange = (): void => {
    const viewportWidth = getViewportWidth();
    const viewportHeight = getViewportHeight();
    const viewportState = deriveViewportState({
      maxViewportHeight: this.maxViewportHeight,
      viewportHeight,
    });

    this.maxViewportHeight = viewportState.maxViewportHeight;
    this.appRoot.style.setProperty('--viewport-height', `${Math.round(viewportState.viewportHeight)}px`);
    // Browsers may pan the visual viewport (or scroll the layout viewport) to
    // reveal the focused input when the OS keyboard opens, and the pan can
    // outlive the keyboard — leaving black bands and a shifted app. Pin #app
    // to the visible area and undo any layout scroll.
    this.appRoot.style.top = `${Math.round(window.visualViewport?.offsetTop ?? 0)}px`;
    if (window.scrollX !== 0 || window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
    this.syncFullscreenState();

    this.enabled = isPhoneSizedTouchDevice({
      maxTouchPoints: navigator.maxTouchPoints,
      coarsePointer: window.matchMedia('(pointer: coarse)').matches,
      viewportWidth,
      viewportHeight,
    });
    this.orientation = deriveOrientation({ viewportWidth, viewportHeight });

    if (!this.enabled) {
      this.stopRepeat();
      this.setExtraRowVisible(false);
      this.input.blur();
      this.keyboardOpen = false;
      this.clearInput();
    }

    if (!this.enabled && this.fullscreenActive) {
      void this.exitFullscreenIfNeeded();
    }

    this.controls.hidden = !this.enabled;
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
        this.modifierState = toggleModifierState(this.modifierState, dispatch.modifier);
        this.render();
        return;
      case 'special':
        this.dispatchSpecialAction(dispatch.action);
        return;
    }
  }

  private startRepeat(dispatch: RepeatableInput): void {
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
        this.dispatchSpecialAction(dispatch.action);
      }, MOBILE_REPEAT_INTERVAL_MS);
    }, MOBILE_REPEAT_INITIAL_DELAY_MS);

    this.activeRepeat = {
      dispatch,
      timeoutId,
      intervalId: null,
    };
  }

  private toggleKeyboard(): void {
    if (this.keyboardOpen) {
      this.input.blur();
      return;
    }

    this.focusInput();
  }

  private setExtraRowVisible(visible: boolean): void {
    this.extraRowVisible = visible;
    this.extraRow.hidden = !visible;
    this.moreToggle.setAttribute('aria-pressed', visible ? 'true' : 'false');
    this.moreToggle.setAttribute('aria-label', visible ? 'Hide extra keys' : 'Show more keys');
    this.scheduleFit();
  }

  private focusInput(): void {
    this.input.focus({ preventScroll: true });
    const selectionStart = this.input.value.length;
    this.input.setSelectionRange(selectionStart, selectionStart);
  }

  private render(): void {
    this.syncFullscreenState();

    this.appRoot.dataset.mobileControls = this.enabled ? 'enabled' : 'hidden';
    this.appRoot.dataset.mobileOrientation = this.orientation;
    this.appRoot.dataset.mobileKeyboard = String(this.keyboardOpen);
    this.appRoot.dataset.mobileFullscreen = String(this.fullscreenActive);

    this.controls.hidden = !this.enabled;
    if (!this.enabled) {
      this.setExtraRowVisible(false);
      this.hidePasteSheet();
    }

    this.syncModifierButtons();
    this.syncUtilityControls();
    this.scheduleFit();
  }

  private syncModifierButtons(): void {
    for (const modifier of MODIFIER_NAMES) {
      const button = this.modifierButtons[modifier];
      const mode = this.modifierState[modifier];
      button.dataset.mode = mode;
      button.setAttribute('aria-pressed', mode === 'off' ? 'false' : 'true');
      button.setAttribute('aria-label', formatModifierLabel(modifier, mode));
    }
  }

  private syncUtilityControls(): void {
    const showFullscreenToggle = this.enabled && (this.fullscreenSupported || this.fullscreenActive);

    this.fullscreenButton.hidden = !showFullscreenToggle;
    this.fullscreenButton.setAttribute('aria-pressed', this.fullscreenActive ? 'true' : 'false');
    this.fullscreenButton.setAttribute(
      'aria-label',
      this.fullscreenActive ? 'Exit browser fullscreen' : 'Enter browser fullscreen',
    );

    this.keyboardToggle.setAttribute('aria-pressed', this.keyboardOpen ? 'true' : 'false');
    this.keyboardToggle.setAttribute(
      'aria-label',
      this.keyboardOpen ? 'Hide system keyboard' : 'Show system keyboard',
    );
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

  private commitInputValue(): void {
    this.commitText(this.input.value);
  }

  private commitText(text: string): void {
    const { data, nextState } = applyTextModifiers(text, this.modifierState);
    if (data.length > 0) {
      this.sendData(data);
    }

    this.modifierState = nextState;
    this.clearInput();
    this.render();
  }

  private clearInput(): void {
    if (this.input.value.length > 0) {
      this.input.value = '';
    }
  }

  private dispatchSpecialAction(action: SpecialKeyAction): void {
    const definition = SPECIAL_KEY_DEFINITIONS[action];
    this.dispatchTerminalKey({
      key: definition.key,
      code: definition.code,
      ctrlKey: this.modifierState.ctrl !== 'off',
      altKey: this.modifierState.alt !== 'off',
      shiftKey: this.modifierState.shift !== 'off',
      metaKey: false,
    });

    this.modifierState = consumeModifierState(this.modifierState);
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

function getDispatchForButton(button: HTMLButtonElement): MobileDispatch | null {
  const modifier = button.dataset.modifier;
  if (modifier === 'ctrl' || modifier === 'alt' || modifier === 'shift') {
    return { kind: 'modifier', modifier };
  }

  const action = button.dataset.action;
  if (isSpecialKeyAction(action)) {
    return { kind: 'special', action };
  }

  return null;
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

function requireButtonElement(parent: ParentNode, selector: string): HTMLButtonElement {
  const element = parent.querySelector(selector);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`Missing button ${selector}`);
  }

  return element;
}
function createControlSocketUrl(cols: number, rows: number, sessionId: string): string {
  const url = buildWebSocketUrl('/control');
  url.searchParams.set('cols', String(cols));
  url.searchParams.set('rows', String(rows));
  url.searchParams.set('id', sessionId);
  return url.toString();
}

function createDataSocketUrl(sessionId: string): string {
  const url = buildWebSocketUrl('/data');
  url.searchParams.set('id', sessionId);
  return url.toString();
}

function buildWebSocketUrl(pathname: string): URL {
  const url = new URL(pathname, window.location.href);
  url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return url;
}

async function decodePayload(data: Blob | string | ArrayBuffer): Promise<string> {
  if (typeof data === 'string') {
    return data;
  }
  if (data instanceof Blob) {
    return data.text();
  }
  return new TextDecoder().decode(data);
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
    document.body.textContent = `wraith failed to start: ${message}`;
  });
}
