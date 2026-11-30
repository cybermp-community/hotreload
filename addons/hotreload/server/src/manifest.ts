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
import { dirname, resolve } from 'node:path';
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
 * The resources directory that contains this addon's own bundle.
 *
 * The bundle lives at `<resourcesDir>/hotreload/server.js`, so its parent is the
 * resources directory — which is not always `./resources`, because the server
 * takes it as `-rdir`.
 */
export function resourcesDirFrom(bundleDir: string): string {
  return dirname(bundleDir);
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
