/**
 * Turn a resource manifest into the files the addon should watch.
 *
 * `resource.toml` is the only description of what a resource runs, so it is the
 * only place watch targets can come from: `client_script`, `server_script` and
 * `shared_script`, each a string or an array of strings. Assets named by `file`
 * are deliberately not watched — changing a texture should not restart a server
 * script.
 *
 * Everything here is pure: the manifest text arrives as a string and paths are
 * resolved against the resource directory the caller provides, so the unit
 * tests need neither a filesystem nor a server.
 */
import { resolve } from 'node:path';
import { parse } from 'smol-toml';

/** Why a resource is not watched. Logged once per resource by the glue layer. */
export type SkipReason = 'self' | 'invalid-manifest' | 'not-enabled' | 'no-targets';

/** The files to watch, or the reason there are none. */
export type WatchPlan =
  | { kind: 'watch'; files: string[] }
  | { kind: 'skip'; reason: SkipReason };

/** Manifest keys that name a script the server loads. */
export const SCRIPT_KEYS = ['client_script', 'server_script', 'shared_script'] as const;

/** Input of {@link planWatch}. */
export interface WatchInput {
  /** The resource being started, as the server names it. */
  resourceName: string;
  /** This addon's own resource name — never watched. */
  selfName: string;
  /** Raw `resource.toml` contents. */
  manifestText: string;
  /** Absolute directory of the resource, used to resolve relative script paths. */
  resourceDir: string;
}

/**
 * The resources directory the server was pointed at.
 *
 * The server runs the addon from `resources/<name>/server.js`, but it is not a
 * CommonJS module in the usual sense — `__dirname` is undefined inside the
 * script — so the directory cannot be derived from the file's location. The
 * server is started with `-rdir=<dir>` (`cybermp run` passes it explicitly);
 * without it, the default is `resources` beside the working directory.
 */
export function resourcesDirFrom(argv: readonly string[], cwd: string): string {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) continue;
    if (arg.startsWith('-rdir=')) return resolve(cwd, arg.slice('-rdir='.length));
    if (arg === '-rdir' || arg === '--rdir') {
      const next = argv[index + 1];
      if (next !== undefined) return resolve(cwd, next);
    }
  }
  return resolve(cwd, 'resources');
}

/** Plan the watch set for one resource. Never throws. */
export function planWatch(input: WatchInput): WatchPlan {
  if (input.resourceName === input.selfName) {
    return { kind: 'skip', reason: 'self' };
  }

  let manifest: Record<string, unknown>;
  try {
    manifest = parse(input.manifestText) as Record<string, unknown>;
  } catch {
    return { kind: 'skip', reason: 'invalid-manifest' };
  }

  if (manifest['hotreload'] !== true) {
    return { kind: 'skip', reason: 'not-enabled' };
  }

  const files = new Set<string>();
  for (const key of SCRIPT_KEYS) {
    const value = manifest[key];
    const entries =
      typeof value === 'string'
        ? [value]
        : Array.isArray(value)
          ? value.filter((entry): entry is string => typeof entry === 'string')
          : [];
    for (const entry of entries) {
      files.add(resolve(input.resourceDir, entry));
    }
  }

  if (files.size === 0) {
    return { kind: 'skip', reason: 'no-targets' };
  }
  return { kind: 'watch', files: [...files] };
}
