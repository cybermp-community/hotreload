/**
 * hotreload — restarts CyberMP resources when their files change.
 *
 * Development only: with `NODE_ENV` anything other than `development` the addon
 * registers nothing and returns, so a production server pays no watchers and no
 * listeners. The server runs this file as `resources/<name>/server.js`; the
 * resources directory is therefore the parent of this file's directory, which is
 * correct even when the server is started with a custom `-rdir`.
 *
 * Three pieces do the work and are unit-tested on their own:
 * `manifest.ts` decides what to watch, `registry.ts` owns the watchers and the
 * restart guard, `protocol.ts` records a reload so other resources can tell a
 * hot restart from a cold one. This file only wires them to `mp`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ResourceState } from '@cybermp/server-types';
import { planWatch, resourcesDirFrom } from './manifest.js';
import { chokidarFactory, describe, WatcherRegistry } from './registry.js';
import {
  dropResource,
  markPending,
  markStarted,
  parseState,
  PROTOCOL_KEY,
  reloadInfo,
  type HotreloadState,
} from './protocol.js';

const SELF_FALLBACK = 'hotreload';
const PREFIX = '[hotreload]';

function log(message: string): void {
  console.log(`${PREFIX} ${message}`);
}

function readState(): HotreloadState {
  return parseState(mp.meta.getGlobalMeta(PROTOCOL_KEY));
}

function writeState(state: HotreloadState): void {
  try {
    mp.meta.setGlobalMeta(PROTOCOL_KEY, state, false);
  } catch (error) {
    // The protocol is best-effort: a failed write must never abort a restart.
    log(`protocol write failed: ${describe(error)}`);
  }
}

function currentName(): string {
  try {
    return mp.resources.getCurrentName() || SELF_FALLBACK;
  } catch {
    return SELF_FALLBACK;
  }
}

function start(): void {
  const resourcesDir = resourcesDirFrom(process.argv.slice(2), process.cwd());
  if (!existsSync(resourcesDir)) {
    log(`resources directory not found at ${resourcesDir}; staying inert`);
    return;
  }

  const self = currentName();
  const logged = new Set<string>();

  const registry = new WatcherRegistry({
    createWatcher: chokidarFactory,
    restart: (name) => {
      writeState(markPending(readState(), name, Date.now()));
      mp.resources.restart(name);
    },
    log,
  });

  const skipOnce = (name: string, reason: string): void => {
    if (logged.has(name)) return;
    logged.add(name);
    log(`skip ${name}: ${reason}`);
  };

  const ensure = (name: string): void => {
    let manifestText: string;
    try {
      manifestText = readFileSync(join(resourcesDir, name, 'resource.toml'), 'utf8');
    } catch (error) {
      skipOnce(name, `unreadable manifest (${describe(error)})`);
      return;
    }
    const plan = planWatch({
      resourceName: name,
      selfName: self,
      manifestText,
      resourceDir: join(resourcesDir, name),
    });
    if (plan.kind === 'skip') {
      skipOnce(name, plan.reason);
      return;
    }
    registry.ensure(name, plan.files);
  };

  mp.events.on('anyServerResourceStart', (name: string) => {
    try {
      if (name === self) return;
      registry.noteStarted(name);
      writeState(markStarted(readState(), name, Date.now()));
      ensure(name);
    } catch (error) {
      log(`start handler failed for ${name}: ${describe(error)}`);
    }
  });

  mp.events.on('anyServerResourceStop', (name: string) => {
    try {
      if (name === self) return;
      const ours = registry.isInFlight(name);
      registry.noteStopped(name);
      if (!ours) writeState(dropResource(readState(), name));
      registry.stop(name);
    } catch (error) {
      log(`stop handler failed for ${name}: ${describe(error)}`);
    }
  });

  mp.events.on('resourceStop', () => {
    try {
      registry.stopAll();
    } catch (error) {
      log(`cleanup failed: ${describe(error)}`);
    }
  });

  // Load-order independence: resources that started before this addon never
  // re-fire their start event, so the ones the server already runs are adopted
  // here. `ensure` is idempotent, so a later event for the same resource is a
  // no-op.
  for (const name of mp.config?.resources ?? []) {
    try {
      if (name !== self && mp.resources.getState(name) === ResourceState.Running) ensure(name);
    } catch (error) {
      log(`boot sweep failed for ${name}: ${describe(error)}`);
    }
  }

  // `MpExports` is not declared by `MpServer` in @cybermp/server-types 3.2.8, so
  // the wrapper is registered only when the runtime actually provides the
  // primitive, and the meta key stays the contract.
  const exportsApi = (mp as unknown as { exports?: unknown }).exports;
  if (typeof exportsApi === 'function') {
    try {
      const register = exportsApi as (name: string, fn: (...args: unknown[]) => unknown) => void;
      register('wasHotRestart', (name: unknown) => wrap(() => reloadInfo(readState(), String(name), Date.now()) !== undefined));
      register('reloadInfo', (name: unknown) => wrap(() => reloadInfo(readState(), String(name), Date.now()) ?? null));
      log('registered mp.exports.hotreload');
    } catch (error) {
      log(`export registration failed: ${describe(error)}`);
    }
  }
}

/** Run an exported function so a throw never crosses the resource boundary. */
function wrap(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    log(`export call failed: ${describe(error)}`);
    return null;
  }
}

if (process.env.NODE_ENV === 'development') {
  start();
}
