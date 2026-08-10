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
      expect(indexText).toContain('id="mobile-key-bar"');
      expect(indexText).toContain('id="mobile-key-strip"');
      expect(indexText).toContain('id="mobile-key-row-extra"');
      expect(indexText).toContain('id="mobile-keyboard-toggle"');
      expect(indexText).toContain('id="mobile-paste-button"');
      expect(indexText).toContain('id="mobile-fullscreen-toggle"');
      expect(indexText).toContain('data-modifier="ctrl"');
      expect(indexText).toContain('data-action="escape"');
      expect(indexText).toContain('class="mk-arrows"');
      expect(indexText).toContain('id="mobile-more-toggle"');
      expect(indexText).not.toContain('data-mobile-mode');
      expect(indexText).not.toContain('mobile-key-trigger');
      expect(indexText).not.toContain('mobile-dismiss-button');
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
      expect(cssText).toContain('#mobile-key-bar');
      expect(cssText).toContain('.mk--modifier');
      expect(cssText).toContain('#mobile-key-strip');
      expect(cssText).toContain('#mobile-key-row-extra');
      expect(cssText).toContain('#tab-bar');
      expect(cssText).toContain('.tab-strip-item');
      expect(cssText).toContain('#tab-drawer');
      expect(cssText).toContain('#tab-mobile-sheet');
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
      expect(appSource).toContain('handleControlsPointerDown');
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
    const markerDirectory = mkdtempSync(join(tmpdir(), 'wraith-server-'));
    const markerPath = join(markerDirectory, 'closed.txt');
    const shellScript = [
      'printf "__READY__\\n"',
      'trap "printf CLOSED > \\"$1\\"" EXIT HUP TERM',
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
      const baseWsUrl = server.url.replace('http', 'ws');
      const client = await SessionClient.open(baseWsUrl);
      await client.waitFor((buf) => buf.includes('__READY__'));
      client.send('ping\n');
      client.resize(120, 40);
      client.send('__SIZE__\n');
      const output = await client.waitFor(
        (buf) => buf.includes('ECHO:ping') && buf.includes('40 120'),
      );
      client.close();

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
      '    process.stdout.write(`\\nPROBE_OK:${Buffer.from(buffer, "utf8").toString("hex")}\\n`);',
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
      const baseWsUrl = server.url.replace('http', 'ws');
      const client = await SessionClient.open(baseWsUrl);
      const output = await client.waitFor(
        (buf) => buf.includes('PROBE_OK:') || buf.includes('PROBE_FAIL'),
      );
      client.close();
      expect(output).not.toContain('PROBE_FAIL');
      const okMatch = output.match(/PROBE_OK:([0-9a-f]+)/);
      expect(okMatch).not.toBeNull();
      const received = Buffer.from(okMatch![1]!, 'hex').toString('utf8');
      // XTGETTCAP replies must use the `1+r` reply prefix and precede the DA1
      // terminator; a `+q` reply is unrecognized by shells and its payload
      // leaks into the commandline as typed hex garbage.
      expect(received).toContain('\u001bP1+r696e646e=');
      expect(received).toContain('\u001bP1+r71756572792d6f732d6e616d65=');
      expect(received).not.toContain('\u001bP1+q');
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
      const baseWsUrl = server.url.replace('http', 'ws');
      const first = await SessionClient.open(baseWsUrl);
      await first.waitFor((buf) => buf.includes('COUNT:3'));
      const sessionId = first.id;
      first.close();

      await Bun.sleep(600);

      const second = await SessionClient.open(baseWsUrl, { id: sessionId });
      const output = await second.waitFor((buf) => {
        const match = buf.match(/COUNT:(\d+)/g);
        return match != null && Number(match[match.length - 1]!.split(':')[1]) >= 6;
      });
      second.close();

      expect(second.id).toBe(sessionId);
      const counts = output.match(/COUNT:(\d+)/g)!.map((m) => Number(m.split(':')[1]));
      expect(Math.max(...counts)).toBeGreaterThan(3);
    } finally {
      await server.stop();
    }
  });

  test('forces a SIGWINCH redraw when a data socket reattaches', async () => {
    // A replayed byte tail cannot rebuild a full-screen app's frame, so a
    // reattach must nudge the PTY size to make the foreground app repaint.
    const trapScript = [
      'trap \'echo WINCH_FIRED\' WINCH',
      'printf "READY\\n"',
      'while true; do sleep 1; done',
    ].join('\n');

    const server = await startFixtureServer({
      file: shell,
      args: ['-lc', trapScript],
      display: '/bin/sh -lc',
    });

    try {
      const baseWsUrl = server.url.replace('http', 'ws');
      const first = await SessionClient.open(baseWsUrl);
      await first.waitFor((buf) => buf.includes('READY'));
      const sessionId = first.id;
      first.close();

      const second = await SessionClient.open(baseWsUrl, { id: sessionId });
      const output = await second.waitFor((buf) => buf.includes('WINCH_FIRED'));
      second.close();

      expect(second.id).toBe(sessionId);
      expect(output).toContain('WINCH_FIRED');
    } finally {
      await server.stop();
    }
  });

  test('reclaims idle sessions after the GC timeout', async () => {
    const server = await startFixtureServer(
      {
        file: shell,
        args: ['-lc', 'printf "BOOT:%s\\n" "$$"; sleep 30'],
        display: '/bin/sh -lc',
      },
      { sessionGcTimeoutMs: 150, sessionGcIntervalMs: 50 },
    );

    try {
      const baseWsUrl = server.url.replace('http', 'ws');
      const first = await SessionClient.open(baseWsUrl);
      const firstOutput = await first.waitFor((buf) => /BOOT:\d+/.test(buf));
      const sessionId = first.id;
      const firstPid = firstOutput.match(/BOOT:(\d+)/)![1]!;
      first.close();

      await Bun.sleep(500);

      const second = await SessionClient.open(baseWsUrl, { id: sessionId });
      const secondOutput = await second.waitFor((buf) => /BOOT:\d+/.test(buf));
      const secondPid = secondOutput.match(/BOOT:(\d+)/)![1]!;
      second.close();

      // Same id (client-proposed), fresh process: GC reclaimed the old one.
      expect(second.id).toBe(sessionId);
      expect(secondPid).not.toBe(firstPid);
    } finally {
      await server.stop();
    }
  });

  test('keeps control metadata off the PTY data channel', async () => {
    const server = await startFixtureServer({
      file: shell,
      args: ['-lc', 'printf "READY\\n"; cat'],
      display: '/bin/sh -lc',
    });

    try {
      const baseWsUrl = server.url.replace('http', 'ws');
      const client = await SessionClient.open(baseWsUrl);
      const output = await client.waitFor((buf) => buf.includes('READY'));
      client.close();

      // The session id travels on the control channel; the data channel must
      // never carry control JSON or the old null-byte sentinel.
      expect(output).not.toContain('"type":"session"');
      expect(output).not.toContain('\0');
    } finally {
      await server.stop();
    }
  });

  test('restores the working directory after a server restart', async () => {
  const persistDir = mkdtempSync(join(tmpdir(), 'wraith-session-'));
  const restoredCwd = mkdtempSync(join(tmpdir(), 'wraith-cwd-'));
    const command = { file: shell, args: ['-lc', 'pwd; sleep 30'], display: '/bin/sh -lc' };

    const first = await startServer({
      host: '127.0.0.1',
      port: 0,
      cwd: restoredCwd,
      env: process.env,
      command,
      sessionPersistDir: persistDir,
    });

    let sessionId: string;
    try {
      const baseWsUrl = first.url.replace('http', 'ws');
      const client = await SessionClient.open(baseWsUrl);
      await client.waitFor((buf) => buf.includes(restoredCwd));
      sessionId = client.id;
      client.close();
    } finally {
      await first.stop();
    }

    // Restart with the same persist dir but a different default cwd. If the
    // restore index works, the session reopens in restoredCwd, not the default.
    const second = await startServer({
      host: '127.0.0.1',
      port: 0,
      cwd: process.cwd(),
      env: process.env,
      command,
      sessionPersistDir: persistDir,
    });

    try {
      const baseWsUrl = second.url.replace('http', 'ws');
      const client = await SessionClient.open(baseWsUrl, { id: sessionId });
      const output = await client.waitFor((buf) => buf.includes(restoredCwd));
      client.close();

      expect(client.id).toBe(sessionId);
      expect(output).toContain(restoredCwd);
    } finally {
      await second.stop();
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
    sessionPersistDir: mkdtempSync(join(tmpdir(), 'wraith-session-')),
    sessionGcTimeoutMs: options.sessionGcTimeoutMs,
    sessionGcIntervalMs: options.sessionGcIntervalMs,
  });
}

