import { readFile } from 'node:fs/promises';

import {
  resolveAssetPath,
  resolveGhosttyBundlePath,
  resolveGhosttyWasmPath,
} from './runtime.ts';
import { normalizeTerminalSize, type SessionCommand } from './session.ts';
import {
  SessionRegistry,
  resolveSessionId,
  type SessionRecord,
  type SessionSocketRole,
} from './registry.ts';

interface SocketData {
  role: SessionSocketRole;
  requestedId?: string;
  cols: number;
  rows: number;
  record?: SessionRecord<SocketData>;
}

interface AssetCache {
  indexHtml: string;
  appCss: string;
  appJs: string;
  ghosttyBundlePath: string;
  ghosttyWasmPath: string;
  symbolsNerdFontPath: string;
}

interface ProbeResponseMatch {
  index: number;
  response: string;
}

export interface StartServerOptions {
  host: string;
  port: number;
  cwd: string;
  env: NodeJS.ProcessEnv;
  command: SessionCommand;
  sessionPersistDir?: string;
  sessionGcTimeoutMs?: number;
  sessionGcIntervalMs?: number;
}

export interface RunningServer {
  readonly boundHost: string;
  readonly port: number;
  readonly url: string;
  stop(): Promise<void>;
}

const HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8' };
const CSS_HEADERS = { 'Content-Type': 'text/css; charset=utf-8' };
const JAVASCRIPT_HEADERS = { 'Content-Type': 'application/javascript; charset=utf-8' };
const WASM_HEADERS = { 'Content-Type': 'application/wasm' };
const FONT_TTF_HEADERS = { 'Content-Type': 'font/ttf' };
const TEXT_HEADERS = { 'Content-Type': 'text/plain; charset=utf-8' };
const PRIMARY_DEVICE_ATTRIBUTES_RESPONSE = '\u001b[?1;2c';
const XTVERSION_RESPONSE = '\u001bP>|wraith\u001b\\';
const TERMINAL_BACKGROUND_RESPONSE = '\u001b]11;rgb:0000/0000/0000\u001b\\';
const MAX_PROBE_BUFFER = 512;
const BACKGROUND_QUERY_PATTERN = /\u001b\]11;\?(?:\u001b\\|\u0007)/g;
const XTGETTCAP_PATTERN = /\u001bP\+q([0-9a-fA-F]+)(?:\u001b\\|\u0007)/g;
const PRIMARY_DEVICE_ATTRIBUTES_PATTERN = /\u001b\[(?:0)?c/g;
const XTVERSION_PATTERN = /\u001b\[>[0-9;]*q/g;

export async function startServer(options: StartServerOptions): Promise<RunningServer> {
  const assets = await loadAssetCache();

  const registry = new SessionRegistry<SocketData>({
    command: options.command,
    cwd: options.cwd,
    env: options.env,
    persistDir: options.sessionPersistDir,
    gcTimeoutMs: options.sessionGcTimeoutMs,
    gcIntervalMs: options.sessionGcIntervalMs,
  });
  await registry.initialize();

  const server = Bun.serve<SocketData>({
    hostname: options.host,
    port: options.port,
    fetch(request, bunServer) {
      const url = new URL(request.url);

      if (url.pathname === '/control' || url.pathname === '/data') {
        const role: SessionSocketRole = url.pathname === '/control' ? 'control' : 'data';
        const size = normalizeTerminalSize(
          Number.parseInt(url.searchParams.get('cols') || '', 10),
          Number.parseInt(url.searchParams.get('rows') || '', 10),
        );

        const upgraded = bunServer.upgrade(request, {
          data: {
            role,
            requestedId: url.searchParams.get('id') ?? undefined,
            cols: size.cols,
            rows: size.rows,
          },
        });

        return upgraded
          ? undefined
          : new Response('WebSocket upgrade failed.', {
              status: 400,
              headers: TEXT_HEADERS,
            });
      }

      return serveAsset(url.pathname, assets);
    },
    websocket: {
      data: {} as SocketData,
      open(ws) {
        if (ws.data.role === 'control') {
          const requestedId = ws.data.requestedId;
          const existing =
            requestedId != null ? registry.attach(requestedId, ws, 'control') : null;

          let record: SessionRecord<SocketData>;
          if (existing != null) {
            record = existing.record;
          } else {
            const id = resolveSessionId(requestedId);
            try {
              record = registry.register(id, ws.data.cols, ws.data.rows);
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              ws.sendText(JSON.stringify({ type: 'error', message }));
              ws.close(1011, 'Failed to start session');
              return;
            }
            registry.attach(record.id, ws, 'control');
            wireSessionForwarding(record);
          }

          ws.data.record = record;
          ws.sendText(JSON.stringify({ type: 'session', id: record.id }));
          return;
        }

        // data channel: a pure PTY byte pipe keyed by an existing session id.
        const requestedId = ws.data.requestedId;
        const attached =
          requestedId != null ? registry.attach(requestedId, ws, 'data') : null;
        if (attached == null) {
          ws.close(1008, 'Unknown session');
          return;
        }
        ws.data.record = attached.record;
        if (attached.replay.length > 0) {
          ws.sendText(attached.replay);
        }
        if (attached.reattach) {
          console.error(`[dbg] reattach id=${attached.record.id.slice(0, 8)} meta=${attached.record.metadata.cols}x${attached.record.metadata.rows}`);
          forceFullRedraw(attached.record);
        }
      },
      message(ws, message) {
        if (ws.data.role === 'control') {
          const record = ws.data.record;
          if (record == null || record.disposed) {
            return;
          }
          const resize = parseResizeMessage(decodeMessage(message));
          if (resize) {
            console.error(`[dbg] resize id=${record.id.slice(0, 8)} ${resize.cols}x${resize.rows} (was ${record.metadata.cols}x${record.metadata.rows})`);
            record.session.resize(resize.cols, resize.rows);
            record.metadata.cols = resize.cols;
            record.metadata.rows = resize.rows;
          }
          return;
        }

        const record = ws.data.record;
        if (record == null || record.disposed) {
          return;
        }
        record.session.write(decodeMessage(message));
      },
      close(ws) {
        registry.detach(ws);
      },
    },
  });

  const boundHost = server.hostname || options.host;
  const port = server.port || options.port;

  return {
    boundHost,
    port,
    url: createDisplayUrl(boundHost, port),
    async stop() {
      registry.shutdown();
      await server.stop(true);
    },
  };
}

// A replayed byte-stream tail cannot reconstruct a full-screen app's frame
// (tmux, vim and friends repaint with absolute cursor writes, and the ring
// buffer only holds the most recent 64 KB). Nudge the PTY one row taller and
// back so the foreground app sees a real SIGWINCH and repaints in full. The
// restore is deferred: back-to-back ioctls would coalesce into no net change.
const REDRAW_RESTORE_DELAY_MS = 100;

function forceFullRedraw(record: SessionRecord<SocketData>): void {
  const { cols, rows } = record.metadata;
  record.session.resize(cols, rows + 1);
  setTimeout(() => {
    if (!record.disposed) {
      record.session.resize(record.metadata.cols, record.metadata.rows);
    }
  }, REDRAW_RESTORE_DELAY_MS);
}

function wireSessionForwarding(record: SessionRecord<SocketData>): void {
  const probeResponder = new TerminalProbeResponder();

  record.session.onData((data) => {
    for (const socket of record.dataSockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.sendText(data);
      }
    }

    for (const response of probeResponder.consume(data)) {
      record.session.write(response);
    }
  });

  record.session.onExit((event) => {
    const notice = JSON.stringify({
      type: 'exit',
      exitCode: event.exitCode,
      signal: event.signal,
    });
    for (const socket of record.controlSockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.sendText(notice);
      }
    }
    for (const socket of [...record.dataSockets, ...record.controlSockets]) {
      if (socket.readyState < WebSocket.CLOSING) {
        socket.close(1000, 'Session ended');
      }
    }
  });
}

