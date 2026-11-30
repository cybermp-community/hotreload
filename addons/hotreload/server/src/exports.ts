/**
 * The optional `mp.exports` wrapper.
 *
 * `MpExports` is not declared by `MpServer` in @cybermp/server-types 3.2.8 and
 * the running server does not expose the primitive at all (verified on a dev
 * server), so this registration is feature-detected and never the contract:
 * the `hotreload` meta key is what consumers read. When the primitive is
 * present, `mp.exports(name, fn)` registers a routine and the platform exposes
 * it to other resources under the registering resource's name, i.e.
 * `mp.exports.hotreload.wasHotRestart('hud')`.
 *
 * The wrapper is a thin adapter over the same lookup the meta key answers, and
 * it never lets a throw cross a resource boundary.
 */
import type { ReloadEntry } from '@cybermp-community/hotreload-shared';
import { describe } from './registry.js';

/** Shape of the register half of `mp.exports`. */
export type ExportRegistrar = (name: string, fn: (...args: unknown[]) => unknown) => void;

/** What the exported routines read. */
export interface ExportsDeps {
  /** The reload of a resource, or `undefined` when there is none. */
  reloadInfo: (name: string) => ReloadEntry | undefined;
  log: (message: string) => void;
}

/** Whether anything was registered. */
export function registerExports(api: unknown, deps: ExportsDeps): boolean {
  if (typeof api !== 'function') return false;
  const register = api as ExportRegistrar;
  const safe = (fn: () => unknown): unknown => {
    try {
      return fn();
    } catch (error) {
      deps.log(`export call failed: ${describe(error)}`);
      return null;
    }
  };
  try {
    register('wasHotRestart', (name: unknown) =>
      safe(() => deps.reloadInfo(String(name)) !== undefined),
    );
    register('reloadInfo', (name: unknown) => safe(() => deps.reloadInfo(String(name)) ?? null));
  } catch (error) {
    deps.log(`export registration failed: ${describe(error)}`);
    return false;
  }
  deps.log('registered exports: wasHotRestart, reloadInfo');
  return true;
}
