import { readFile } from 'node:fs/promises';

import {
  resolveAssetPath,
  resolveGhosttyBundlePath,
  resolveGhosttyWasmPath,
} from './runtime.ts';
import { normalizeTerminalSize, type SessionCommand } from './session.ts';
import { SessionRegistry, type SessionRecord } from './registry.ts';

interface SocketData {
  cols: number;
  rows: number;
  sessionRequestId?: string;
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
const XTVERSION_RESPONSE = '\u001bP>|ghostty-web-cli\u001b\\';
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

      if (url.pathname === '/ws') {
        const size = normalizeTerminalSize(
          Number.parseInt(url.searchParams.get('cols') || '', 10),
          Number.parseInt(url.searchParams.get('rows') || '', 10),
        );

        const upgraded = bunServer.upgrade(request, {
          data: {
            cols: size.cols,
            rows: size.rows,
            sessionRequestId: url.searchParams.get('id') ?? undefined,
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
        const requestedId = ws.data.sessionRequestId;
        const existing = requestedId != null ? registry.attach(requestedId, ws) : null;

        let record: SessionRecord<SocketData>;
        if (existing != null) {
          record = existing.record;
        } else {
          try {
            record = registry.register(ws.data.cols, ws.data.rows);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            ws.sendText(`\r\n\u001b[31mFailed to start terminal session: ${message}\u001b[0m\r\n`);
            ws.close(1011, 'Failed to start session');
            return;
          }
          registry.attach(record.id, ws);
          wireSessionForwarding(record);
        }

        ws.data.record = record;
        ws.sendText(`\0${JSON.stringify({ type: 'session', id: record.id })}`);
        if (existing != null && existing.replay.length > 0) {
          ws.sendText(existing.replay);
        }
      },
      message(ws, message) {
        const record = ws.data.record;
        if (record == null || record.disposed) {
          return;
        }

        const text = decodeMessage(message);
        const resize = parseResizeMessage(text);
        if (resize) {
          record.session.resize(resize.cols, resize.rows);
          return;
        }

        record.session.write(text);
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

function wireSessionForwarding(record: SessionRecord<SocketData>): void {
  const probeResponder = new TerminalProbeResponder();

  record.session.onData((data) => {
    for (const socket of record.attachedSockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.sendText(data);
      }
    }

    for (const response of probeResponder.consume(data)) {
      record.session.write(response);
    }
  });

  record.session.onExit((event) => {
    for (const socket of record.attachedSockets) {
      if (socket.readyState === WebSocket.OPEN) {
        socket.sendText(formatExitNotice(event.exitCode, event.signal));
      }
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

function formatExitNotice(exitCode: number, signal?: number): string {
  if (signal === undefined) {
    return `\r\n\u001b[33mSession exited with code ${exitCode}.\u001b[0m\r\n`;
  }

  return `\r\n\u001b[33mSession exited with code ${exitCode} (signal ${signal}).\u001b[0m\r\n`;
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

  switch (capability) {
    case 'indn':
      return `\u001bP1+q${encodedCapability}=${encodeHex('\u001b[%p1%dS')}\u001b\\`;
    case 'query-os-name':
      return `\u001bP1+q${encodedCapability}=${encodeHex(getTerminalOsName())}\u001b\\`;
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
