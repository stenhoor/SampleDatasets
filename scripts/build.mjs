// Builds dist/: the JavaScript and type declarations another repository installs (this repository runs src/ itself).
// It prints nothing to stdout, even when the compiler speaks: scripts/fetch-packed.mjs reads `npm pack --json` from
// stdout, and npm runs `prepare`, which runs this, while it packs.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
execFileSync(process.execPath, ['node_modules/typescript7/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: ['ignore', 2, 2] });
