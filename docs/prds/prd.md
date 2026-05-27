# PRD: Custom Mobile Keyboard for the Ghostty Web Terminal

## Status
Proposed

## Summary
Ghostty Web needs a mobile-only, in-page custom keyboard experience that treats terminal entry as a first-class interaction instead of relying on the browser or Android software keyboard plus a supplemental toolbar. The next-stage product should keep the terminal output visible while the user types, present an opaque keyboard surface with terminal-grade control keys, stay hidden behind a lightweight floating trigger in portrait, and expand into a large split typing workspace in landscape.

This PRD defines the product direction for that experience. It is intentionally implementation-aware enough to guide delivery, but it remains product-first and does not prescribe a final code architecture.

## Problem Statement
The current mobile path is a compromise: the page exposes a textarea to summon the native software keyboard and adds a small toolbar for missing terminal keys. That approach is workable for short text entry, but it fails the target mobile-terminal experience in three ways:

1. It gives control of the screen to the system keyboard, which can hide too much of the console and make it hard to watch output while typing.
2. It limits terminal-grade controls to a narrow toolbar, which is not sufficient for tmux-heavy work such as prefix sequences, pane navigation, window switching, and rapid corrective input.
3. It does not provide a distinct landscape mode optimized for serious typing or command-and-control work on a phone.

The result is an experience that is acceptable for occasional input but insufficient for the intended use case: staying connected to a live terminal session on a phone and acting quickly without losing sight of terminal output.

## Users and Primary Use Cases
### Primary users
- Developers and operators connecting to long-running terminal or tmux sessions from a phone.
- Users monitoring console output and intervening with short but precise commands.
- Users who need terminal control keys that are not reliably available through the system keyboard.

### Primary use cases
- Attach to an existing tmux session from a phone and keep logs or shell output visible while typing commands.
- Send tmux prefix sequences and pane or window shortcuts without switching mental modes or hunting through browser UI chrome.
- Make quick edits, rerun commands, navigate history, and move around the prompt while watching terminal feedback.
- Rotate to landscape for a larger, dedicated typing workspace when more sustained interaction is needed.

## Goals
- Deliver a mobile-only keyboard experience that is purpose-built for terminal interaction.
- Keep console output visible while the user types, especially in landscape.
- Replace the transparent/native-keyboard feel with an opaque in-page keyboard deck that visually belongs to the Ghostty terminal surface.
- Hide the keyboard by default in portrait behind a small floating trigger so the terminal remains the primary surface until the user chooses to type.
- Provide a landscape mode that becomes a large split workspace: console on top, opaque keyboard deck on bottom.
- Make tmux-centric control keys and modifier workflows fast enough for real use, not just emergency fallbacks.
- Preserve a path to the system keyboard for cases where the user explicitly wants native text entry.

## Non-Goals
- Replacing the desktop or tablet experience.
- Redesigning the terminal renderer, PTY transport, or session model.
- Defining the final implementation details of key-event synthesis, DOM structure, or state-management internals.
- Supporting every terminal workflow on day one; the focus is a high-confidence mobile shell and tmux interaction model.
- Making the custom keyboard transparent, partially overlay-only, or visually secondary to the native IME.

## Current Product Context
The current implementation is the right starting point for this PRD because it already identifies the mobile terminal problem space, but it is still architected around native soft-keyboard entry rather than a purpose-built in-page keyboard.

### What exists today
- `src/assets/index.html` renders the terminal shell plus a hidden-by-default `#mobile-controls` region containing a single `#mobile-input` textarea and a compact toolbar for Ctrl, Alt, Esc, Tab, Enter, Backspace, Space, and arrow keys.
- `src/assets/app.ts` wires that UI through `MobileInputController`, which enables the controls only for phone-sized touch devices, forwards textarea input into the terminal, tracks Ctrl and Alt as off/armed/locked modifiers, dispatches toolbar special keys, and uses `visualViewport` height changes to infer whether the native keyboard is open.
- `src/assets/app.css` styles the mobile controls as a docked bottom strip with a translucent panel background, a text field, and a responsive toolbar that becomes denser in landscape.
- `test/app.test.ts` verifies phone-sized gating, modifier transitions, ctrl-space encoding, and viewport-based software-keyboard detection.
- `test/server.test.ts` verifies that the served browser assets expose the current mobile control markup and client bundle hooks.

### Why the current state is insufficient
- The product centers the textarea as the path to text entry, which means the browser and OS keyboard still dictate how much of the console remains visible.
- Landscape only compresses and reflows the same toolbar; it does not switch into a dedicated typing workspace.
- The current toolbar exposes a minimal set of terminal keys, but tmux-heavy actions still feel like workarounds instead of a cohesive keyboard model.
- The translucent docked strip reads as a supplemental control bar, not as the primary typing surface for serious mobile terminal use.

This PRD keeps the current textarea-and-toolbar path as the starting point for migration, but the target product is materially different: an opaque, in-page custom keyboard experience that remains visually and functionally inside the terminal surface.

## Target Interaction Model
The custom keyboard is a mobile-only in-page surface. “Full-screen keyboard” in this document means Ghostty renders its own typing workspace inside the page; it does not mean handing control to the Android or browser system IME.

