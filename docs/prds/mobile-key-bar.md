# Mobile Key Bar for wraith

## Problem

The current mobile key bar fails at its one job: letting you drive a terminal from a phone.

1. **The soft keyboard is fragile.** Only the dispatch keys (`Ctrl`, arrows, …) suppress focus
   theft on `pointerdown`. Every utility button (`⋯`, `✕`, `◉`, `⌨`, `⛶`, `📋`) takes focus on
   tap, blurring the hidden input and collapsing the OS keyboard. Separately, every canvas
   `touchend` calls `terminal.focus()`, which also steals focus. Result: the keyboard dies on
   almost any bar interaction.
2. **The keyboard is buried.** Summoning it requires ◉ (open bar) → ⋯ (page 2) → ⌨ — three taps
   across two transient surfaces — and the bar "flip" collapses again on dismiss.
3. **No spatial memory.** The bar is a `flex-wrap` bag whose keys reflow between pages,
   orientations, and modifier states (labels mutate: `Ctrl` → `Ctrl•` → `Ctrl⇪`).
4. **Two overlapping mode systems** (dot ⇄ bar, primary ⇄ more) exist to hide the bar, not to
   make keys reachable.
5. **The bar overlays terminal content.** `#mobile-controls` is absolutely positioned over the
   bottom rows, hiding tmux status lines and shell prompts whenever it is open.

## Goals

- The OS keyboard **never** disappears as a side effect of touching the key bar. Keyboard
  visibility is controlled by exactly one explicit affordance.
- One persistent bar. No dot mode, no pages, no mode state machine.
- Stable key positions: fixed order, fixed sizes, no wrapping, no label mutation.
- Every key reachable in ≤ 2 taps, keyboard toggle in ≤ 1.
- The bar never covers terminal content; the terminal resizes around it.

## Non-goals

- Configurable/user-defined key layouts (Termux-style `extra-keys` config).
- Landscape-specific alternative layouts beyond what flex sizing gives for free.
- Haptics, key press sounds, long-press key popups.
- Changing the desktop experience in any way.

## Design

### Layout

```
┌──────────────────────────────────────────────────────────────┐
│ terminal panes (flex: 1 — shrinks around the bar)            │
├──────────────────────────────────────────────────────────────┤
│ [Esc][Tab][Ctrl][←][↑][↓][→][Alt][Shift][⋯]  ⋯ scroll │ [⌨] │  row 1
├──────────────────────────────────────────────────────────────┤
│ [Home][End][PgUp][PgDn][Paste][Fullscreen]                   │  row 2 (collapsed)
└──────────────────────────────────────────────────────────────┘
```

- `#mobile-controls` becomes an **in-flow** flex child at the bottom of `#app` (no longer an
  overlay). The terminal pane shrinks to the remaining space; `scheduleFit()` already re-fits
  on every render.
- **Row 1** is always visible: a horizontally scrollable strip ordered by reach priority
  (`Esc Tab Ctrl ← ↑ ↓ → Alt Shift ⋯`) so the shell-critical keys and the full arrow cluster
  fit a 390 px portrait viewport without scrolling, followed by the **pinned `⌨` keyboard
  toggle** that never scrolls out of reach. Keys have fixed dimensions and do not grow,
  shrink, or wrap; the strip's trailing edge fades to hint that more keys exist.
- **Row 2** is collapsed by default and toggled by `⋯` (chevron rotates, `aria-pressed`).
  It holds low-frequency keys: `Home End PgUp PgDn`, Paste, Fullscreen. No paging — row 1
  never changes.
- Dot mode, the trigger button, and the dismiss button are **removed**. `data-mobile-mode`
  and the `dot ⇄ bar` state machine are deleted, not deprecated.

### Keyboard visibility model (the focus contract)

Exactly one actor moves focus: the `⌨` toggle (`focus()` ↔ `blur()` on `#mobile-input`).

- **Every** button inside `#mobile-controls` calls `preventDefault()` on `pointerdown` (and
  `mousedown` for parity), so tapping a key never moves focus and never dismisses the OS
  keyboard. `click` still fires; behavior is unchanged for keyboard-assist users.
