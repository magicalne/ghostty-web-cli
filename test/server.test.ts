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

  test('routes probe responses correctly (DA1 via PTY, others to client)', async () => {
    // Child process reads DA1 from stdin and writes PROBE_OK when received.
    // Background and XTGETTCAP responses go directly to the WebSocket client.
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
      'setTimeout(() => {',
      '  process.stdout.write(`\\nPROBE_FAIL\\n${buffer}\\n`);',
      '  process.exit(1);',
      '}, 3000);',
    ].join(' ');

    const server = await startFixtureServer({
      file: bunBinary,
      args: ['-e', probeScript],
      display: 'bun -e',
    });

    try {
      const ws = new WebSocket(server.url.replace('http', 'ws') + '/ws?cols=80&rows=24');
      const output = await new Promise<string>((resolve, reject) => {
        let buffer = '';
        const timeout = setTimeout(() => {
          ws.close();
          reject(new Error('terminal probe timeout'));
        }, 5000);

        ws.addEventListener('message', (event) => {
          buffer += decodeWebSocketData(event.data);
          if (buffer.includes('PROBE_OK')) {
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

      expect(output).toContain('PROBE_OK');
      expect(output).not.toContain('PROBE_FAIL');
      // Background and XTGETTCAP responses are sent directly to the
      // WebSocket client (not through the PTY).
      expect(output).toContain('\x1b]11;rgb:0000/0000/0000\x1b\\');
      expect(output).toContain('\x1bP1+q696e646e=');
      expect(output).toContain('\x1bP1+q71756572792d6f732d6e616d65=');
      // DA1 response is routed through the PTY; the child confirms it was
      // received by writing PROBE_OK (checked above).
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
      // First connection — collect output and extract session ID.
      const ws1 = new WebSocket(server.url.replace('http', 'ws') + '/ws?cols=80&rows=24');
      const firstOutput = await new Promise<string>((resolve, reject) => {
        let buffer = '';
        const timeout = setTimeout(() => {
          ws1.close();
          reject(new Error('first connection timeout'));
        }, 5000);

        ws1.addEventListener('message', (event) => {
          buffer += decodeWebSocketData(event.data);
          if (buffer.includes('COUNT:3')) {
            clearTimeout(timeout);
            resolve(buffer);
            ws1.close();
          }
        });

        ws1.addEventListener('error', () => {
          clearTimeout(timeout);
          reject(new Error('first connection error'));
        });
      });

      // Extract session ID from the control message.
      const sessionIdMatch = firstOutput.match(/\x00\{"type":"session","id":"([^"]+)"\}/);
      expect(sessionIdMatch).not.toBeNull();
      const sessionId = sessionIdMatch![1];
      expect(firstOutput).toContain('COUNT:0');
      expect(firstOutput).toContain('COUNT:3');

      // Wait for the counter to advance while disconnected.
      await Bun.sleep(600);

      // Reconnect with the session ID.
      const ws2 = new WebSocket(
        server.url.replace('http', 'ws') + `/ws?cols=80&rows=24&id=${sessionId}`,
      );
      const reconnectedOutput = await new Promise<string>((resolve, reject) => {
        let buffer = '';
        const timeout = setTimeout(() => {
          ws2.close();
          reject(new Error('reconnection timeout'));
        }, 5000);

        ws2.addEventListener('message', (event) => {
          buffer += decodeWebSocketData(event.data);
          // The counter should have advanced past where we left off.
          const match = buffer.match(/COUNT:(\d+)/g);
          if (match) {
            const lastCount = Number(match[match.length - 1].split(':')[1]);
            if (lastCount >= 6) {
              clearTimeout(timeout);
              resolve(buffer);
              ws2.close();
            }
          }
        });

        ws2.addEventListener('error', () => {
          clearTimeout(timeout);
          reject(new Error('reconnection error'));
        });
      });

      // The session ID should be the same.
      const reconnectIdMatch = reconnectedOutput.match(/\x00\{"type":"session","id":"([^"]+)"\}/);
      expect(reconnectIdMatch).not.toBeNull();
      expect(reconnectIdMatch![1]).toBe(sessionId);

      // The counter continued advancing while disconnected and after
      // reconnecting — the replayed buffer plus live output should contain
      // counts well beyond what the first connection observed.
      const reconnectedCounts = reconnectedOutput.match(/COUNT:(\d+)/g);
      expect(reconnectedCounts).not.toBeNull();
      const maxReconnectedCount = Math.max(...reconnectedCounts!.map((m) => Number(m.split(':')[1])));
      // First connection saw up to COUNT:3, so reconnected output must have
      // counts beyond that (the PTY kept running while disconnected).
      expect(maxReconnectedCount).toBeGreaterThan(3);
    } finally {
      await server.stop();
    }
  });
});

async function startFixtureServer(command: { file: string; args: string[]; display: string }) {
  return startServer({
    host: '127.0.0.1',
    port: 0,
    cwd: process.cwd(),
    env: process.env,
    command,
  });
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