### Portrait: hidden by default
- The default portrait state keeps the terminal as the dominant surface.
- A small floating trigger, such as a dot or pie button, remains visible above the terminal chrome and safe-area inset without obscuring important terminal content.
- The trigger opens the custom keyboard deck in-page. It does not depend on focusing the native textarea to summon the OS keyboard.
- The closed state should feel intentionally minimal: glanceable output first, typing controls second.

### Portrait: keyboard open
- When opened, the keyboard rises as an opaque deck attached to the page, not as a transparent overlay floating above the terminal.
- The console remains visible above the deck so the user can read output and continue typing without dismissing the keyboard.
- The open state should preserve enough terminal height to keep recent output and the active prompt legible on common phone sizes.
- The user can close the deck with a dedicated dismiss control or by reusing the floating trigger.
- Rotation from portrait-open into landscape should carry the session directly into the landscape typing workspace without losing context or text-entry state.

### Landscape: full typing workspace
- Landscape is optimized for active command entry, not for preserving the portrait hidden state.
- On entering landscape, the mobile experience should switch into a dedicated split workspace that uses the full browser viewport: console panel on top, opaque keyboard deck on bottom.
- The console panel remains continuously visible while the keyboard deck is active so the user can watch command output, prompts, or tmux status while typing.
- The keyboard deck is larger, denser, and more capable than the portrait version, with room for primary typing keys plus terminal and tmux controls.
- The user may still collapse the workspace when they want maximum console area, but landscape should default toward typing readiness rather than toward a hidden keyboard.

### State transitions
- Portrait closed -> portrait open: tap the floating trigger.
- Portrait open -> portrait closed: tap the dismiss affordance or floating trigger again.
- Portrait -> landscape: enter the split typing workspace, preserving terminal context and modifier state where sensible.
- Landscape -> portrait: return to the prior portrait state, preferring the user’s last explicit portrait choice rather than forcing the keyboard open.
- Across all states, orientation changes must not drop terminal focus, send unintended keystrokes, or hide the console behind the system keyboard unless the user explicitly requests the system keyboard fallback.

## Keyboard Model and Behavior
### Layout model
- The keyboard deck must be opaque and visually self-contained. It should read as a deliberate terminal workspace, not as a floating accessory bar.
- The custom deck should provide a complete typing path for common shell commands without requiring the system keyboard for ordinary terminal use.
- Portrait may use compact layering to conserve space, but landscape should expose more controls directly instead of hiding critical terminal actions behind multiple taps.
- The layout should prioritize the characters and controls that matter most in shell and tmux workflows: letters, numbers, punctuation commonly used in commands, arrows, Tab, Esc, Enter, Backspace, Ctrl, Alt, and Shift.

### Keyboard layers
- **Base layer:** primary text entry, Space, Enter, Backspace, Tab, arrows, and the most common shell punctuation.
- **Symbols/navigation layer:** less-common punctuation plus navigation keys such as Home, End, Page Up, and Page Down as space allows.
- **tmux layer or command rail:** a dedicated path to tmux-first controls, available directly in landscape and reachable in portrait without deep menu nesting.

### Modifier behavior
- Ctrl and Alt should support three clear states: off, one-shot, and locked, matching the mental model already present in the current mobile controls.
- Active modifiers must be visually obvious on the keyboard surface so users can trust the next key they send.
- One-shot modifiers are consumed by the next terminal key or text commit; locked modifiers persist until explicitly turned off.
- Shift should behave like a real keyboard modifier for case and symbol entry, with a clear momentary state and a locked state.
- Modifier interactions must remain predictable across orientation changes and keyboard-layer switches.

### Repeat behavior
- Press-and-hold repeat is required for Backspace and arrow keys.
- Repeat should also be available for other safe navigation keys where it improves terminal usability, such as Page Up and Page Down.
- Repeat must not apply to destructive tmux shortcuts such as pane splits or window creation.
- The UI should provide immediate pressed-state feedback before repeat begins so users can distinguish a tap from a hold.

### tmux-first controls
- The keyboard must support both raw terminal input and high-frequency tmux workflows.
- A dedicated Prefix key should exist so users can explicitly send the tmux prefix without emulating it through multiple modifier taps.
- The product should also expose direct shortcuts for the most common tmux actions: split pane horizontally, split pane vertically, move between panes, switch windows, create a new window, and enter copy mode.
- These tmux shortcuts may be implemented as terminal key sequences under the hood, but they should be presented in the UI as clear actions instead of expecting the user to remember every sequence.
- If Ghostty can determine a user-configured tmux prefix in the future, the Prefix key should honor it; otherwise the default experience may target the standard tmux prefix while remaining configurable later.

### System keyboard fallback
- The custom keyboard is the primary experience. The system keyboard is an explicit fallback, not the default mobile entry path.
- The user should be able to invoke the system keyboard on demand for cases such as password-manager integration, dictation, or input methods the custom deck does not yet support.
- When fallback is active, the product should make it clear that console visibility and terminal-grade controls may be reduced compared with the custom keyboard workspace.
- Exiting fallback should return the user to the prior custom-keyboard state without resetting the terminal session.

