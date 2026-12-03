/**
 * Decide whether a started resource should be watched.
 *
 * The server starts resources that are not part of the project: `cybermp_core`
 * lives in the server distribution, so the resources directory has no entry for
 * it. That is the normal case and stays silent — only a resource the project
 * ships but whose manifest cannot be read is worth a log line.
 *
 * Kept apart from `index.ts` so the decision is testable without a server: the
 * registry and the logger are injected, the filesystem is a temporary root.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planWatch } from './manifest';
import { describe } from './registry';

/** The part of the watcher registry this glue needs. */
export interface WatchRegistrar {
  ensure(name: string, files: readonly string[]): void;
}

/** Input of {@link createEnsure}. */
export interface EnsureOptions {
  /** The resources directory the server was pointed at. */
  resourcesDir: string;
  /** This addon's own resource name — never watched. */
  selfName: string;
  /** Receives the files of every resource that should be watched. */
  registry: WatchRegistrar;
  log: (message: string) => void;
}

/**
 * Build the `ensure` used by the start handler and the boot sweep. `ensure` is
 * idempotent: a resource already watched is not logged or registered twice.
 */
export function createEnsure(options: EnsureOptions): (name: string) => void {
  const logged = new Set<string>();

  const skipOnce = (name: string, reason: string): void => {
    if (logged.has(name)) return;
    logged.add(name);
    options.log(`skip ${name}: ${reason}`);
  };

  return (name: string): void => {
    const resourceDir = join(options.resourcesDir, name);
    // Shipped by the server binary, not by the project: nothing to watch.
    if (!existsSync(resourceDir)) return;

    let manifestText: string;
    try {
      manifestText = readFileSync(join(resourceDir, 'resource.toml'), 'utf8');
    } catch (error) {
      skipOnce(name, `unreadable manifest (${describe(error)})`);
      return;
    }

    const plan = planWatch({
      resourceName: name,
      selfName: options.selfName,
      manifestText,
      resourceDir,
    });
    if (plan.kind === 'skip') {
      skipOnce(name, plan.reason);
      return;
    }
    options.registry.ensure(name, plan.files);
  };
}
