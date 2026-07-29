# Mobile Touch Interaction for wraith

## Problem

Two issues on mobile:

1. **No scrolling.** ghostty-web only handles `wheel` events for scrolling. Mobile browsers never synthesize `wheel` from touch. Result: scrollback is unreachable.

2. **No mouse mode.** tmux `set -g mouse on` enables mouse tracking (DECSET 1000/1002/1006). When active, the terminal must send mouse escape sequences (`\x1b[<Cb;Cx;CyM`) back to the PTY for every mouse event — clicks, drags, and scrolls. ghostty-web **never generates these sequences**. Its `handleMouseDown`, `handleMouseMove`, `handleWheel` handlers only manage scrollbar drag, link hover, and buffer scroll. The `hasMouseTracking()` API exists but is never called internally. Result: tmux mouse mode is completely broken even on desktop; on mobile it's doubly broken because there are also no touch→mouse event translations.

## Available ghostty-web APIs

| API | Purpose |
|---|---|
| `terminal.hasMouseTracking(): boolean` | Query if the application has enabled mouse tracking (DECSET 1000/1002/1003/1006) |
| `terminal.isAlternateScreen(): boolean` | Query if alternate screen buffer is active |
| `terminal.input(data: string): void` | Send data through the `onData` pipeline to the PTY |
| `terminal.scrollLines(n)` / `scrollPages(n)` / `scrollToTop()` / `scrollToBottom()` | Direct buffer scrolling (bypasses mouse mode) |
| `terminal.getSelection(): string` | Get selected text |
| `terminal.hasSelection(): boolean` | Check if text is selected |
| `terminal.clearSelection(): void` | Clear selection |

## Mouse Escape Sequences (SGR-Extended, mode 1006)

tmux uses SGR-extended mouse mode (`\x1b[?1006h`). Encoding:

```
\x1b[<Cb;Cx;CyM    (press/event)
\x1b[<Cb;Cx;Cym    (release)
```

| Field | Value |
|---|---|
| `Cb` | Button: 0=left, 1=middle, 2=right, 35=all-released. Add 32 for motion, 64 for wheel |
| `Cx` | Column (1-based) |
| `Cy` | Row (1-based) |

**Wheel:**
```
scroll up:   \x1b[<64;Cx;CyM
scroll down:  \x1b[<65;Cx;CyM
```

**Click:**
```
press:   \x1b[<0;Cx;CyM
release: \x1b[<0;Cx;Cym
```

**Drag (motion, mode 1002/1003):**
```
motion:  \x1b[<32;Cx;CyM
```

## Proposal: TouchGestureHandler

A class attached to each `BrowserTabSession`'s canvas. It classifies touch gestures and either:
- **If `terminal.hasMouseTracking()` is true** → generates SGR mouse escape sequences via `terminal.input()`
- **If mouse tracking is off** → uses ghostty-web's buffer scroll API or synthesizes DOM mouse events for selection/links

### Decision tree

```
touchstart (1 finger)
├── record anchor (clientX, clientY, time)
├── start longPressTimer (500ms)
│
├── touchmove < 10px → ignore
│
├── touchmove ≥ 10px → cancel longPressTimer
│   ├── hasMouseTracking()?
│   │   ├── YES → send \x1b[<32;col;rowM on each move  (drag/motion)
│   │   └── NO  → scrollLines(dy) on each move
│   │
│   └── accumulate dy for scroll
│
├── longPressTimer fires (no move)
│   ├── hasMouseTracking()?
│   │   ├── YES → send \x1b[<0;col;rowM  (left press at anchor)
│   │   └── NO  → synthesize mousedown → selection mode
│   │            + on touchmove → synthesize mousemove (extend)
│   │            + on touchend → mouseup (copy-on-select suppressed;
│   │              copying happens only via the explicit Copy button)
│   │
│
└── touchend < 500ms & < 10px → TAP
    ├── hasMouseTracking()?
    │   ├── YES → send press + release: \x1b[<0;col;rowM \x1b[<0;col;rowm
    │   └── NO  → selection active?
    │           ├── tap INSIDE selection  → show Copy button above the tap
    │           ├── tap OUTSIDE selection → clearSelection(), nothing else
    │           └── no selection → synthesize mousedown + mouseup + click
    │               (focus terminal, enable link clicks)
```

