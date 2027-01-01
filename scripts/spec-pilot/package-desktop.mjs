// Run against the staged, unpacked Pilot X resources before signing the app.
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { installSpecDesktop } from './spec-desktop.mjs';

const root = resolve(process.argv[2] || '.');
const source = fileURLToPath(new URL('.', import.meta.url));
const manifest = join(root, 'package.json');
const meta = JSON.parse(readFileSync(manifest, 'utf8'));
const entry = 'scripts/spec-pilot/desktop-entry.cjs';
if (meta.name !== 'pilot-x-desktop' || !['pilot-desktop/main.cjs', entry].includes(meta.main)
    || !['pilot-desktop/main.cjs', 'codex-companion/backends/codex-app-server.mjs', 'ead-test/node_modules/playwright']
      .every(file => existsSync(join(root, file)))) throw Error('Expected a staged Pilot X desktop bundle');
installSpecDesktop(root);
copyFileSync(join(source, 'tool-activity.mjs'), join(root, 'codex-companion/tool-activity.mjs'));
const dir = join(root, 'scripts/spec-pilot');
mkdirSync(dir, { recursive: true });
for (const name of ['desktop-entry.cjs', 'desktop.cjs', 'writing.mjs', 'activity.cjs', 'wizard-preload.cjs', 'wizard.css', 'server.mjs', 'astra.mjs', 'assistants.mjs',
  'catalog.mjs', 'evidence.mjs', 'pairing.mjs', 'voice.mjs']) copyFileSync(join(source, name), join(dir, name));
mkdirSync(join(root, 'lib'), { recursive: true });
copyFileSync(join(source, '../../lib/writingIntent.mjs'), join(root, 'lib/writingIntent.mjs'));
// Isolate screenshot processing dependencies from Pilot X's own dependency versions.
// Build on the target machine so sharp and libvips match its Node architecture.
const modules = resolve(source, '../../node_modules');
const copied = new Set();
function include(name) {
  if (copied.has(name)) return;
  copied.add(name);
  const pkg = join(modules, name);
  const meta = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
  cpSync(pkg, join(dir, 'node_modules', name), { recursive: true, dereference: true, filter: file => basename(file) !== '.bin' });
  for (const dep of Object.keys(meta.dependencies ?? {})) {
    if (!existsSync(join(pkg, 'node_modules', dep))) include(dep);
  }
}
include('sharp');
include('@img/sharp-' + process.platform + '-' + process.arch);
include('@img/sharp-libvips-' + process.platform + '-' + process.arch);
writeFileSync(manifest, JSON.stringify({ ...meta, main: entry }) + '\n');
