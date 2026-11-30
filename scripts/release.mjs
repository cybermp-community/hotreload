#!/usr/bin/env node
/**
 * Release mechanics for the addon, driven by `.github/workflows/release.yml`.
 *
 * One version moves the addon, its manifest, the npm package and the tag, and a
 * human supplies it — no version is inferred, because a release is a deliberate
 * act:
 *
 * 1. the current version is read from `addons/hotreload/package.json` and
 *    `resource.toml`; the two must agree, and the new version must be greater
 *    than that (so a typo cannot release an older one);
 * 2. the tag `v<version>` must be free locally and on the remote, and the
 *    version must not be on the registry (a published version can never be
 *    unpublished);
 * 3. the gates run on the current tree: `types:build` must leave the committed
 *    declarations unchanged, then tests, typecheck and `check`;
 * 4. the version is written into both files and the addon is packed;
 * 5. the package is published (`--mode=publish`, the default: the npm trusted
 *    publisher allows direct uploads) or staged for a maintainer to approve
 *    (`--mode=stage`, for a publisher configured without "Allow npm publish");
 * 6. with `--push`, the bump is committed, tagged `v<version>` and pushed.
 *
 * Nothing is committed before the publish succeeds, so a failed upload leaves
 * the tree dirty but no tag behind it. The opposite order cannot be repaired: a
 * pushed tag on a version the registry refused is a release that never existed.
 *
 * Usage: node scripts/release.mjs <version> [--tag=<dist-tag>]
 *        [--mode=stage|publish] [--push] [--dry-run]
 *
 * Exit codes: `0` released (or a dry run that passed), `1` a step failed, `2` a
 * bad invocation.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Addon directory, relative to the repository root. */
export const ADDON_DIR = 'addons/hotreload';

/** The package name the release publishes under. */
export const PACKAGE_NAME = '@cybermp-community/hotreload';

/** What `--mode` accepts. */
export const MODES = ['stage', 'publish'];

const USAGE = `release: bump, verify, pack and publish one version of the addon

  node scripts/release.mjs <version> [--tag=<dist-tag>] [--mode=stage|publish]
                           [--push] [--dry-run]

  --tag=<dist-tag>  npm dist-tag to publish under (default: latest)
  --mode=publish    Publish directly (default); the npm trusted publisher
                    needs "Allow npm publish"
  --mode=stage      Stage the upload for a maintainer to approve instead
  --push            Commit the bump, tag \`v<version>\` and push both
  --dry-run         Check everything, print the plan, write and publish nothing
  -h, --help        Show this help

Exit codes:
  0  released (or a dry run that passed)
  1  a step failed
  2  bad invocation
`;

/** A bad invocation: reported with the usage block, exit 2. */
class UsageError extends Error {}

/** A step that failed: reported as-is, exit 1. */
class ReleaseError extends Error {}

function log(message = '') {
  process.stdout.write(`${message}\n`);
}

/** Run a command and inherit its streams; a non-zero exit is a step failure. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error !== undefined) {
    throw new ReleaseError(`cannot run \`${command}\`: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new ReleaseError(`\`${[command, ...args].join(' ')}\` failed with exit ${result.status}`);
  }
}

/** Run a command and capture it; a non-zero exit is `undefined`. */
function capture(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error !== undefined || result.status !== 0) return undefined;
  return result.stdout;
}

/** The version triple, without a leading `v`. */
export function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (match === null) {
    throw new UsageError(`\`${value}\` is not a version; use MAJOR.MINOR.PATCH, e.g. 0.1.1`);
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/** Whether `next` is strictly greater than `current`, both as `MAJOR.MINOR.PATCH`. */
export function isNewer(current, next) {
  if (next.major !== current.major) return next.major > current.major;
  if (next.minor !== current.minor) return next.minor > current.minor;
  return next.patch > current.patch;
}

/** The `package.json` text with its version replaced. */
export function withPackageVersion(text, version) {
  const pattern = /("version"\s*:\s*")[^"]*(")/;
  if (!pattern.test(text)) throw new ReleaseError('package.json has no version field');
  return text.replace(pattern, `$1${version}$2`);
}

/** The `resource.toml` text with its top-level version replaced. */
export function withManifestVersion(text, version) {
  const pattern = /^version\s*=\s*"[^"]*"/m;
  if (!pattern.test(text)) throw new ReleaseError('resource.toml has no version line');
  return text.replace(pattern, `version = "${version}"`);
}

/** Options parsed from the command line. */
export function parseArguments(argv) {
  const options = {
    version: undefined,
    tag: 'latest',
    mode: 'publish',
    push: false,
    dryRun: false,
    help: false,
  };
  for (const argument of argv) {
    if (argument === '-h' || argument === '--help') options.help = true;
    else if (argument === '--push') options.push = true;
    else if (argument === '--dry-run') options.dryRun = true;
    else if (argument.startsWith('--tag=')) options.tag = argument.slice('--tag='.length);
    else if (argument.startsWith('--mode=')) options.mode = argument.slice('--mode='.length);
    else if (argument.startsWith('-')) throw new UsageError(`unknown option \`${argument}\``);
    else if (options.version === undefined) options.version = argument;
    else throw new UsageError(`unexpected argument \`${argument}\``);
  }
  if (options.help) return options;
  if (options.version === undefined) throw new UsageError('a version is required');
  if (!MODES.includes(options.mode)) {
    throw new UsageError(`\`--mode=${options.mode}\` is not one of ${MODES.join(', ')}`);
  }
  if (options.tag === '') throw new UsageError('`--tag` cannot be empty');
  return options;
}

/** Append a markdown block to the GitHub step summary when one is set. */
function summarize(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file === undefined || file === '') return;
  writeFileSync(file, `${markdown}\n`, { flag: 'a' });
}