- `TouchGestureHandler` no longer calls `terminal.focus()` on `touchend` when mobile controls
  are enabled (read from `#app[data-mobile-controls]` — the same flag CSS keys off). On
  non-mobile touch devices the focus behavior is unchanged.
- Consequences: keyboard stays open while using keys, modifiers, paste, fullscreen, and the
  row-2 expander; it closes only via `⌨` or the OS back gesture.

### Modifier model

- Unchanged state machine: `off → armed → locked → off`; `armed` applies to the next key then
  auto-clears; `locked` persists. Key repeat (arrows, Backspace, …) unchanged.
- Labels are **static** (`Ctrl`, `Alt`, `Shift`). State is communicated purely visually:
  off = default key, armed = accent outline + tinted background, locked = solid accent fill.
  ARIA labels keep the full "armed for the next key" / "locked" phrasing.

### Copy & selection interaction (companion contract)

The copy affordance stops being trigger-happy. With a selection active:

- **Tap inside the selection** → the Copy button appears, anchored above the tap.
- **Tap anywhere outside the selection** → selection clears, no button appears, nothing else
  happens (a dismiss tap never follows links).
- **Tap Copy** → clipboard write, selection clears, button hides.
- The button never appears automatically on selection end or on arbitrary taps.
- Hit-testing uses `terminal.getSelectionPosition()` (xterm-compatible buffer range) mapped
  through `getViewportY()`, so "inside" means literally inside the highlighted cells.

### Visual direction

Professional terminal chrome, not a dashboard:

- True-black canvas; neutral near-black panels (`#0a0a0a`–`#181818`); 1 px hairline borders;
  no gradients, no glow shadows.
- One accent: a phosphor emerald (`#3fcf8e`) reserved for active/pressed/armed states and
  the selection tint. Solid accent fill + dark ink for locked modifiers.
- Emoji glyphs (`◉ ⌨ 📋 ⛶`) replaced with inline SVG icons (keyboard, chevron, clipboard,
  fullscreen corners) at `currentColor`; text labels for everything else.
- UI chrome in the system sans stack; terminal content stays monospace. Consistent 6 px
  radius on keys, 8 px on sheets.

## Acceptance criteria

1. With the OS keyboard open, tapping **every** key-bar button (keys, modifiers, `⋯`, `⌨`,
   Paste, Fullscreen) leaves the keyboard open — `document.activeElement` never leaves
   `#mobile-input` except via the `⌨` toggle itself.
2. `⌨` is visible at all times in row 1 and toggles the keyboard in one tap.
3. The bar is visible whenever mobile controls are enabled; there is no collapsed/dot state.
   `data-mobile-mode` does not exist in the DOM.
4. Bar keys keep identical position and size across modifier states and row-2 expansion.
5. The bar never overlaps terminal content: the bottom terminal row's bounding box stays
   above the bar's top edge, in portrait and landscape, with row 2 open and closed.
6. Selection: tap-inside shows Copy; tap-outside clears selection with no button; Copy
   writes to the clipboard and dismisses both; no popup on selection end.
7. `bun test` passes with updated markup assertions.

## Risks

| Risk | Mitigation |
|---|---|
| `preventDefault()` on `pointerdown` suppresses compat mouse events and breaks a handler | All bar handlers already run on `pointerdown`/`click`; verified end-to-end in the headless phone harness |
| In-flow bar causes PTY resize churn when row 2 toggles or keyboard opens | Refit is rAF-batched (`scheduleFit`); resize messages are idempotent |
| `getSelectionPosition()` coordinate space misunderstood (buffer vs viewport rows) | Verified empirically in the browser harness against a live selection before shipping the hit-test |
| iOS Safari ignores `pointerdown` cancelation for focus suppression | Also cancel `mousedown`; iOS ≥ 13 honors pointer cancelation — assert `activeElement` in the harness |
| Users lose the dot's "max screen" mode | Row 1 is a single 38 px strip; fullscreen toggle remains one expand away |
