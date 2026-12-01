// Builds the extension for Firefox and zips it for addons.mozilla.org.
//
//   pnpm --filter @raval/extension package:firefox
//   pnpm --filter @raval/extension package:firefox -- --out <dir>   somewhere else, to test
//   pnpm --filter @raval/extension package:firefox -- --bump patch  raise the version first
//
// Firefox loads a content script as a classic script, so it cannot `import` anything: each script
// is built on its own as one self-contained file (an IIFE). The build goes into its own folder,
// is checked, and is written to release/raval-firefox-<version>.zip, next to the Chrome zip.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bumpArg, bumpVersion } from './scripts-bump.mjs';
import { build } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));
// Before anything reads the version, so the build and the zip's name carry the new one.
const bump = bumpArg(process.argv);
if (bump) bumpVersion(root, bump);
const manifest = JSON.parse(readFileSync(join(root, 'manifest.firefox.json'), 'utf8'));
const chrome = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const outArg = process.argv.indexOf('--out');
const release = outArg > 0 && process.argv[outArg + 1] ? resolve(process.argv[outArg + 1]) : join(root, 'release');
const out = join(release, 'firefox-build');
const zip = join(release, `raval-firefox-${manifest.version}.zip`);

rmSync(out, { recursive: true, force: true });
rmSync(zip, { force: true });
mkdirSync(out, { recursive: true });

// One build per script, each a single file with nothing to import.
const scripts = { background: 'src/background/index.ts', content: 'src/content/index.ts' };
for (const [name, entry] of Object.entries(scripts)) {
  await build({
    configFile: false,
    root,
    mode: 'production',
    logLevel: 'warn',
    publicDir: false,
    resolve: { alias: { '@raval/shared': resolve(root, '../../packages/shared/src/index.ts') } },
    build: {
      outDir: out,
      emptyOutDir: false,
      sourcemap: false,
      lib: { entry: resolve(root, entry), formats: ['iife'], name: `raval_${name}`, fileName: () => `${name}.js` },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
}

cpSync(join(root, 'public'), out, { recursive: true, filter: (path) => !path.endsWith('.DS_Store') });
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// The same extension as on Chrome, and one that will load.
const problems = [];
for (const key of ['name', 'version', 'description']) {
  if (manifest[key] !== chrome[key]) problems.push(`${key} is "${manifest[key]}" but manifest.json says "${chrome[key]}"`);
}
for (const file of [...manifest.background.scripts, ...manifest.content_scripts.flatMap((c) => c.js)]) {
  const path = join(out, file);
  if (!existsSync(path)) { problems.push(`${file} was not built`); continue; }
  const code = readFileSync(path, 'utf8');
  if (/^\s*(import|export)\s/m.test(code)) problems.push(`${file} is a module; Firefox would not run it`);
  if (/dialkit/i.test(code.replace(/#raval-dialkit/g, ''))) problems.push(`${file} contains the development tuning panel`);
}
const icons = Object.values(manifest.icons);
for (const icon of icons) if (!existsSync(join(out, icon))) problems.push(`${icon} is missing`);
const extra = readdirSync(out).filter((f) => !['background.js', 'content.js', 'assets', 'manifest.json'].includes(f));
if (extra.length > 0) problems.push(`unexpected files in the build: ${extra.join(', ')}`);
if (problems.length > 0) {
  console.error('\nNot packaged:\n- ' + problems.join('\n- '));
  process.exit(1);
}

execFileSync('zip', ['-r', '-q', zip, '.', '-x', '.DS_Store'], { cwd: out, stdio: 'inherit' });
console.log(`\n${manifest.name} ${manifest.version} for Firefox\n${zip}`);
