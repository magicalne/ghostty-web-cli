import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sourceDirectory = dirname(fileURLToPath(import.meta.url));
const binaryPackageName = `@lydell/node-pty-${process.platform}-${process.arch}`;

export interface EmbeddedRuntimeAsset {
  relativePath: string;
  content: string;
  encoding: 'utf8' | 'base64';
  mode?: number;
}

let embeddedRuntimeAssets: ReadonlyMap<string, EmbeddedRuntimeAsset> | null = null;
let embeddedRuntimeRoot: string | null = null;

export function registerEmbeddedRuntimeAssets(assets: readonly EmbeddedRuntimeAsset[]): void {
  embeddedRuntimeAssets = new Map(assets.map((asset) => [normalizeRuntimePath(asset.relativePath), asset]));
  embeddedRuntimeRoot = null;
}

export function resetEmbeddedRuntimeAssetsForTesting(): void {
  embeddedRuntimeAssets = null;
  embeddedRuntimeRoot = null;
}

export function getCompiledRuntimeRoot(executablePath = process.execPath): string {
  return join(dirname(executablePath), 'runtime');
}

export function getSourceAssetPath(fileName: string): string {
  return join(sourceDirectory, 'assets', fileName);
}

export function getInstalledGhosttyBundlePath(): string {
  return fileURLToPath(import.meta.resolve('ghostty-web'));
}

export function getInstalledGhosttyWasmPath(): string {
  return fileURLToPath(import.meta.resolve('ghostty-web/ghostty-vt.wasm'));
}

export function getInstalledNativePtyBindingPath(): string {
  return require.resolve(`${binaryPackageName}/pty.node`);
}

export function getInstalledSpawnHelperPath(): string | null {
  if (process.platform !== 'darwin') {
    return null;
  }

  return require
    .resolve(`${binaryPackageName}/spawn-helper`)
    .replace('app.asar', 'app.asar.unpacked')
    .replace('node_modules.asar', 'node_modules.asar.unpacked');
}

export function resolveAssetPath(fileName: string): string {
  return resolveCompiledRuntimeFile(join('assets', fileName)) ?? getSourceAssetPath(fileName);
}

export function resolveGhosttyBundlePath(): string {
  return resolveCompiledRuntimeFile(join('ghostty-web', 'ghostty-web.js')) ?? getInstalledGhosttyBundlePath();
}

export function resolveGhosttyWasmPath(): string {
  return resolveCompiledRuntimeFile(join('ghostty-web', 'ghostty-vt.wasm')) ?? getInstalledGhosttyWasmPath();
}

export function resolveNativePtyBindingPath(): string {
  return resolveCompiledRuntimeFile(join('node-pty', 'pty.node')) ?? getInstalledNativePtyBindingPath();
}

export function resolveSpawnHelperPath(): string {
  if (process.platform !== 'darwin') {
    return 'spawn-helper-unused';
  }

  return resolveCompiledRuntimeFile(join('node-pty', 'spawn-helper')) ?? getInstalledSpawnHelperPath()!;
}

function resolveCompiledRuntimeFile(relativePath: string): string | null {
  const normalizedPath = normalizeRuntimePath(relativePath);
  const candidatePath = join(getCompiledRuntimeRoot(), normalizedPath);
  if (existsSync(candidatePath)) {
    return candidatePath;
  }

  return materializeEmbeddedRuntimeFile(normalizedPath);
}

function materializeEmbeddedRuntimeFile(relativePath: string): string | null {
  const asset = embeddedRuntimeAssets?.get(relativePath);
  if (!asset) {
    return null;
  }

  const runtimeRoot = getEmbeddedRuntimeRoot();
  const destinationPath = join(runtimeRoot, relativePath);
  if (!existsSync(destinationPath)) {
    mkdirSync(dirname(destinationPath), { recursive: true });
    writeFileSync(destinationPath, asset.content, asset.encoding);
    if (asset.mode !== undefined && process.platform !== 'win32') {
      chmodSync(destinationPath, asset.mode);
    }
  }

  return destinationPath;
}

function getEmbeddedRuntimeRoot(): string {
  if (!embeddedRuntimeRoot) {
    embeddedRuntimeRoot = mkdtempSync(join(tmpdir(), 'ghostty-web-cli-'));
  }

  return embeddedRuntimeRoot;
}

function normalizeRuntimePath(relativePath: string): string {
  return relativePath.replace(/\\/g, '/');
}