The Copy button is the single explicit copy action: it appears only on a tap
inside an existing selection (hit-tested via `terminal.getSelectionPosition()`
mapped through `getViewportY()`), copies + clears on tap, and hides on any
other gesture. When mobile controls are enabled (`#app[data-mobile-controls]`),
touchend does **not** call `terminal.focus()` — the hidden mobile input keeps
focus so the OS keyboard stays open.

### Scroll handling (touch drag, no mouse tracking)

```typescript
onTouchMove(e: TouchEvent) {
  const dy = (this.lastY - touch.clientY) / this.charHeight;
  if (Math.abs(dy) >= 1) {
    this.terminal.scrollLines(Math.round(dy));
    this.lastY = touch.clientY;
  }
}
```

### Scroll handling (touch drag, mouse tracking ON)

```typescript
onTouchMove(e: TouchEvent) {
  const col = Math.floor((touch.clientX - rect.left) / this.charWidth) + 1;
  const row = Math.floor((touch.clientY - rect.top) / this.charHeight) + 1;
  this.terminal.input(`\x1b[<32;${col};${row}M`);  // button 0 + motion (0+32)
}
```

### Wheel from scroll (mouse tracking ON)

For scroll gestures when mouse tracking is active, send wheel events:

```typescript
const accumulated = this.lastY - touch.clientY;
const lines = Math.round(accumulated / this.charHeight);
if (lines !== 0) {
  const col = Math.floor((touch.clientX - rect.left) / this.charWidth) + 1;
  const row = Math.floor((touch.clientY - rect.top) / this.charHeight) + 1;
  for (let i = 0; i < Math.abs(lines); i++) {
    const cb = lines > 0 ? 64 : 65;  // 64=scroll up, 65=scroll down
    this.terminal.input(`\x1b[<${cb};${col};${row}M`);
  }
  this.lastY = touch.clientY;
}
```

### Implementation details

**Where:** New class `TouchGestureHandler`. Instantiated in `BrowserTabSession` constructor after `terminal.open()`. Disposed in `dispose()`.

**Canvas reference:** `this.pane.querySelector('canvas')` — available immediately after `terminal.open()`.

**charWidth / charHeight:** Measure once on construction and on resize:
```
charHeight = canvas.getBoundingClientRect().height / terminal.rows
charWidth = canvas.getBoundingClientRect().width / terminal.cols
```

**Mouse tracking check:** Called on every `touchstart` and cached for the gesture duration. The state can change between gestures (e.g., entering/leaving tmux), but not mid-gesture.

**`touch-action: none` on canvas:** Required. Prevents browser from intercepting touches for scroll/zoom. The handler provides all touch behavior.

```css
.terminal-pane canvas {
  touch-action: none;
}
```

**`preventDefault()` on all touch events:** Prevents browser-synthesized mouse events from firing alongside our own.

### Files changed

| File | Change |
|---|---|
| `src/assets/app.ts` | Add `TouchGestureHandler`. Instantiate in `BrowserTabSession`. |
| `src/assets/app.css` | Add `touch-action: none` on `.terminal-pane canvas`. |
| `test/app.test.ts` | Unit tests for SGR encoding, gesture classification. |

### Scope exclusions

- **Pinch-to-zoom.** Terminal font size is fixed.
- **Momentum scrolling.** Direct 1:1 touch tracking for v1.
- **Middle/right button simulation.** Only left-button (tap) and wheel (drag) for now.
- **X10 mouse protocol (mode 1000).** tmux uses SGR (1006). We only implement SGR.

### Risks

| Risk | Mitigation |
|---|---|
| Browser synthetic mouse events duplicate our input | `e.preventDefault()` on all handled touch events |
| `hasMouseTracking()` check stale during gesture | Cache per-gesture (checked on `touchstart`) — mouse mode doesn't change mid-gesture |
| charHeight wrong on high-DPI / orientation change | Recalculate on resize event |
| ghostty-web canvas not in DOM at construction time | Attach after `terminal.open(this.pane)` which creates the canvas |
| Selection + scroll + mouse-mode conflict | `hasMouseTracking()` gate: when ON, everything goes through mouse protocol; when OFF, use scroll/selection |
