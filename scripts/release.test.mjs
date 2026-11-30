/**
 * The release script's decisions are pure functions, so they are tested here
 * instead of against the registry: what a version looks like, whether it moves
 * forward, and that a bump rewrites the exact line the manifests declare.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isNewer,
  parseArguments,
  parseVersion,
  withManifestVersion,
  withPackageVersion,
} from './release.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('parseVersion', () => {
  it('reads a triple', () => {
    assert.deepEqual(parseVersion('1.2.3'), { major: 1, minor: 2, patch: 3 });
  });

  it('refuses a leading v and a partial version', () => {
    assert.throws(() => parseVersion('v1.2.3'), /is not a version/);
    assert.throws(() => parseVersion('1.2'), /is not a version/);
  });
});

describe('isNewer', () => {
  it('orders by major, then minor, then patch', () => {
    assert.equal(isNewer(parseVersion('0.1.0'), parseVersion('0.1.1')), true);
    assert.equal(isNewer(parseVersion('0.1.0'), parseVersion('0.2.0')), true);
    assert.equal(isNewer(parseVersion('0.9.9'), parseVersion('1.0.0')), true);
  });

  it('refuses the same or an older version', () => {
    assert.equal(isNewer(parseVersion('0.1.1'), parseVersion('0.1.1')), false);
    assert.equal(isNewer(parseVersion('0.2.0'), parseVersion('0.1.9')), false);
    assert.equal(isNewer(parseVersion('1.0.0'), parseVersion('0.9.9')), false);
  });
});

describe('the manifest rewrites', () => {
  it('replaces the version in package.json', () => {
    const text = readFileSync(join(root, 'addons/hotreload/package.json'), 'utf8');
    assert.match(withPackageVersion(text, '9.9.9'), /"version": "9\.9\.9"/);
  });

  it('replaces the version line in resource.toml', () => {
    const text = readFileSync(join(root, 'addons/hotreload/resource.toml'), 'utf8');
    const bumped = withManifestVersion(text, '9.9.9');
    assert.match(bumped, /^version = "9\.9\.9"$/m);
    assert.equal(bumped.match(/^version = /gm)?.length, 1);
  });

  it('refuses a document with no version', () => {
    assert.throws(() => withPackageVersion('{}', '1.0.0'), /no version field/);
    assert.throws(() => withManifestVersion('author = "x"\n', '1.0.0'), /no version line/);
  });
});

describe('parseArguments', () => {
  it('defaults to staging under latest', () => {
    const options = parseArguments(['0.1.1']);
    assert.deepEqual(
      { version: options.version, tag: options.tag, mode: options.mode, push: options.push },
      { version: '0.1.1', tag: 'latest', mode: 'stage', push: false },
    );
  });

  it('takes the tag, the mode and --push', () => {
    const options = parseArguments(['0.2.0', '--tag=next', '--mode=publish', '--push']);
    assert.equal(options.tag, 'next');
    assert.equal(options.mode, 'publish');
    assert.equal(options.push, true);
  });

  it('refuses a missing version, an unknown mode and an unknown option', () => {
    assert.throws(() => parseArguments([]), /a version is required/);
    assert.throws(() => parseArguments(['1.0.0', '--mode=ship']), /is not one of stage, publish/);
    assert.throws(() => parseArguments(['1.0.0', '--nope']), /unknown option/);
  });
});
