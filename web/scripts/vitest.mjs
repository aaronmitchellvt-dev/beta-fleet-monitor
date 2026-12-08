/**
 * Starts Vitest from a working directory with an upper-case drive letter.
 *
 * Why: VS Code terminals on Windows often start in `c:\...`. Vitest's CLI is then
 * loaded from a `c:\` path while Vite resolves test imports to the real `C:\` path,
 * so two copies of Vitest end up in memory and every test file fails with "Vitest
 * failed to find the current suite". On macOS/Linux (and in CI) this is a no-op.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const cwd = process.cwd().replace(/^[a-z](?=:)/, (drive) => drive.toUpperCase());
const require = createRequire(path.join(cwd, 'package.json'));
const vitestBin = path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');

const { status } = spawnSync(process.execPath, [vitestBin, ...process.argv.slice(2)], {
  cwd,
  stdio: 'inherit',
});
process.exit(status ?? 1);
