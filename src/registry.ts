import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  createSession,
  type CreateSessionOptions,
  type TerminalSession,
} from './session.ts';

const DEFAULT_SESSION_DIR = '/tmp/ghostty-web-cli/sessions';
const DEFAULT_GC_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_GC_INTERVAL_MS = 60 * 1000;
const DEFAULT_PERSIST_INTERVAL_MS = 30 * 1000;
const OUTPUT_BUFFER_MAX_BYTES = 64 * 1024;

export interface StoredSessionMetadata {
  id: string;
  pid: number;
  fd: number;
  pty: string;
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
  attachedSockets: Set<Bun.ServerWebSocket<TSocketData>>;
  lastAttachedAt: number;
  disposed: boolean;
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
    await this.restoreFromDisk();
    this.gcInterval = setInterval(() => this.gc(), this.gcIntervalMs);
    this.persistInterval = setInterval(() => this.persistAll(), DEFAULT_PERSIST_INTERVAL_MS);
  }

  has(id: string): boolean {
    const record = this.sessions.get(id);
    return record != null && !record.disposed;
  }

  register(cols: number, rows: number): SessionRecord<TSocketData> {
    const session = createSession({
      command: this.command,
      cwd: this.cwd,
      env: this.env,
      cols,
      rows,
    });

    const id = randomUUID();
    const meta = session.metadata;
    const now = new Date().toISOString();
    const ringBuffer = new RingBuffer(OUTPUT_BUFFER_MAX_BYTES);

    const record: SessionRecord<TSocketData> = {
      id,
      session,
      metadata: {
        id,
        pid: meta.pid,
        fd: meta.fd,
        pty: meta.pty,
        command: this.command,
        cwd: this.cwd,
        cols,
        rows,
        createdAt: now,
        lastAttachedAt: now,
      },
      outputBuffer: ringBuffer,
      attachedSockets: new Set(),
      lastAttachedAt: Date.now(),
      disposed: false,
    };
    session.onData((data) => {
      ringBuffer.write(data);
    });


    session.onExit(() => {
      record.disposed = true;
      void this.removePersistedMetadata(id);
    });

    this.sessions.set(id, record);
    void this.persistMetadata(id);
    return record;
  }

  attach(
    id: string,
    ws: Bun.ServerWebSocket<TSocketData>,
  ): { record: SessionRecord<TSocketData>; replay: string } | null {
    const record = this.sessions.get(id);
    if (record == null || record.disposed) {
      return null;
    }

    record.attachedSockets.add(ws);
    record.lastAttachedAt = Date.now();
    record.metadata.lastAttachedAt = new Date().toISOString();

    const replay = record.outputBuffer.read();
    record.outputBuffer.clear();

    return { record, replay };
  }

  detach(ws: Bun.ServerWebSocket<TSocketData>): void {
    for (const record of this.sessions.values()) {
      record.attachedSockets.delete(ws);
    }
  }

  getSessionSocketCount(id: string): number {
    return this.sessions.get(id)?.attachedSockets.size ?? 0;
  }

  shutdown(): void {
    if (this.gcInterval != null) {
      clearInterval(this.gcInterval);
      this.gcInterval = null;
    }
    if (this.persistInterval != null) {
      clearInterval(this.persistInterval);
      this.persistInterval = null;
    }

    for (const record of this.sessions.values()) {
      record.attachedSockets.clear();
      if (!record.disposed) {
        record.session.dispose();
        record.disposed = true;
      }
    }
    this.sessions.clear();
  }

  private gc(): void {
    const now = Date.now();
    for (const [id, record] of this.sessions) {
      if (record.disposed) {
        this.sessions.delete(id);
        void this.removePersistedMetadata(id);
        continue;
      }
      if (record.attachedSockets.size === 0 && now - record.lastAttachedAt > this.gcTimeoutMs) {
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

  private async restoreFromDisk(): Promise<void> {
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

        // Check if the process is still alive.
        try {
          process.kill(stored.pid, 0);
        } catch {
          // Process is dead — clean up the stale metadata file.
          await rm(filePath, { force: true });
          continue;
        }

        // Process is alive but we cannot reopen the PTY master fd after
        // restart.  Recreate the session with the same command and cwd so
        // the user gets a fresh shell in the same working directory.
        const record = this.register(stored.cols, stored.rows);
        void this.removePersistedMetadata(stored.id);
        void this.persistMetadata(record.id);
      } catch {
        // Corrupt or unreadable file — skip.
      }
    }
  }
}
