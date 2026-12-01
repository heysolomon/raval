// Raises the extension's version before a package script builds, so a store upload never reuses one.
//
//   pnpm --filter @raval/extension package -- --bump patch      0.4.1 → 0.4.2
//   pnpm --filter @raval/extension package -- --bump minor      0.4.1 → 0.5.0
//   pnpm --filter @raval/extension package -- --bump major      0.4.1 → 1.0.0
//
// The version is in three files and they must agree. Only the "version" line is rewritten, so the
// files keep their formatting. The site's version and changelog are left alone (they need notes).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILES = ['manifest.json', 'manifest.firefox.json', 'package.json'];
const KINDS = ['patch', 'minor', 'major'];
const VERSION_LINE = /^(\s*"version":\s*")(\d+)\.(\d+)\.(\d+)(")/m;

/** The kind asked for with `--bump <kind>`, null without it. Exits when the kind isn't one of patch, minor, major. */
export function bumpArg(argv) {
  const i = argv.indexOf('--bump');
  if (i < 0) return null;
  const kind = argv[i + 1] ?? 'patch';
  if (!KINDS.includes(kind)) {
    console.error(`--bump takes ${KINDS.join(', ')}, not "${kind}"`);
    process.exit(1);
  }
  return kind;
}

/** Raise the version in every file by `kind` and return the new one. Exits when the files disagree. */
export function bumpVersion(root, kind) {
  const texts = FILES.map((file) => readFileSync(join(root, file), 'utf8'));
  const found = texts.map((text, i) => {
    const m = text.match(VERSION_LINE);
    if (!m) {
      console.error(`No version found in ${FILES[i]}`);
      process.exit(1);
    }
    return `${m[2]}.${m[3]}.${m[4]}`;
  });
  if (new Set(found).size > 1) {
    console.error(`Not bumped: the versions disagree (${FILES.map((f, i) => `${f} ${found[i]}`).join(', ')})`);
    process.exit(1);
  }

  let [major, minor, patch] = found[0].split('.').map(Number);
  if (kind === 'major') [major, minor, patch] = [major + 1, 0, 0];
  else if (kind === 'minor') [minor, patch] = [minor + 1, 0];
  else patch += 1;
  const next = `${major}.${minor}.${patch}`;

  texts.forEach((text, i) => writeFileSync(join(root, FILES[i]), text.replace(VERSION_LINE, `$1${next}$5`)));
  console.log(`Version ${found[0]} → ${next} (${FILES.join(', ')})`);
  return next;
}
