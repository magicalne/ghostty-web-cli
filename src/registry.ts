import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  createSession,
  type CreateSessionOptions,
  type TerminalSession,
} from './session.ts';

const DEFAULT_SESSION_DIR = '/tmp/wraith/sessions';
const DEFAULT_GC_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_GC_INTERVAL_MS = 60 * 1000;
const DEFAULT_PERSIST_INTERVAL_MS = 30 * 1000;
const OUTPUT_BUFFER_MAX_BYTES = 64 * 1024;
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export type SessionSocketRole = 'data' | 'control';

export interface RestoreEntry {
  cwd: string;
  command: CreateSessionOptions['command'];
}

export interface StoredSessionMetadata {
  id: string;
  pid: number;
  command: CreateSessionOptions['command'];
  cwd: string;
  cols: number;
  rows: number;
  createdAt: string;
  lastAttachedAt: string;
}

export interface SessionRecord<TSocketData = unknown> {
  id: string;
  session: TerminalSession;
  metadata: StoredSessionMetadata;
  outputBuffer: RingBuffer;
  dataSockets: Set<Bun.ServerWebSocket<TSocketData>>;
  controlSockets: Set<Bun.ServerWebSocket<TSocketData>>;
  lastAttachedAt: number;
  disposed: boolean;
  /** True once a data socket has attached; a later attach is a reconnect. */
  hadDataSocket: boolean;
}

export interface SessionAttachResult<TSocketData = unknown> {
  record: SessionRecord<TSocketData>;
  replay: string;
  /** True when this data attach follows an earlier one (replay alone cannot
      reconstruct full-screen app state — callers should force a redraw). */
  reattach: boolean;
}

export function isValidSessionId(id: string): boolean {
  return SESSION_ID_PATTERN.test(id);
}

export function resolveSessionId(proposed: string | undefined): string {
  if (proposed != null && isValidSessionId(proposed)) {
    return proposed;
  }
  return randomUUID();
}

class RingBuffer {
  private chunks: string[] = [];
  private size = 0;

  constructor(private maxBytes: number) {}

  write(data: string): void {
    this.chunks.push(data);
    this.size += data.length;
    while (this.size > this.maxBytes && this.chunks.length > 1) {
      const removed = this.chunks.shift()!;
      this.size -= removed.length;
    }
  }

  read(): string {
    return this.chunks.join('');
  }

  clear(): void {
    this.chunks.length = 0;
    this.size = 0;
  }
}

export interface SessionRegistryOptions {
  gcTimeoutMs?: number;
  gcIntervalMs?: number;
  persistDir?: string;
  command: CreateSessionOptions['command'];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export class SessionRegistry<TSocketData = unknown> {
  private sessions = new Map<string, SessionRecord<TSocketData>>();
  // cwd/command recovered from disk, replayed lazily when a client reconnects
  // with the matching id. The old PTY is dead after a restart and cannot be
  // reopened, so we only restore continuity (id + working directory).
  private restoreIndex = new Map<string, RestoreEntry>();
  private stopped = false;
  private gcInterval: ReturnType<typeof setInterval> | null = null;
  private persistInterval: ReturnType<typeof setInterval> | null = null;
  private readonly gcTimeoutMs: number;
  private readonly gcIntervalMs: number;
  private readonly persistDir: string;
  private readonly command: CreateSessionOptions['command'];
  private readonly cwd: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: SessionRegistryOptions) {
    this.gcTimeoutMs = options.gcTimeoutMs ?? DEFAULT_GC_TIMEOUT_MS;
    this.gcIntervalMs = options.gcIntervalMs ?? DEFAULT_GC_INTERVAL_MS;
    this.persistDir = options.persistDir ?? DEFAULT_SESSION_DIR;
    this.command = options.command;
    this.cwd = options.cwd;
    this.env = options.env;
  }

  async initialize(): Promise<void> {
    await mkdir(this.persistDir, { recursive: true });
    await this.loadRestoreIndex();
    this.gcInterval = setInterval(() => this.gc(), this.gcIntervalMs);
    this.persistInterval = setInterval(() => this.persistAll(), DEFAULT_PERSIST_INTERVAL_MS);
  }

