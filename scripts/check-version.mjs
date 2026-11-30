#!/usr/bin/env node
/**
 * The release version gate.
 *
 * One version drives the addon, its manifest and the tag: the addon's
 * `package.json`, the `version` line in `resource.toml`, and — in CI — the tag
 * that triggered the run. A mismatch is a release that ships a version it does
 * not declare, so it fails before anything is packed.
 *
 * Runs locally too: with no `GITHUB_REF_NAME` it checks the two files agree.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const addonDir = join(root, 'addons', 'hotreload');

function fail(message) {
  console.error(`check-version: ${message}`);
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(addonDir, 'package.json'), 'utf8'));
const version = pkg.version;
if (typeof version !== 'string' || version === '') {
  fail('addons/hotreload/package.json has no version');
}

const manifest = readFileSync(join(addonDir, 'resource.toml'), 'utf8');
const declared = /^version\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];
if (declared === undefined) {
  fail('addons/hotreload/resource.toml has no version line');
}
if (declared !== version) {
  fail(`package.json is ${version}, resource.toml is ${declared}`);
}

const refType = process.env.GITHUB_REF_TYPE;
const tag =
  refType === 'tag' || (refType === undefined && (process.env.GITHUB_REF ?? '').startsWith('refs/tags/'))
    ? process.env.GITHUB_REF_NAME
    : undefined;
if (tag !== undefined && tag !== '' && tag !== `v${version}`) {
  fail(`tag ${tag} does not match v${version}`);
}

console.log(`check-version: ${version}${tag === undefined || tag === '' ? '' : ` (tag ${tag})`} ok`);
