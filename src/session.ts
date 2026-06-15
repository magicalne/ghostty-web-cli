import { closeSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';

import { resolveNativePtyBindingPath, resolveSpawnHelperPath } from './runtime.ts';

const require = createRequire(import.meta.url);

interface NativePtyProcess {
  fd: number;
  pid: number;
  pty: string;
}

interface NativePtyBinding {
  fork(
    file: string,
    args: string[],
    env: string[],
    cwd: string,
    cols: number,
    rows: number,
    uid: number,
    gid: number,
    utf8: boolean,
    helperPath: string,
    onExit: (exitCode: number, signal?: number) => void,
  ): NativePtyProcess;
  resize(fd: number, cols: number, rows: number): void;
}

const nativePty = loadNativePty();
const helperPath = resolveSpawnHelperPath();

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;
const MIN_COLUMNS = 2;
const MIN_ROWS = 2;
const MAX_COLUMNS = 1000;
const MAX_ROWS = 1000;
const DEFAULT_SHELL = 'sh';

export interface SessionCommand {
  file: string;
  args: string[];
  display: string;
}

export interface SessionExit {
  exitCode: number;
  signal?: number;
}

export interface Disposable {
  dispose(): void;
}

export interface TerminalSessionMetadata {
  readonly pid: number;
  readonly fd: number;
  readonly pty: string;
}

export interface TerminalSession {
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (event: SessionExit) => void): Disposable;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  dispose(): void;
  readonly metadata: TerminalSessionMetadata;
}

export interface CreateSessionOptions {
  command: SessionCommand;
  cwd: string;
  env: NodeJS.ProcessEnv;
  cols: number;
  rows: number;
}

interface TerminalSize {
  cols: number;
  rows: number;
}

class PtyTerminalSession implements TerminalSession {
  private readonly dataListeners = new Set<(data: string) => void>();
  private readonly exitListeners = new Set<(event: SessionExit) => void>();
  private readonly handle: NativePtyProcess;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array<ArrayBufferLike>>;
  private readonly decoder = new TextDecoder();
  private closed = false;
  private exited = false;

  constructor(options: CreateSessionOptions) {
    const size = normalizeTerminalSize(options.cols, options.rows);
    const file = options.command.file || DEFAULT_SHELL;
    const env = buildSessionEnvironment(options.env, options.cwd);

    this.handle = nativePty.fork(
      file,
      options.command.args,
      encodeEnvironment(env),
      options.cwd,
      size.cols,
      size.rows,
      -1,
      -1,
      true,
      helperPath,
      (exitCode, signal) => {
        this.handleExit({ exitCode, signal });
      },
    );

    this.reader = Bun.file(this.handle.fd).stream().getReader();
    void this.pumpOutput();
  }

  get metadata(): TerminalSessionMetadata {
    return this.handle;
  }

  onData(listener: (data: string) => void): Disposable {
    this.dataListeners.add(listener);

    return {
      dispose: () => {
        this.dataListeners.delete(listener);
      },
    };
  }

  onExit(listener: (event: SessionExit) => void): Disposable {
    this.exitListeners.add(listener);

    return {
      dispose: () => {
        this.exitListeners.delete(listener);
      },
    };
  }

  write(data: string): void {
    if (this.closed) {
      return;
    }

    const payload = Buffer.from(data, 'utf8');
    let offset = 0;

    while (offset < payload.length) {
      offset += writeSync(this.handle.fd, payload, offset, payload.length - offset);
    }
  }

  resize(cols: number, rows: number): void {
    if (this.closed) {
      return;
    }

    const size = normalizeTerminalSize(cols, rows);
    nativePty.resize(this.handle.fd, size.cols, size.rows);
  }

  dispose(): void {
    if (this.closed) {
      return;
    }

    this.closed = true;

    if (!this.exited) {
      try {
        process.kill(this.handle.pid, 'SIGHUP');
      } catch {
        // Ignore ESRCH and other shutdown races.
      }
    }

    void this.reader.cancel().catch(() => undefined);
    closeFileDescriptor(this.handle.fd);
    this.dataListeners.clear();
    this.exitListeners.clear();
  }

  private async pumpOutput(): Promise<void> {
    try {
      while (!this.closed) {
        const chunk = await this.reader.read();
        if (chunk.done) {
          break;
        }

        const text = this.decoder.decode(chunk.value, { stream: true });
        if (text.length === 0) {
          continue;
        }

        for (const listener of this.dataListeners) {
          listener(text);
        }
      }
    } catch {
      // PTY reads can race shutdown and exit. The onExit callback is the source of truth.
    } finally {
      const trailingText = this.decoder.decode();
      if (trailingText.length > 0) {
        for (const listener of this.dataListeners) {
          listener(trailingText);
        }
      }
    }
  }

  private handleExit(event: SessionExit): void {
    if (this.exited) {
      return;
    }

    this.exited = true;
    closeFileDescriptor(this.handle.fd);
    void this.reader.cancel().catch(() => undefined);

    if (this.closed) {
      return;
    }

    this.closed = true;

    for (const listener of this.exitListeners) {
      listener(event);
    }

    this.dataListeners.clear();
    this.exitListeners.clear();
  }
}

export function createSession(options: CreateSessionOptions): TerminalSession {
  return new PtyTerminalSession(options);
}

export function normalizeTerminalSize(cols: number, rows: number): TerminalSize {
  return {
    cols: normalizeDimension(cols, DEFAULT_COLUMNS, MIN_COLUMNS, MAX_COLUMNS),
    rows: normalizeDimension(rows, DEFAULT_ROWS, MIN_ROWS, MAX_ROWS),
  };
}

function normalizeDimension(value: number, fallback: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  const nextValue = Math.trunc(value);
  if (nextValue < minimum) {
    return minimum;
  }

  if (nextValue > maximum) {
    return maximum;
  }

  return nextValue;
}

function buildSessionEnvironment(env: NodeJS.ProcessEnv, cwd: string): NodeJS.ProcessEnv {
  const sessionEnv: NodeJS.ProcessEnv = {
    ...env,
    PWD: cwd,
    TERM: 'xterm-256color',
    COLORTERM: env.COLORTERM || 'truecolor',
  };

  delete sessionEnv.TMUX;
  delete sessionEnv.TMUX_PANE;
  delete sessionEnv.STY;
  delete sessionEnv.WINDOW;
  delete sessionEnv.WINDOWID;
  delete sessionEnv.TERMCAP;
  delete sessionEnv.COLUMNS;
  delete sessionEnv.LINES;

  return sessionEnv;
}

function encodeEnvironment(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).map(([key, value]) => `${key}=${value ?? ''}`);
}

function closeFileDescriptor(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    // Ignore double-close and shutdown races.
  }
}

function loadNativePty(): NativePtyBinding {
  const bindingPath = resolveNativePtyBindingPath();

  try {
    return require(bindingPath) as NativePtyBinding;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load native PTY support from ${bindingPath}: ${message}`);
  }
}