  register(id: string, cols: number, rows: number): SessionRecord<TSocketData> {
    const restore = this.restoreIndex.get(id);
    this.restoreIndex.delete(id);

    const cwd = restore?.cwd ?? this.cwd;
    const command = restore?.command ?? this.command;

    const session = createSession({
      command,
      cwd,
      env: this.env,
      cols,
      rows,
    });

    const meta = session.metadata;
    const now = new Date().toISOString();
    const ringBuffer = new RingBuffer(OUTPUT_BUFFER_MAX_BYTES);

    const record: SessionRecord<TSocketData> = {
      id,
      session,
      metadata: {
        id,
        pid: meta.pid,
        command,
        cwd,
        cols,
        rows,
        createdAt: now,
        lastAttachedAt: now,
      },
      outputBuffer: ringBuffer,
      dataSockets: new Set(),
      controlSockets: new Set(),
      lastAttachedAt: Date.now(),
      disposed: false,
      hadDataSocket: false,
    };
    session.onData((data) => {
      ringBuffer.write(data);
    });

    session.onExit(() => {
      record.disposed = true;
      if (!this.stopped) {
        void this.removePersistedMetadata(id);
      }
    });

    this.sessions.set(id, record);
    void this.persistMetadata(id);
    return record;
  }

  attach(
    id: string,
    ws: Bun.ServerWebSocket<TSocketData>,
    role: SessionSocketRole,
  ): SessionAttachResult<TSocketData> | null {
    const record = this.sessions.get(id);
    if (record == null || record.disposed) {
      return null;
    }

    if (role === 'data') {
      record.dataSockets.add(ws);
    } else {
      record.controlSockets.add(ws);
    }
    record.lastAttachedAt = Date.now();
    record.metadata.lastAttachedAt = new Date().toISOString();

    let replay = '';
    let reattach = false;
    if (role === 'data') {
      reattach = record.hadDataSocket;
      record.hadDataSocket = true;
      replay = record.outputBuffer.read();
      record.outputBuffer.clear();
    }

    return { record, replay, reattach };
  }

  detach(ws: Bun.ServerWebSocket<TSocketData>): void {
    for (const record of this.sessions.values()) {
      record.dataSockets.delete(ws);
      record.controlSockets.delete(ws);
    }
  }

  shutdown(): void {
    this.stopped = true;
    if (this.gcInterval != null) {
      clearInterval(this.gcInterval);
      this.gcInterval = null;
    }
    if (this.persistInterval != null) {
      clearInterval(this.persistInterval);
      this.persistInterval = null;
    }

    for (const record of this.sessions.values()) {
      record.dataSockets.clear();
      record.controlSockets.clear();
      if (!record.disposed) {
        record.session.dispose();
        record.disposed = true;
      }
    }
    this.sessions.clear();
    this.restoreIndex.clear();
  }

  private gc(): void {
    const now = Date.now();
    for (const [id, record] of this.sessions) {
      if (record.disposed) {
        this.sessions.delete(id);
        void this.removePersistedMetadata(id);
        continue;
      }
      const idle = record.dataSockets.size === 0 && record.controlSockets.size === 0;
      if (idle && now - record.lastAttachedAt > this.gcTimeoutMs) {
        record.session.dispose();
        record.disposed = true;
        this.sessions.delete(id);
        void this.removePersistedMetadata(id);
      }
    }
  }

  private persistAll(): void {
    for (const [id, record] of this.sessions) {
      if (!record.disposed) {
        void this.persistMetadata(id);
      }
    }
  }

  private async persistMetadata(id: string): Promise<void> {
    const record = this.sessions.get(id);
    if (record == null) return;

    const filePath = join(this.persistDir, `${id}.json`);
    try {
      await writeFile(filePath, JSON.stringify(record.metadata, null, 2), 'utf8');
    } catch {
      // Best-effort; disk errors should not crash the server.
    }
  }

  private async removePersistedMetadata(id: string): Promise<void> {
    const filePath = join(this.persistDir, `${id}.json`);
    try {
      await rm(filePath, { force: true });
    } catch {
      // Best-effort.
    }
  }

  private async loadRestoreIndex(): Promise<void> {
    let entries: string[];
    try {
      entries = await readdir(this.persistDir);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.endsWith('.json')) continue;
      const filePath = join(this.persistDir, entry);

      try {
        const raw = await readFile(filePath, 'utf8');
        const stored: StoredSessionMetadata = JSON.parse(raw);
        if (!isValidSessionId(stored.id)) {
          await rm(filePath, { force: true });
          continue;
        }
        // The previous PTY died with the old server process and cannot be
        // reopened. Keep only the working directory + command so a reconnect
        // under the same id spawns a fresh shell where the user left off.
        this.restoreIndex.set(stored.id, { cwd: stored.cwd, command: stored.command });
      } catch {
        // Corrupt or unreadable file — clean up.
        await rm(filePath, { force: true });
      }
    }
  }
}
