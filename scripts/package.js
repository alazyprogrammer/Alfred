// Zip the extension folder for the Chrome Web Store: dist/alfred-<version>.zip
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(resolve(root, 'extension/manifest.json'), 'utf8'));
execFileSync('node', ['scripts/build.js', '--verify'], { cwd: root, stdio: 'inherit' });
mkdirSync(resolve(root, 'dist'), { recursive: true });
const zip = resolve(root, `dist/alfred-${version}.zip`);
rmSync(zip, { force: true });
execFileSync('zip', ['-r', '-X', '-q', zip, '.', '-x', '*.DS_Store'], { cwd: resolve(root, 'extension') });
console.log(`Wrote ${zip}`);
