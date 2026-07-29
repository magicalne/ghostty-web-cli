# Repository Guidelines

Practical guide for AI assistants working in the **wraith** codebase. Grounded in the actual source; paths are relative to repo root.

## Project Overview

wraith is a web terminal built on [ghostty-web](https://www.npmjs.com/package/ghostty-web). It spawns a PTY per session and streams it to the browser over WebSockets, with a mobile-first custom key bar and touch gestures designed for driving long-running/tmux sessions from a phone. Runtime is **Bun**; language is **TypeScript** (browser-targeted client + Bun/Node server in one repo).

## Architecture & Data Flow

Two halves share one `tsconfig.json`:

- **Server** (`src/`, Bun/Node) — `Bun.serve` exposes static assets + two WebSockets per session.
- **Browser client** (`src/assets/`, browser) — a single ES module transpiled **at serve time** by `Bun.Transpiler` and served as `/app.js` (no on-disk JS build needed for dev).

**Per-session data flow:**

```
browser ──/data WS (raw keystrokes)──▶ server ──session.write──▶ PTY fd
browser ◀──/data WS (PTY output)────── server ◀──pumpOutput───── PTY fd
browser ──/control WS (JSON: resize)─▶ server ──session.resize──▶ PTY
browser ◀──/control WS (JSON: session|exit|error)── server
```

- `/data` carries the raw terminal stream both ways. `/control` carries JSON control messages. The `/data` socket opens only **after** the server confirms a session id on `/control`.
- PTY output is also fed into a `TerminalProbeResponder` (`server.ts`) that synthesizes responses to DA1 / XTVERSION / background / XTGETTCAP queries (identifies as `wraith`, reports opaque-black bg).
- `SessionRegistry` (`registry.ts`) keeps a 64 KB `RingBuffer` per session for reconnect replay, idle-GCs sessions with zero sockets after 30 min, and persists `{cwd, command}` JSON to `/tmp/wraith/sessions`. **A PTY cannot survive a server restart** — reconnect spawns a fresh shell at the saved `cwd`.

**Client (`src/assets/app.ts`):** `bootstrap()` loads `ghostty-vt.wasm`, then `TabManager` restores the persisted `TabsDocument` from `localStorage` and creates one `BrowserTabSession` per tab. Each session owns a `Terminal` + `FitAddon` + the two WebSockets + a `TouchGestureHandler`. `MobileInputController` drives the phone-class key bar.

**Touch routing** (`TouchGestureHandler`): at `touchstart` it caches `terminal.hasMouseTracking()` for the whole gesture. If **on** (e.g. tmux mouse mode), gestures emit SGR mouse sequences (`\x1b[<Cb;Col;Row M/m`) via `terminal.input()`. If **off**, drags scroll the buffer, taps synthesize DOM clicks (links), and long-press starts a selection.

## Key Directories

| Path | Purpose |
|---|---|
| `src/server.ts` | HTTP + WebSocket server (`Bun.serve`), asset cache, terminal probe responder |
| `src/cli.ts` | CLI entry: arg parsing, `main()`, shutdown handlers |
| `src/registry.ts` | `SessionRegistry`: replay buffer, idle GC, persistence/restore |
| `src/session.ts` | `PtyTerminalSession`: native `node-pty` fork, async output pump |
| `src/runtime.ts` | Asset resolution: compiled-binary → embedded → source → `node_modules` |
| `src/assets/app.ts` | Entire browser client (~2200 lines) |
| `src/assets/index.html` | Static DOM shell the client binds to |
| `src/assets/app.css` | Layout + theme (CSS vars drive modifier/key-bar states) |
| `bin/wraith.ts` | Executable entrypoint (`#!/usr/bin/env bun`) |
| `scripts/build.ts` | Standalone-binary build (embeds assets, `bun build --compile`) |
| `test/` | `bun:test` suite |
| `docs/prds/` | Product PRDs (mobile keyboard, touch interaction) |
| `.omp/skills/` | omp project-level skills (e.g. `wraith-automation`) |

## Development Commands

```bash
bun run start                       # dev server → http://127.0.0.1:8080
bun ./bin/wraith.ts --port 8099 -- /bin/sh   # custom port + shell command
bun test                            # run the full test suite
bun run typecheck                   # bunx tsc --noEmit
bun run build                       # produce dist/wraith standalone binary
```

- **No lint/format script** is configured (no eslint/prettier/biome). Keep formatting consistent with surrounding code.
- Default bind is `127.0.0.1:8080`; flags: `--host`, `--port`, `--cwd`; the shell command follows a `--` separator (defaults to `$SHELL` or `/bin/sh`).

## Code Conventions & Common Patterns

- **TypeScript:** `strict` + `noUncheckedIndexedAccess` + `verbatimModuleSyntax` + `noImplicitOverride`. `module: Preserve`, `moduleResolution: bundler`, `lib: ESNext + DOM`. One shared config covers both the browser client and the Bun/Node server.
- **Naming:** `camelCase` identifiers, `PascalCase` types/interfaces. `readonly` private fields; arrow-function handlers bound as class properties. Leading underscore only for intentionally-unused params (`_e`).
- **Pure, exported, unit-tested helpers:** logic that can be pure is extracted and exported (e.g. `isPhoneSizedTouchDevice`, `encodeSgrMouse`, `deriveViewportState`, the tabs-document mutators in `app.ts`) — these are the unit-test surface. Prefer adding new logic here over embedding it in DOM-bound classes.
- **DOM-driven UI (no templating lib):** `requireElement`/`requireButtonElement`/`requireTextAreaElement` throw if a selector is missing. `render()` pushes state into `#app` `data-*` attributes and toggles `[hidden]`; CSS keys off those attrs. Buttons carry `data-modifier`/`data-action`/`data-mode`/`data-pressed`. Event delegation is wired with a shared `AbortController.signal`.
- **Dependency injection:** components take options objects (`StartServerOptions`, `MobileControllerOptions`) and closures (`setActiveTabSession` hands the live `terminal`/`sendData` to the mobile controller when tabs switch).
- **Error handling:** server I/O (registry persistence, restore index) is best-effort — failures are swallowed and operation continues. `session.dispose()`/`handleExit` are idempotent and tolerate double-close/`ESRV`. `main()` catches everything → `stderr` + exit code 1. There is **no auth, no retry, no metrics** (localhost by default).
- **Async:** PTY output is an async reader pump on the fd; `setInterval` drives GC/persist (cleared in `shutdown()`); terminal refit is rAF-batched (`scheduleFit`).
- **State machines:** modifier keys cycle `off → armed → locked → off` (`armed` applies to the next key then auto-clears; `locked` persists); the mobile key bar is a single persistent strip with a collapsible second row (no mode system).

## Important Files

- `bin/wraith.ts` — entrypoint; calls `main({ argv, stdout, stderr, env })`.
- `src/cli.ts` — `parseCliArgs`, `resolveCommand`, `main`, `formatHelp`.
- `src/server.ts` — `startServer`, `serveAsset`, `loadAssetCache` (transpiles `app.ts`), WS handlers, `TerminalProbeResponder`.
- `src/registry.ts` — `SessionRegistry`, `RingBuffer`, `resolveSessionId`.
- `src/session.ts` — `createSession`, `PtyTerminalSession`, `normalizeTerminalSize` (clamps cols/rows to 2–1000).
- `src/runtime.ts` — resolvers: `resolveAssetPath`, `resolveGhosttyWasmPath`, `resolveNativePtyBindingPath`, `resolveSpawnHelperPath` (macOS-only).
- `src/assets/app.ts` — `bootstrap`, `TabManager`, `BrowserTabSession`, `TouchGestureHandler`, `MobileInputController`.
- `package.json`, `tsconfig.json`, `scripts/build.ts`.

## Runtime / Tooling Preferences

- **Bun is required** (not Node). Package manager is **bun** (lockfile `bun.lock`); `"type": "module"`.
- The browser client (`src/assets/app.ts`) is **never hand-built for dev** — `server.ts` transpiles it on startup. `scripts/build.ts` is only for producing the standalone `dist/wraith` binary (it embeds `index.html`, `app.css`, `app.ts`, the Nerd Font, `ghostty-web.js`, `ghostty-vt.wasm`, and the native `pty.node` into a `bun build --compile` executable).
- Native deps are platform-specific: `@lydell/node-pty-<platform>-<arch>` (selected via optional deps) and a macOS-only `spawn-helper`.

## Testing & QA

- Framework: **`bun:test`** (`describe`/`test`/`expect`). ~48 tests across 4 files:
  - `test/app.test.ts` — pure-helper unit tests for exported functions in `app.ts` (no DOM).
  - `test/server.test.ts` — integration: real PTY + WebSocket round-trips, reconnect/replay, idle GC, and served-markup assertions for `/`, `/app.css`, `/app.js`, etc.
  - `test/cli.test.ts` — `parseCliArgs` / `formatHelp` (flags, `--` command, error paths).
  - `test/runtime.test.ts` — embedded-asset materialization.
- Fixtures/helpers live at the bottom of `test/server.test.ts`: `startFixtureServer`, `SessionClient` (WS handshake + send/resize/waitFor), `waitForFile`, `decodeWebSocketData`.
- **Known pre-existing `tsc` errors:** `bun run typecheck` reports `TS2532` (object possibly undefined) — ~10 in `test/app.test.ts` and 2 at `src/assets/app.ts:320` — these exist on `main` and are **not** caused by your change; don't "fix" them unless tasked.
- **Coverage gaps:** `MobileInputController` DOM behavior and end-to-end UI flows are **not** unit-tested. Verify mobile-UI changes with the headless-browser harness documented in `.omp/skills/wraith-automation/SKILL.md` (start the server, emulate a phone via CDP device-metrics, drive real buttons, assert `data-*`/computed styles/geometry).
- Run only tests you added or modified unless asked otherwise.
