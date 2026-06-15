import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { access, constants } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startServer } from '../src/server.ts';

const shell = '/bin/sh';
const bunBinary = process.execPath;

describe('startServer', () => {
  test('serves the browser assets', async () => {
    const server = await startFixtureServer({
      file: shell,
      args: ['-lc', 'printf "__READY__\\n"; sleep 10'],
      display: '/bin/sh -lc',
    });

    try {
      const indexResponse = await fetch(server.url + '/');
      expect(indexResponse.status).toBe(200);
      expect(indexResponse.headers.get('content-type')).toContain('text/html');
      const indexText = await indexResponse.text();
      expect(indexText).toContain('id="terminal-panes"');
      expect(indexText).toContain('id="mobile-trigger"');
      expect(indexText).toContain('id="mobile-command-rail"');
      expect(indexText).toContain('id="mobile-layer-rail"');
      expect(indexText).toContain('id="mobile-fallback-banner"');
      expect(indexText).toContain('id="mobile-prefix-select"');
      expect(indexText).toContain('id="mobile-fullscreen-toggle"');
      expect(indexText).toContain('data-layer-panel="tmux"');
      expect(indexText).toContain('data-tmux-action="pane-left"');
      expect(indexText).toContain('data-tmux-action="window-next"');
      expect(indexText).toContain('data-mobile-visibility="landscape"');
      expect(indexText).toContain('id="mobile-input"');
      expect(indexText).toContain('id="tab-bar"');
      expect(indexText).toContain('id="tab-menu-button"');
      expect(indexText).toContain('id="tab-strip-list"');
      expect(indexText).toContain('id="tab-add-button"');
      expect(indexText).toContain('id="tab-drawer"');
      expect(indexText).toContain('id="tab-mobile-sheet"');

      const cssResponse = await fetch(server.url + '/app.css');
      expect(cssResponse.status).toBe(200);
      expect(cssResponse.headers.get('content-type')).toContain('text/css');
      const cssText = await cssResponse.text();
      expect(cssText).toContain('#terminal');
      expect(cssText).toContain('#mobile-command-rail');
      expect(cssText).toContain('#mobile-trigger');
      expect(cssText).toContain('#tab-bar');
      expect(cssText).toContain('.tab-strip-item');
      expect(cssText).toContain('#tab-drawer');
      expect(cssText).toContain('#tab-mobile-sheet');
      expect(cssText).toContain('#mobile-utility-rail');
      expect(cssText).toContain('.mobile-native-input');
      expect(cssText).toContain('Symbols Nerd Font Mono');
      expect(cssText).toContain('/SymbolsNerdFontMono-Regular.ttf');

      const appResponse = await fetch(server.url + '/app.js');
      expect(appResponse.status).toBe(200);
      expect(appResponse.headers.get('content-type')).toContain('application/javascript');
      const appSource = await appResponse.text();
      expect(appSource).toContain('new WebSocket');
      expect(appSource).toContain('ghostty-web');
      expect(appSource).toContain('visualViewport');
      expect(appSource).toContain('MobileInputController');
      expect(appSource).toContain('requestFullscreen');
      expect(appSource).toContain('handleFullscreenChange');
      expect(appSource).toContain('Symbols Nerd Font Mono');
      expect(appSource).toContain('loadTerminalSymbolFont');
      expect(appSource).toContain('BrowserTabSession');
      expect(appSource).toContain('TabManager');
      expect(appSource).toContain('TABS_STORAGE_KEY');
      expect(appSource).toContain('onTitleChange');
      const bundleResponse = await fetch(server.url + '/vendor/ghostty-web.js');
      expect(bundleResponse.status).toBe(200);
      expect(bundleResponse.headers.get('content-type')).toContain('application/javascript');

      const wasmResponse = await fetch(server.url + '/ghostty-vt.wasm');
      expect(wasmResponse.status).toBe(200);
      expect(wasmResponse.headers.get('content-type')).toContain('application/wasm');

      const fontResponse = await fetch(server.url + '/SymbolsNerdFontMono-Regular.ttf');
      expect(fontResponse.status).toBe(200);
      expect(fontResponse.headers.get('content-type')).toContain('font/ttf');
      expect((await fontResponse.arrayBuffer()).byteLength).toBeGreaterThan(0);

      const notFoundResponse = await fetch(server.url + '/missing');
      expect(notFoundResponse.status).toBe(404);
    } finally {
      await server.stop();
    }
  });

  test('relays PTY output, handles resize messages, and cleans up sessions', async () => {
    const markerDirectory = mkdtempSync(join(tmpdir(), 'ghostty-web-cli-server-'));
    const markerPath = join(markerDirectory, 'closed.txt');
    const shellScript = [
      'printf "__READY__\\n"',
      'trap "printf CLOSED > \\\"$1\\\"" EXIT HUP TERM',
      'while IFS= read -r line; do',
      '  if [ "$line" = "__SIZE__" ]; then',
      '    stty size',
      '  else',
      '    printf "ECHO:%s\\n" "$line"',
      '  fi',
      'done',
    ].join('\n');

    const server = await startFixtureServer({
      file: shell,
      args: ['-lc', shellScript, 'sh', markerPath],
      display: '/bin/sh -lc',
    });

    try {
      const ws = new WebSocket(server.url.replace('http', 'ws') + '/ws?cols=80&rows=24');
      const output = await new Promise<string>((resolve, reject) => {
        let buffer = '';
        let sentCommands = false;
        const timeout = setTimeout(() => {
          ws.close();
          reject(new Error('websocket timeout'));
        }, 5000);

        ws.addEventListener('message', (event) => {
          buffer += decodeWebSocketData(event.data);

          if (buffer.includes('__READY__') && !sentCommands) {
            sentCommands = true;
            ws.send('ping\n');
            ws.send(JSON.stringify({ type: 'resize', cols: 120, rows: 40 }));
            ws.send('__SIZE__\n');
          }

          if (buffer.includes('ECHO:ping') && buffer.includes('40 120')) {
            clearTimeout(timeout);
            resolve(buffer);
            ws.close();
          }
        });

        ws.addEventListener('error', () => {
          clearTimeout(timeout);
          reject(new Error('websocket error'));
        });
      });

      expect(output).toContain('ECHO:ping');
      expect(output).toContain('40 120');
    } finally {
      await server.stop();
    }

    // Session disposal happens during shutdown.  The child shell may need a
    // moment to run its EXIT trap and write the marker file.
    await waitForFile(markerPath);
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const content = readFileSync(markerPath, 'utf8');
      if (content === 'CLOSED') {
        break;
      }
      if (attempt === 49) {
        expect(readFileSync(markerPath, 'utf8')).toBe('CLOSED');
      }
      await Bun.sleep(100);
    }
  });

  test('answers terminal probe queries by routing DA1 responses through the PTY', async () => {
    const probeScript = [
      'process.stdin.setRawMode?.(true); process.stdin.resume();',
      'process.stdout.write("\\u001b[>0q\\u001b]11;?\\u001b\\\\\\u001bP+q696e646e\\u001b\\\\\\u001bP+q71756572792d6f732d6e616d65\\u001b\\\\\\u001b[0c");',
      'let buffer = "";',
      'process.stdin.on("data", (chunk) => {',
      '  buffer += chunk.toString("utf8");',
      '  if (buffer.includes("\\u001b[?1;2c")) {',
      '    process.stdout.write("\\nPROBE_OK\\n");',
      '    process.exit(0);',
      '  }',
      '});',
      'setTimeout(() => { process.stdout.write(`\\nPROBE_FAIL\\n${buffer}\\n`); process.exit(1); }, 3000);',
    ].join(' ');

    const server = await startFixtureServer({
      file: bunBinary,
      args: ['-e', probeScript],
      display: 'bun -e',
    });

    try {
      const output = await collectWebsocket(
        server.url.replace('http', 'ws') + '/ws?cols=80&rows=24',
        (buf) => buf.includes('PROBE_OK') || buf.includes('PROBE_FAIL'),
      );
      expect(output).toContain('PROBE_OK');
      expect(output).not.toContain('PROBE_FAIL');
    } finally {
      await server.stop();
    }
  });

  test('persists PTY session across WebSocket reconnections', async () => {
    const counterScript = [
      'counter=0',
      'while true; do',
      '  printf "COUNT:%d\\n" "$counter"',
      '  counter=$((counter + 1))',
      '  sleep 0.2',
      'done',
    ].join('\n');

    const server = await startFixtureServer({
      file: shell,
      args: ['-lc', counterScript],
      display: '/bin/sh -lc',
    });

    try {
      const first = await collectWebsocket(
        server.url.replace('http', 'ws') + '/ws?cols=80&rows=24',
        (buf) => buf.includes('COUNT:3'),
      );
      const sessionId = extractSessionId(first);
      expect(sessionId).toBeDefined();
      expect(first).toContain('COUNT:0');

      await Bun.sleep(600);

      const second = await collectWebsocket(
        server.url.replace('http', 'ws') + `/ws?cols=80&rows=24&id=${sessionId ?? ''}`,
        (buf) => {
          const match = buf.match(/COUNT:(\d+)/g);
          return match != null && Number(match[match.length - 1]!.split(':')[1]) >= 6;
        },
      );

      expect(extractSessionId(second)).toBe(sessionId);
      const counts = second.match(/COUNT:(\d+)/g)!.map((m) => Number(m.split(':')[1]));
      expect(Math.max(...counts)).toBeGreaterThan(3);
    } finally {
      await server.stop();
    }
  });

  test('reclaims idle sessions after the GC timeout', async () => {
    const server = await startFixtureServer(
      {
        file: shell,
        args: ['-lc', 'printf "READY\\n"; sleep 30'],
        display: '/bin/sh -lc',
      },
      { sessionGcTimeoutMs: 150, sessionGcIntervalMs: 50 },
    );

    try {
      const first = await collectWebsocket(
        server.url.replace('http', 'ws') + '/ws?cols=80&rows=24',
        (buf) => buf.includes('READY'),
      );
      const sessionId = extractSessionId(first);
      expect(sessionId).toBeDefined();

      await Bun.sleep(500);

      const second = await collectWebsocket(
        server.url.replace('http', 'ws') + `/ws?cols=80&rows=24&id=${sessionId ?? ''}`,
        (buf) => buf.includes('READY'),
      );
      const reconnectedId = extractSessionId(second);
      expect(reconnectedId).toBeDefined();
      expect(reconnectedId).not.toBe(sessionId);
    } finally {
      await server.stop();
    }
  });
});

