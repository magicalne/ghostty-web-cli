import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync, statSync } from 'node:fs';

import {
  registerEmbeddedRuntimeAssets,
  resetEmbeddedRuntimeAssetsForTesting,
  resolveAssetPath,
  resolveGhosttyWasmPath,
  resolveSpawnHelperPath,
} from '../src/runtime.ts';

afterEach(() => {
  resetEmbeddedRuntimeAssetsForTesting();
});

describe('embedded runtime assets', () => {
  test('materializes registered text and binary assets', () => {
    const wasmBytes = Buffer.from([0x00, 0x61, 0x73, 0x6d]);
    const spawnHelper = '#!/bin/sh\nexit 0\n';

    registerEmbeddedRuntimeAssets([
      {
        relativePath: 'assets/test-embedded.txt',
        content: 'embedded asset',
        encoding: 'utf8',
      },
      {
        relativePath: 'ghostty-web/ghostty-vt.wasm',
        content: wasmBytes.toString('base64'),
        encoding: 'base64',
      },
      ...(process.platform === 'darwin'
        ? [
            {
              relativePath: 'node-pty/spawn-helper',
              content: Buffer.from(spawnHelper, 'utf8').toString('base64'),
              encoding: 'base64' as const,
              mode: 0o755,
            },
          ]
        : []),
    ]);

    const textPath = resolveAssetPath('test-embedded.txt');
    expect(readFileSync(textPath, 'utf8')).toBe('embedded asset');
    expect(resolveAssetPath('test-embedded.txt')).toBe(textPath);

    const wasmPath = resolveGhosttyWasmPath();
    expect(readFileSync(wasmPath)).toEqual(wasmBytes);
    expect(resolveGhosttyWasmPath()).toBe(wasmPath);

    if (process.platform === 'darwin') {
      const helperPath = resolveSpawnHelperPath();
      expect(readFileSync(helperPath, 'utf8')).toBe(spawnHelper);
      expect(statSync(helperPath).mode & 0o111).not.toBe(0);
    }
  });
});