function serveAsset(pathname: string, assets: AssetCache): Response {
  switch (pathname) {
    case '/':
    case '/index.html':
      return new Response(assets.indexHtml, { headers: HTML_HEADERS });
    case '/app.css':
      return new Response(assets.appCss, { headers: CSS_HEADERS });
    case '/app.js':
      return new Response(assets.appJs, { headers: JAVASCRIPT_HEADERS });
    case '/vendor/ghostty-web.js':
      return new Response(Bun.file(assets.ghosttyBundlePath), { headers: JAVASCRIPT_HEADERS });
    case '/ghostty-vt.wasm':
      return new Response(Bun.file(assets.ghosttyWasmPath), { headers: WASM_HEADERS });
    case '/SymbolsNerdFontMono-Regular.ttf':
      return new Response(Bun.file(assets.symbolsNerdFontPath), { headers: FONT_TTF_HEADERS });
    default:
      return new Response('Not found.', {
        status: 404,
        headers: TEXT_HEADERS,
      });
  }
}

async function loadAssetCache(): Promise<AssetCache> {
  const [indexHtml, appCss, appSource] = await Promise.all([
    readFile(resolveAssetPath('index.html'), 'utf8'),
    readFile(resolveAssetPath('app.css'), 'utf8'),
    readFile(resolveAssetPath('app.ts'), 'utf8'),
  ]);

  const transpiler = new Bun.Transpiler({
    loader: 'ts',
    target: 'browser',
  });

  return {
    indexHtml,
    appCss,
    appJs: transpiler.transformSync(appSource, 'ts'),
    ghosttyBundlePath: resolveGhosttyBundlePath(),
    ghosttyWasmPath: resolveGhosttyWasmPath(),
    symbolsNerdFontPath: resolveAssetPath('SymbolsNerdFontMono-Regular.ttf'),
  };
}

