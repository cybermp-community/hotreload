/**
 * Watcher ownership and the restart guard.
 *
 * One watcher per resource, keyed by the server's resource name: `ensure` is the
 * only way a watcher is created (so the start event and the boot sweep cannot
 * double-watch a resource), and `stop`/`stopAll` are the only ways it goes away.
 *
 * The guard is what keeps a save from turning into a restart storm: a change
 * marks the resource in flight and every further change is ignored until the
 * server reports the resource started again. The mark is cleared on stop as
 * well as on start, so a restart that never completes (or an API that throws)
 * cannot wedge the resource forever.
 *
 * Chokidar is injected, so the tests drive the state machine without touching a
 * filesystem.
 */

import { isAbsolute, relative, sep } from 'node:path';
import chokidar from 'chokidar';

/** Options handed to chokidar; one pure function decides them. */
export interface WatchOptions {
  ignoreInitial: true;
  awaitWriteFinish: { stabilityThreshold: number; pollInterval: number };
  usePolling?: boolean;
  interval?: number;
  binaryInterval?: number;
}

/**
 * How deep below the resources root chokidar must look to see every watched
 * file.
 *
 * `depth` counts directory levels: `resources/hud/server.js` sits one level
 * below the root, `resources/hud/dist/server.js` two. A path outside the root
 * cannot be reached from it and contributes nothing, so it never raises the
 * depth of the resources that can.
 */
export function watchDepth(root: string, files: readonly string[]): number {
  let depth = 0;
  for (const file of files) {
    const path = relative(root, file);
    if (path === '' || path.startsWith('..') || isAbsolute(path)) continue;
    depth = Math.max(depth, path.split(sep).length - 1);
  }
  return depth;
}

/**
 * Chokidar options for one watcher.
 *
 * A resource inside a container does not receive inotify events across a bind
 * mount reliably, so `IS_DOCKER=true` — the variable the template's compose
 * file sets on the server service — switches to polling. The environment is the
 * only signal: the compose stack already declares the intent, and a container
 * that does not set it can set it.
 */
export function watchOptions(env: Record<string, string | undefined>): WatchOptions {
  const base: WatchOptions = {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
  };
  if (env.IS_DOCKER !== 'true') return base;
  return { ...base, usePolling: true, interval: 200, binaryInterval: 500 };
}

/** The subset of a chokidar watcher the registry needs. */
export interface Watcher {
  close(): Promise<void> | void;
}

/** Callbacks a watcher reports through. */
export interface WatcherHandlers {
  /** A watched file changed. */
  onChange: (file: string) => void;
  /** The watcher reported an error (EMFILE, inotify limit, permissions). */
  onError: (error: unknown) => void;
}

/** Creates a watcher; injected so tests can observe wiring. */
export type WatcherFactory = (
  root: string,
  files: readonly string[],
  options: WatchOptions,
  handlers: WatcherHandlers,
) => Watcher;

/** Collaborators of {@link WatcherRegistry}. */
export interface RegistryDeps {
  /** The resources directory the server runs from; never replaced by a build. */
  resourcesDir: string;
  createWatcher: WatcherFactory;
  restart: (name: string) => void;
  log: (message: string) => void;
}

/**
 * The default factory: chokidar watching the resources root, filtered to the
 * files the manifest names.
 *
 * The root, not the files, is the watched path. `cybermp build` materializes a
 * resource by deleting its directory and copying a fresh one, which replaces
 * the file inodes; a watch on a file path dies with its inode and the addon
 * would stop seeing that resource for the rest of the session. A watcher on the
 * root survives the replacement and reports the new files. Both `change` and
 * `add` mean the same thing here: after a rebuild the file can arrive as either.
 */
export const chokidarFactory: WatcherFactory = (root, files, options, handlers) => {
  const watched = new Set(files);
  const report = (file: string): void => {
    if (watched.has(file)) handlers.onChange(file);
  };
  const watcher = chokidar.watch(root, { ...options, depth: watchDepth(root, files) });
  watcher.on('change', report);
  watcher.on('add', report);
  // An unhandled `error` event on an EventEmitter throws; chokidar reports
  // EMFILE, inotify limits and permission failures that way, so it is routed
  // to the log like every other failure of this addon.
  watcher.on('error', handlers.onError);
  return { close: () => watcher.close() };
};

/** Watchers keyed by resource name, plus the in-flight restart marks. */
export class WatcherRegistry {
  private readonly watchers = new Map<string, Watcher>();
  private readonly inFlight = new Set<string>();

  constructor(private readonly deps: RegistryDeps) {}

  /** Start watching `name`, unless it is already watched. */
  ensure(name: string, files: readonly string[]): void {
    if (this.watchers.has(name)) return;
    const watcher = this.deps.createWatcher(
      this.deps.resourcesDir,
      files,
      watchOptions(process.env),
      {
        onChange: (file) => this.handleChange(name, file),
        onError: (error) => this.deps.log(`watcher error for ${name}: ${describe(error)}`),
      },
    );
    this.watchers.set(name, watcher);
    this.deps.log(`watching ${name} (${files.length} files)`);
  }

  /** Close and forget the watcher of `name`, if any. */
  stop(name: string): void {
    const watcher = this.watchers.get(name);
    this.watchers.delete(name);
    this.inFlight.delete(name);
    if (watcher === undefined) return;
    try {
      const closing = watcher.close();
      if (closing !== undefined && typeof closing.catch === 'function') {
        closing.catch((error: unknown) =>
          this.deps.log(`closing watcher for ${name} failed: ${describe(error)}`),
        );
      }
    } catch (error) {
      this.deps.log(`closing watcher for ${name} failed: ${describe(error)}`);
    }
  }

  /** Close every watcher; used when the addon itself stops. */
  stopAll(): void {
    for (const name of [...this.watchers.keys()]) this.stop(name);
  }

  /** One file change: restart once, ignore changes while a restart is running. */
  handleChange(name: string, file: string): void {
    if (this.inFlight.has(name)) {
      this.deps.log(`change in ${name} ignored: restart already in flight`);
      return;
    }
    this.inFlight.add(name);
    this.deps.log(`change in ${name} (${file}); restarting`);
    try {
      this.deps.restart(name);
    } catch (error) {
      this.inFlight.delete(name);
      this.deps.log(`restart of ${name} failed: ${describe(error)}`);
    }
  }

  /** Whether a restart for `name` is waiting to complete. */
  isInFlight(name: string): boolean {
    return this.inFlight.has(name);
  }

  /** The server finished starting `name`. */
  noteStarted(name: string): void {
    this.inFlight.delete(name);
  }

  /** The server stopped `name`, whatever the reason. */
  noteStopped(name: string): void {
    this.inFlight.delete(name);
  }

  /** Number of live watchers. */
  get size(): number {
    return this.watchers.size;
  }
}

/** A human-readable message for anything thrown. */
export function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