async function startFixtureServer(
  command: { file: string; args: string[]; display: string },
  options: { sessionGcTimeoutMs?: number; sessionGcIntervalMs?: number } = {},
) {
  return startServer({
    host: '127.0.0.1',
    port: 0,
    cwd: process.cwd(),
    env: process.env,
    command,
    sessionPersistDir: mkdtempSync(join(tmpdir(), 'ghostty-web-cli-session-')),
    sessionGcTimeoutMs: options.sessionGcTimeoutMs,
    sessionGcIntervalMs: options.sessionGcIntervalMs,
  });
}

async function collectWebsocket(url: string, done: (buffer: string) => boolean, timeoutMs = 5000): Promise<string> {
  const ws = new WebSocket(url);
  return new Promise<string>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('websocket timeout'));
    }, timeoutMs);
    ws.addEventListener('message', (event) => {
      buffer += decodeWebSocketData(event.data);
      if (done(buffer)) {
        clearTimeout(timer);
        resolve(buffer);
        ws.close();
      }
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('websocket error'));
    });
  });
}

function extractSessionId(buffer: string): string | undefined {
  const match = buffer.match(/\0\{"type":"session","id":"([^"]+)"\}/);
  return match?.[1];
}

function decodeWebSocketData(data: string | Blob | ArrayBuffer): string {
  if (typeof data === 'string') {
    return data;
  }

  if (data instanceof Blob) {
    throw new Error('unexpected blob websocket payload');
  }

  return new TextDecoder().decode(data);
}

async function waitForFile(path: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      await access(path, constants.F_OK);
      return;
    } catch {
      await Bun.sleep(100);
    }
  }

  throw new Error(`timed out waiting for ${path}`);
}