function decodeMessage(message: string | Buffer<ArrayBuffer>): string {
  return typeof message === 'string' ? message : Buffer.from(message).toString('utf8');
}

function parseResizeMessage(text: string): { cols: number; rows: number } | null {
  if (!text.startsWith('{')) {
    return null;
  }

  try {
    const parsed = JSON.parse(text) as {
      type?: unknown;
      cols?: unknown;
      rows?: unknown;
    };

    if (parsed.type !== 'resize') {
      return null;
    }

    return normalizeTerminalSize(Number(parsed.cols), Number(parsed.rows));
  } catch {
    return null;
  }
}

function createDisplayUrl(host: string, port: number): string {
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const formattedHost = displayHost.includes(':') && !displayHost.startsWith('[')
    ? `[${displayHost}]`
    : displayHost;

  return `http://${formattedHost}:${port}`;
}

class TerminalProbeResponder {
  private pending = '';

  consume(text: string): string[] {
    const combined = this.pending + text;
    const oldLength = this.pending.length;
    const responses = [
      ...collectProbeResponses(BACKGROUND_QUERY_PATTERN, combined, oldLength, () => TERMINAL_BACKGROUND_RESPONSE),
      ...collectProbeResponses(XTGETTCAP_PATTERN, combined, oldLength, (match) => {
        return match[1] ? buildXtgettcapResponse(match[1]) : null;
      }),
      ...collectProbeResponses(PRIMARY_DEVICE_ATTRIBUTES_PATTERN, combined, oldLength, () =>
        PRIMARY_DEVICE_ATTRIBUTES_RESPONSE,
      ),
      ...collectProbeResponses(XTVERSION_PATTERN, combined, oldLength, () => XTVERSION_RESPONSE),
    ];

    this.pending = combined.slice(-MAX_PROBE_BUFFER);
    responses.sort((left, right) => left.index - right.index);

    return responses.map((match) => match.response);
  }
}

function collectProbeResponses(
  pattern: RegExp,
  text: string,
  oldLength: number,
  buildResponse: (match: RegExpExecArray) => string | null,
): ProbeResponseMatch[] {
  pattern.lastIndex = 0;
  const responses: ProbeResponseMatch[] = [];

  for (;;) {
    const match = pattern.exec(text);
    if (!match) {
      return responses;
    }

    if (match.index + match[0].length <= oldLength) {
      continue;
    }

    const response = buildResponse(match);
    if (!response) {
      continue;
    }

    responses.push({
      index: match.index,
      response,
    });
  }
}

function buildXtgettcapResponse(encodedCapability: string): string | null {
  const capability = decodeHex(encodedCapability).toLowerCase();

  // XTGETTCAP replies use `1+r` (query is `+q`, reply is `+r` per xterm
  // ctlseqs). A `+q` reply is unrecognized by shells and its payload leaks
  // into the commandline as typed hex garbage.
  switch (capability) {
    case 'indn':
      return `\u001bP1+r${encodedCapability}=${encodeHex('\u001b[%p1%dS')}\u001b\\`;
    case 'query-os-name':
      return `\u001bP1+r${encodedCapability}=${encodeHex(getTerminalOsName())}\u001b\\`;
    default:
      return null;
  }
}

function decodeHex(value: string): string {
  if (value.length % 2 !== 0) {
    return '';
  }

  return Buffer.from(value, 'hex').toString('utf8');
}

function encodeHex(value: string): string {
  return Buffer.from(value, 'utf8').toString('hex');
}

function getTerminalOsName(): string {
  switch (process.platform) {
    case 'darwin':
      return 'Darwin';
    case 'linux':
      return 'Linux';
    case 'win32':
      return 'Windows_NT';
    default:
      return process.platform;
  }
}
