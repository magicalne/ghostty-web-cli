import { statSync } from 'node:fs';
import { resolve } from 'node:path';

import { startServer, type RunningServer, type StartServerOptions } from './server.ts';
import type { SessionCommand } from './session.ts';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8080;
const HELP_FLAGS = new Set(['-h', '--help']);

export interface WriteLike {
  write(chunk: string): unknown;
}

export interface CliOptions extends StartServerOptions {}

export type ParseCliResult =
  | {
      kind: 'help';
    }
  | {
      kind: 'run';
      options: CliOptions;
    };

export interface MainInput {
  argv: readonly string[];
  stdout: WriteLike;
  stderr: WriteLike;
  env: NodeJS.ProcessEnv;
  cwd?: string;
  platform?: NodeJS.Platform;
  start?: (options: StartServerOptions) => Promise<RunningServer>;
}

export interface MainResult {
  code: number;
  server?: RunningServer;
}

class CliUsageError extends Error {}

export async function main(input: MainInput): Promise<MainResult> {
  try {
    const parsed = parseCliArgs(
      input.argv,
      input.env,
      input.cwd || process.cwd(),
      input.platform || process.platform,
    );

    if (parsed.kind === 'help') {
      input.stdout.write(formatHelp());
      return { code: 0 };
    }

    const server = await (input.start || startServer)(parsed.options);
    writeStartupMessage(input.stdout, parsed.options, server);
    registerShutdownHandlers(server, input.stderr);

    return {
      code: 0,
      server,
    };
  } catch (error) {
    input.stderr.write(`${formatError(error)}\n`);
    return { code: 1 };
  }
}

export function parseCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  currentWorkingDirectory: string,
  platform: NodeJS.Platform,
): ParseCliResult {
  let host = DEFAULT_HOST;
  let port = DEFAULT_PORT;
  let nextWorkingDirectory = currentWorkingDirectory;
  let commandTokens: readonly string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument) {
      continue;
    }

    if (HELP_FLAGS.has(argument)) {
      return { kind: 'help' };
    }

    if (argument === '--') {
      commandTokens = argv.slice(index + 1);
      break;
    }

    const [flag, inlineValue] = splitFlag(argument);

    switch (flag) {
      case '--host': {
        host = readOptionValue(flag, inlineValue, argv, index);
        if (inlineValue === undefined) {
          index += 1;
        }
        break;
      }
      case '--port': {
        const value = readOptionValue(flag, inlineValue, argv, index);
        port = parsePort(value);
        if (inlineValue === undefined) {
          index += 1;
        }
        break;
      }
      case '--cwd': {
        const value = readOptionValue(flag, inlineValue, argv, index);
        nextWorkingDirectory = resolve(currentWorkingDirectory, value);
        if (inlineValue === undefined) {
          index += 1;
        }
        break;
      }
      default: {
        if (argument.startsWith('-')) {
          throw new CliUsageError(`Unknown flag: ${argument}`);
        }

        throw new CliUsageError(`Unexpected positional argument: ${argument}. Pass commands after --.`);
      }
    }
  }

  validateWorkingDirectory(nextWorkingDirectory);

  return {
    kind: 'run',
    options: {
      host: validateHost(host),
      port,
      cwd: nextWorkingDirectory,
      env,
      command: resolveCommand(commandTokens, env, platform),
    },
  };
}

export function formatHelp(programName = 'ghostty-web-cli'): string {
  return [
    `Usage: ${programName} [--host HOST] [--port PORT] [--cwd PATH] [-- COMMAND...]`,
    '',
    'Options:',
    '  --host HOST   Bind address. Default: 127.0.0.1',
    '  --port PORT   Listening port. Default: 8080',
    '  --cwd PATH    Working directory for the terminal session.',
    '  -h, --help    Show this help text.',
    '',
    'Examples:',
    `  ${programName}`,
    `  ${programName} --port 9000`,
    `  ${programName} --cwd /path/to/project -- tmux attach`,
    '',
  ].join('\n');
}

export function resolveCommand(
  commandTokens: readonly string[],
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): SessionCommand {
  if (commandTokens.length > 0) {
    const [file, ...args] = commandTokens;
    if (!file) {
      throw new CliUsageError('Command separator -- was provided without a command.');
    }

    return {
      file,
      args: [...args],
      display: commandTokens.join(' '),
    };
  }

  const fallbackShell = platform === 'win32' ? 'cmd.exe' : '/bin/sh';
  const configuredShell = platform === 'win32' ? env.COMSPEC : env.SHELL;
  const shell = configuredShell && configuredShell.trim().length > 0 ? configuredShell : fallbackShell;

  return {
    file: shell,
    args: [],
    display: shell,
  };
}

function writeStartupMessage(stdout: WriteLike, options: CliOptions, server: RunningServer): void {
  const boundAddress = `${options.host}:${server.port}`;

  stdout.write(`Open ${server.url}\n`);
  stdout.write(`Listening on ${boundAddress}\n`);
  stdout.write(`Working directory: ${options.cwd}\n`);
  stdout.write(`Command: ${options.command.display}\n`);
  stdout.write('Press Ctrl+C to stop.\n');
}

function registerShutdownHandlers(server: RunningServer, stderr: WriteLike): void {
  let stopping = false;

  const stop = async (signal: NodeJS.Signals) => {
    if (stopping) {
      return;
    }

    stopping = true;

    try {
      await server.stop();
    } catch (error) {
      stderr.write(`Failed to stop server on ${signal}: ${formatError(error)}\n`);
      process.exitCode = 1;
    }
  };

  process.once('SIGINT', () => {
    void stop('SIGINT');
  });

  process.once('SIGTERM', () => {
    void stop('SIGTERM');
  });
}

function splitFlag(argument: string): [string, string | undefined] {
  const separatorIndex = argument.indexOf('=');
  if (separatorIndex === -1) {
    return [argument, undefined];
  }

  return [argument.slice(0, separatorIndex), argument.slice(separatorIndex + 1)];
}

function readOptionValue(
  flag: string,
  inlineValue: string | undefined,
  argv: readonly string[],
  index: number,
): string {
  if (inlineValue !== undefined) {
    if (inlineValue.length === 0) {
      throw new CliUsageError(`Missing value for ${flag}.`);
    }

    return inlineValue;
  }

  const nextValue = argv[index + 1];
  if (!nextValue || nextValue === '--') {
    throw new CliUsageError(`Missing value for ${flag}.`);
  }

  return nextValue;
}

function parsePort(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new CliUsageError(`Invalid port: ${value}`);
  }

  const port = Number.parseInt(value, 10);
  if (port < 0 || port > 65535) {
    throw new CliUsageError(`Port out of range: ${value}`);
  }

  return port;
}

function validateHost(host: string): string {
  if (host.trim().length === 0) {
    throw new CliUsageError('Host must not be empty.');
  }

  return host;
}

function validateWorkingDirectory(path: string): void {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    throw new CliUsageError(`Working directory does not exist: ${path}`);
  }

  if (!stat.isDirectory()) {
    throw new CliUsageError(`Working directory is not a directory: ${path}`);
  }
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
