#!/usr/bin/env bun

import { main } from '../src/cli.ts';

await main({
  argv: process.argv.slice(2),
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
});