class SessionClient {
  readonly id: string;
  readonly control: WebSocket;
  readonly data: WebSocket;
  buffer = '';

  private constructor(id: string, control: WebSocket, data: WebSocket) {
    this.id = id;
    this.control = control;
    this.data = data;
    this.data.addEventListener('message', (event) => {
      this.buffer += decodeWebSocketData(event.data);
    });
  }

  static async open(
    baseWsUrl: string,
    opts: { id?: string; cols?: number; rows?: number; timeoutMs?: number } = {},
  ): Promise<SessionClient> {
    const cols = opts.cols ?? 80;
    const rows = opts.rows ?? 24;
    const proposedId = opts.id ?? crypto.randomUUID();
    const timeoutMs = opts.timeoutMs ?? 5000;

    const control = new WebSocket(`${baseWsUrl}/control?cols=${cols}&rows=${rows}&id=${proposedId}`);
    const sessionId = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        control.close();
        reject(new Error('control handshake timeout'));
      }, timeoutMs);
      control.addEventListener('message', (event) => {
        try {
          const payload = JSON.parse(decodeWebSocketData(event.data));
          if (payload.type === 'session' && typeof payload.id === 'string') {
            clearTimeout(timer);
            resolve(payload.id);
          }
        } catch {
          // Ignore non-session control frames.
        }
      });
      control.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('control socket error'));
      });
    });

    const data = new WebSocket(`${baseWsUrl}/data?id=${sessionId}`);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        data.close();
        reject(new Error('data socket open timeout'));
      }, timeoutMs);
      data.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      data.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('data socket error'));
      });
    });

    return new SessionClient(sessionId, control, data);
  }

  send(text: string): void {
    this.data.send(text);
  }

  resize(cols: number, rows: number): void {
    this.control.send(JSON.stringify({ type: 'resize', cols, rows }));
  }

  waitFor(done: (buffer: string) => boolean, timeoutMs = 5000): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (done(this.buffer)) {
        resolve(this.buffer);
        return;
      }
      const timer = setTimeout(() => {
        reject(new Error('waitFor timeout'));
      }, timeoutMs);
      const onMessage = () => {
        if (done(this.buffer)) {
          clearTimeout(timer);
          this.data.removeEventListener('message', onMessage);
          resolve(this.buffer);
        }
      };
      this.data.addEventListener('message', onMessage);
      this.data.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('data socket error during waitFor'));
      });
    });
  }

  close(): void {
    this.control.close();
    this.data.close();
  }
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
