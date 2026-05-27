import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  getInstalledGhosttyBundlePath,
  getInstalledGhosttyWasmPath,
  getInstalledNativePtyBindingPath,
  getInstalledSpawnHelperPath,
  getSourceAssetPath,
  type EmbeddedRuntimeAsset,
} from '../src/runtime.ts';

interface BuildRuntimeAsset {
  relativePath: string;
  sourcePath: string;
  encoding: EmbeddedRuntimeAsset['encoding'];
  mode?: number;
}

const projectRoot = process.cwd();
const distDirectory = resolve(projectRoot, 'dist');
const buildDirectory = join(distDirectory, '.build');
const entrypointPath = join(buildDirectory, 'compiled-entry.ts');
const binaryName = process.platform === 'win32' ? 'ghostty-web-cli.exe' : 'ghostty-web-cli';
const binaryPath = join(distDirectory, binaryName);

try {
  await rm(distDirectory, { recursive: true, force: true });
  await mkdir(buildDirectory, { recursive: true });

  const embeddedRuntimeAssets = await buildEmbeddedRuntimeAssets();
  await writeFile(entrypointPath, createCompiledEntrypoint(embeddedRuntimeAssets), 'utf8');

  process.chdir(buildDirectory);
  let buildResult;
  try {
    buildResult = await Bun.build({
      entrypoints: [entrypointPath],
      compile: {
        outfile: binaryPath,
      },
    });
  } finally {
    process.chdir(projectRoot);
  }

  if (!buildResult.success) {
    throw new AggregateError(buildResult.logs, 'Failed to build ghostty-web-cli binary.');
  }

  if (process.platform !== 'win32') {
    await chmod(binaryPath, 0o755);
  }

  console.log(`Built binary: ${binaryPath}`);
} finally {
  await rm(buildDirectory, { recursive: true, force: true });
}

async function buildEmbeddedRuntimeAssets(): Promise<EmbeddedRuntimeAsset[]> {
  const assets: BuildRuntimeAsset[] = [
    {
      relativePath: 'assets/index.html',
      sourcePath: getSourceAssetPath('index.html'),
      encoding: 'utf8',
    },
    {
      relativePath: 'assets/app.css',
      sourcePath: getSourceAssetPath('app.css'),
      encoding: 'utf8',
    },
    {
      relativePath: 'assets/app.ts',
      sourcePath: getSourceAssetPath('app.ts'),
      encoding: 'utf8',
    },
    {
      relativePath: 'assets/SymbolsNerdFontMono-Regular.ttf',
      sourcePath: getSourceAssetPath('SymbolsNerdFontMono-Regular.ttf'),
      encoding: 'base64',
    },
    {
      relativePath: 'ghostty-web/ghostty-web.js',
      sourcePath: getInstalledGhosttyBundlePath(),
      encoding: 'utf8',
    },
    {
      relativePath: 'ghostty-web/ghostty-vt.wasm',
      sourcePath: getInstalledGhosttyWasmPath(),
      encoding: 'base64',
    },
    {
      relativePath: 'node-pty/pty.node',
      sourcePath: getInstalledNativePtyBindingPath(),
      encoding: 'base64',
    },
  ];

  const helperPath = getInstalledSpawnHelperPath();
  if (helperPath) {
    assets.push({
      relativePath: 'node-pty/spawn-helper',
      sourcePath: helperPath,
      encoding: 'base64',
      mode: 0o755,
    });
  }

  return Promise.all(
    assets.map(async (asset) => ({
      relativePath: asset.relativePath,
      content: await readFile(asset.sourcePath, asset.encoding),
      encoding: asset.encoding,
      mode: asset.mode,
    })),
  );
}

function createCompiledEntrypoint(assets: readonly EmbeddedRuntimeAsset[]): string {
  return [
    "import { registerEmbeddedRuntimeAssets } from '../../src/runtime.ts';",
    `registerEmbeddedRuntimeAssets(${JSON.stringify(assets)});`,
    "await import('../../bin/ghostty-web-cli.ts');",
    '',
  ].join('\n');
}
