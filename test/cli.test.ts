import { describe, expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { formatHelp, parseCliArgs } from '../src/cli.ts';

describe('parseCliArgs', () => {
  test('uses local defaults and shell when no flags are provided', () => {
    const cwd = process.cwd();
    const result = parseCliArgs([], { SHELL: '/bin/zsh' }, cwd, 'darwin');

    expect(result).toEqual({
      kind: 'run',
      options: {
        host: '127.0.0.1',
        port: 8080,
        cwd,
        env: { SHELL: '/bin/zsh' },
        command: {
          file: '/bin/zsh',
          args: [],
          display: '/bin/zsh',
        },
      },
    });
  });

  test('parses host, port, cwd, and command after separator', () => {
    const cwd = process.cwd();
    const commandDirectory = mkdtempSync(join(tmpdir(), 'ghostty-web-cli-cli-'));

    const result = parseCliArgs(
      ['--host=0.0.0.0', '--port', '9000', '--cwd', commandDirectory, '--', 'tmux', 'attach'],
      { SHELL: '/bin/zsh' },
      cwd,
      'darwin',
    );

    expect(result).toEqual({
      kind: 'run',
      options: {
        host: '0.0.0.0',
        port: 9000,
        cwd: commandDirectory,
        env: { SHELL: '/bin/zsh' },
        command: {
          file: 'tmux',
          args: ['attach'],
          display: 'tmux attach',
        },
      },
    });
  });

  test('returns help for help flags', () => {
    expect(parseCliArgs(['--help'], {}, process.cwd(), 'darwin')).toEqual({ kind: 'help' });
    expect(parseCliArgs(['-h'], {}, process.cwd(), 'darwin')).toEqual({ kind: 'help' });
  });

  test('rejects unknown flags and invalid ports', () => {
    expect(() => parseCliArgs(['--wat'], {}, process.cwd(), 'darwin')).toThrow('Unknown flag: --wat');
    expect(() => parseCliArgs(['--port', 'nope'], {}, process.cwd(), 'darwin')).toThrow(
      'Invalid port: nope',
    );
    expect(() => parseCliArgs(['--port', '70000'], {}, process.cwd(), 'darwin')).toThrow(
      'Port out of range: 70000',
    );
  });
});

describe('formatHelp', () => {
  test('documents the supported flags and tmux usage', () => {
    const help = formatHelp();

    expect(help).toContain('Usage: ghostty-web-cli');
    expect(help).toContain('--host HOST');
    expect(help).toContain('--port PORT');
    expect(help).toContain('--cwd PATH');
    expect(help).toContain('tmux attach');
  });
});
