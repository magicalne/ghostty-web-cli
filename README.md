# wraith

A web terminal built on [ghostty-web](https://www.npmjs.com/package/ghostty-web). It spawns a PTY per session, streams it to the browser over WebSockets, and is designed for driving long-running / tmux sessions from a phone — custom key bar, touch gestures, and multi-tab sessions that survive reconnects. Runtime: **Bun**, language: **TypeScript**.

## Prerequisites

- [Bun](https://bun.sh) — runtime and package manager.

## Build & Run

There is **no published package** — build the standalone binary from source:

```bash
git clone <this-repo> && cd wraith
bun install
bun run build          # → dist/wraith (single compiled executable)
```

Put it on your `PATH` if you want the bare `wraith` command, then run it the way you normally do:

```bash
wraith --host 0.0.0.0 --port 8080 --cwd ~/
```

Open the printed URL in a browser. Flags: `--host`, `--port`, `--cwd`; a custom shell command follows `--` (defaults to `$SHELL`).

> `--host 0.0.0.0` listens on all interfaces (LAN-reachable). Use the default `127.0.0.1` to stay local — **there is no auth**.

## Develop & Test

```bash
bun run start          # dev server; client is served/transpiled on the fly → http://127.0.0.1:8080
bun test               # run the test suite (bun:test)
bun run typecheck      # tsc --noEmit
```

No dev build step — `src/assets/app.ts` is transpiled by the server at request time. See `scripts/build.ts` only for producing the distributable binary.

**Working with an AI agent?** Start at [`AGENTS.md`](AGENTS.md) for architecture, conventions, and the command reference. Verify mobile-UI changes in a headless browser using the playbook in [`.omp/skills/wraith-automation/SKILL.md`](.omp/skills/wraith-automation/SKILL.md).

## Distribution

**No npm package. No Homebrew formula. No prebuilt binaries.** wraith is source-only — you `git clone`, `bun install`, and `bun run build` yourself.
