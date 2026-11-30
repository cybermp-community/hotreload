/**
 * Tests for the release version gate.
 *
 * The gate must fail a mismatched tag and stay green on a branch dispatch,
 * where `GITHUB_REF_NAME` is a branch name rather than a tag.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-version.mjs');

function run(env) {
  const base = { ...process.env };
  delete base.GITHUB_REF_NAME;
  delete base.GITHUB_REF_TYPE;
  return spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: { ...base, ...env },
  });
}

test('passes without a tag', () => {
  const result = run({});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1\.0\.0 ok/);
});

test('passes on a branch dispatch, where the ref is a branch', () => {
  const result = run({ GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main' });
  assert.equal(result.status, 0, result.stderr);
});

test('passes on the matching tag', () => {
  const result = run({ GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.0.0' });
  assert.equal(result.status, 0, result.stderr);
});

test('fails on a mismatched tag', () => {
  const result = run({ GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.0.1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /v1\.0\.1/);
  assert.match(result.stderr, /1\.0\.0/);
});