## Constraints and Assumptions
- The feature is mobile-only and should activate only for phone-class touch layouts; desktop and tablet behavior remain out of scope for this PRD.
- The primary typing experience must stay inside the page so the console can remain visible while the user types.
- The custom keyboard must respect safe-area insets, orientation changes, and browser viewport resizing without corrupting terminal focus or session continuity.
- The product should build from the existing mobile terminal entry path rather than assuming a separate mobile app or a separate rendering stack.
- The PRD is intentionally product-first: it defines user-facing behavior and delivery boundaries, not the final code-level design.

## Representative User Flows
### 1. Quick intervention in portrait
1. The user opens a terminal session on a phone in portrait.
2. The terminal is the dominant surface, and the custom keyboard is hidden behind a floating trigger.
3. The user sees output that requires a quick response, taps the trigger, and opens the opaque keyboard deck.
4. The user sends a short command or tmux prefix sequence while still reading the latest console output.
5. The user dismisses the deck and returns to a mostly full-screen terminal.

### 2. Sustained typing in landscape
1. The user rotates the phone to landscape while actively working in the session.
2. Ghostty switches into the split typing workspace with the console on top and the keyboard deck on the bottom.
3. The user types commands, navigates tmux panes or windows, and watches output in real time without leaving the workspace.
4. The user finishes, collapses the workspace if desired, or rotates back to portrait and returns to their previous portrait state.

### 3. Explicit fallback to the system keyboard
1. The user is in the custom keyboard workspace but needs a native capability such as password-manager fill, dictation, or an unsupported input method.
2. The user explicitly chooses the system keyboard fallback.
3. Ghostty hands text entry to the system keyboard and clearly signals that console visibility and terminal controls may be reduced.
4. When the user exits fallback, Ghostty restores the custom keyboard workspace in its prior state.

## ASCII Wireframes
### Portrait: hidden by default
```text
+----------------------------------+
| terminal output                  |
|                                  |
| $ tail -f app.log                |
| ...                              |
|                              (•) |
+----------------------------------+
```

### Portrait: keyboard open
```text
+----------------------------------+
| terminal output / prompt         |
| recent lines stay visible        |
|----------------------------------|
| [Esc][Tab][Ctrl][Alt][←][→]      |
| [ q ][ w ][ e ][ r ][ t ] ...    |
| [ a ][ s ][ d ][ f ][ g ] ...    |
| [123][Space..............][↵]    |
+----------------------------------+
```

### Landscape: split typing workspace
```text
+------------------------------------------------------+
| terminal output / tmux status / active prompt        |
| logs remain visible while typing                     |
|------------------------------------------------------|
| [Prefix][Esc][Tab][Ctrl][Alt][Shift][←][↓][↑][→]     |
| [  q  ][  w  ][  e  ][  r  ][  t  ] ...              |
| [  a  ][  s  ][  d  ][  f  ][  g  ] ... [Pane][Win]  |
| [  z  ][  x  ][  c  ][  v  ][  b  ] ... [Copy][↵]    |
| [123][Space.................................][Dismiss]|
+------------------------------------------------------+
```

## Acceptance Criteria
- The PRD defines the proposed feature as a mobile-only, in-page custom keyboard experience rather than an extension of the current textarea-plus-toolbar compromise.
- The PRD explicitly states that the portrait default is a hidden keyboard behind a floating trigger.
- The PRD explicitly states that landscape uses a split full-screen typing workspace with the console panel visible on top and the opaque keyboard deck on the bottom.
- The PRD requires the user to be able to review console output and type at the same time in the custom keyboard states.
- The PRD defines keyboard layers, modifier behavior, repeat behavior, tmux-first controls, and an explicit system-keyboard fallback.
- The PRD grounds the proposal in the existing implementation by referencing `src/assets/index.html`, `src/assets/app.ts`, `src/assets/app.css`, `test/app.test.ts`, and `test/server.test.ts`.
- The PRD includes goals, non-goals, constraints, representative user flows, risks, open questions, and wireframes.
- The PRD is self-contained and does not depend on surrounding repository documentation to explain the proposed experience.

## Risks
- A custom keyboard that tries to expose too many controls at once may become visually dense and harder to trust than the current toolbar.
- If tmux prefix behavior is not configurable enough, the feature could feel opinionated in the wrong places for advanced users.
- A fully custom text-entry surface may lag behind native IME capabilities for international input or accessibility features, which is why fallback must remain available.
- Orientation changes and viewport resizing can easily create focus bugs or accidental key dispatch if the product does not define state transitions carefully.

## Open Questions
- Should the product allow users to configure the tmux Prefix key directly in Ghostty Web, or only inherit a future detected/default prefix?
- Which tmux shortcuts deserve permanent dedicated buttons in portrait, and which should remain landscape-first?
- Should portrait-open use a full compact QWERTY layout, or should it bias more aggressively toward a terminal command pad with layered text entry?
- Should landscape remember a user-dismissed keyboard across reloads, or only within the current session?
- What accessibility accommodations beyond large tap targets are required for the first release of the custom deck?