/** What the release will do, printed before it does it. */
function printPlan(root, options, version) {
  log(`release addon     ${PACKAGE_NAME}`);
  log(`  version         ${version}`);
  log(`  tag             v${version}`);
  log(`  npm dist-tag    ${options.tag}`);
  log(`  upload          ${options.mode === 'stage' ? 'staged for approval (npm stage approve)' : 'published directly'}`);
  log(`  git             ${options.push ? `commit + tag + push from ${root}` : 'left untouched'}`);
}

/** Whether the registry already carries `name@version`; a registry error is fatal. */
function registryHasVersion(name, version) {
  const result = spawnSync('npm', ['view', `${name}@${version}`, 'version', '--json'], {
    encoding: 'utf8',
  });
  if (result.error !== undefined) {
    throw new ReleaseError(`cannot run \`npm view\`: ${result.error.message}`);
  }
  if (result.status === 0) return true;
  const detail = `${result.stderr ?? ''}${result.stdout ?? ''}`;
  if (/E404|404 Not Found/i.test(detail)) return false;
  throw new ReleaseError(`cannot query the registry: ${detail.trim() || `exit ${result.status}`}`);
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }

  const next = parseVersion(options.version);
  const packageFile = join(root, ADDON_DIR, 'package.json');
  const manifestFile = join(root, ADDON_DIR, 'resource.toml');

  const packageText = readFileSync(packageFile, 'utf8');
  const manifestText = readFileSync(manifestFile, 'utf8');
  const current = /"version"\s*:\s*"([^"]+)"/.exec(packageText)?.[1];
  const declared = /^version\s*=\s*"([^"]+)"/m.exec(manifestText)?.[1];
  if (current === undefined) throw new ReleaseError('package.json has no version field');
  if (declared === undefined) throw new ReleaseError('resource.toml has no version line');
  if (current !== declared) {
    throw new ReleaseError(`package.json is ${current}, resource.toml is ${declared}`);
  }
  if (!isNewer(parseVersion(current), next)) {
    throw new ReleaseError(`${options.version} is not greater than the current ${current}`);
  }

  // The tag and the registry version are checked before anything is written: a
  // version that is already out can never be released again.
  const tag = `v${options.version}`;
  if (capture('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { cwd: root }) !== undefined) {
    throw new ReleaseError(`tag \`${tag}\` already exists locally`);
  }
  const remoteTag = capture('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { cwd: root });
  if (remoteTag === undefined) throw new ReleaseError('cannot list the tags on origin');
  if (remoteTag.trim() !== '') throw new ReleaseError(`tag \`${tag}\` already exists on origin`);
  if (registryHasVersion(PACKAGE_NAME, options.version)) {
    throw new ReleaseError(`${PACKAGE_NAME}@${options.version} is already on the registry`);
  }

  printPlan(root, options, options.version);
  if (options.dryRun) {
    log('dry run: nothing was written, packed or published');
    return;
  }

  // Gates first, on the tree as it is: a stale committed declaration or a red
  // test must stop the release before a single byte is written.
  log('\n== verifying ==');
  run('pnpm', ['run', 'types:build'], { cwd: root });
  run('git', ['diff', '--exit-code', '--', `${ADDON_DIR}/types/generated`], { cwd: root });
  run('pnpm', ['test'], { cwd: root });
  run('pnpm', ['typecheck'], { cwd: root });
  run('pnpm', ['run', 'check'], { cwd: root });

  log('\n== bumping ==');
  writeFileSync(packageFile, withPackageVersion(packageText, options.version));
  writeFileSync(manifestFile, withManifestVersion(manifestText, options.version));
  log(`${ADDON_DIR}/package.json and resource.toml -> ${options.version}`);

  log('\n== packing ==');
  run('pnpm', ['run', 'pack'], { cwd: root });

  log(`\n== ${options.mode === 'stage' ? 'staging' : 'publishing'} ==`);
  const publishArgs = ['--access', 'public', '--provenance', '--ignore-scripts', '--tag', options.tag];
  const command = options.mode === 'stage' ? ['stage', 'publish'] : ['publish'];
  run('npm', [...command, ...publishArgs], {
    cwd: join(root, '.cybermp', 'pack', 'hotreload'),
  });

  if (options.mode === 'stage') {
    const instruction = `Approve \`${PACKAGE_NAME}@${options.version}\` with \`npm stage approve <id>\` (or in the npm web UI); until then the version is not installable.`;
    log(instruction);
    summarize(`### Staged ${PACKAGE_NAME}@${options.version}\n\n${instruction}`);
  }

  if (options.push) {
    log('\n== committing ==');
    run('git', ['add', '-A'], { cwd: root });
    run('git', ['commit', '-m', `chore(release): ${tag}`], { cwd: root });
    run('git', ['tag', tag], { cwd: root });
    run('git', ['push', 'origin', 'main'], { cwd: root });
    run('git', ['push', 'origin', tag], { cwd: root });
  }

  log(`\nreleased ${PACKAGE_NAME}@${options.version}${options.mode === 'stage' ? ' (staged)' : ''}`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`release: ${error.message}\n\n${USAGE}`);
      process.exitCode = 2;
    } else if (error instanceof ReleaseError) {
      process.stderr.write(`release: ${error.message}\n`);
      process.exitCode = 1;
    } else {
      process.stderr.write(`release: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  }
}
