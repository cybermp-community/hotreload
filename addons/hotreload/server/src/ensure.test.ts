import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEnsure } from './ensure';

/**
 * `createEnsure` decides which started resources get a watcher. A resource the
 * project does not ship — `cybermp_core` comes with the server binary — has no
 * directory under the resources root, which is the normal case and must stay
 * quiet. A directory that is there but cannot be read is a project mistake and
 * is reported once, like every other skip reason.
 */

const roots: string[] = [];

function resourcesRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'hotreload-ensure-'));
  roots.push(root);
  return root;
}

function harness() {
  const root = resourcesRoot();
  const logs: string[] = [];
  const watched: { name: string; files: readonly string[] }[] = [];
  const ensure = createEnsure({
    resourcesDir: root,
    selfName: 'hotreload',
    registry: {
      ensure: (name, files) => {
        watched.push({ name, files });
      },
    },
    log: (message) => {
      logs.push(message);
    },
  });
  return { root, logs, watched, ensure };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('createEnsure', () => {
  it('stays silent for a resource the project does not ship', () => {
    const h = harness();
    h.ensure('cybermp_core');
    expect(h.logs).toEqual([]);
    expect(h.watched).toEqual([]);
  });

  it('reports a present resource whose manifest cannot be read, once', () => {
    const h = harness();
    mkdirSync(join(h.root, 'hud'));
    h.ensure('hud');
    h.ensure('hud');
    expect(h.logs).toHaveLength(1);
    expect(h.logs[0]).toMatch(/^skip hud: unreadable manifest \(/);
    expect(h.watched).toEqual([]);
  });

  it('watches the scripts of an opted-in resource', () => {
    const h = harness();
    const dir = join(h.root, 'hud');
    mkdirSync(dir);
    writeFileSync(join(dir, 'resource.toml'), 'hotreload = true\nserver_script = "./server.js"\n');
    h.ensure('hud');
    expect(h.logs).toEqual([]);
    expect(h.watched).toEqual([{ name: 'hud', files: [join(dir, 'server.js')] }]);
  });

  it('reports a resource that did not opt in', () => {
    const h = harness();
    const dir = join(h.root, 'hud');
    mkdirSync(dir);
    writeFileSync(join(dir, 'resource.toml'), 'server_script = "./server.js"\n');
    h.ensure('hud');
    expect(h.logs).toEqual(['skip hud: not-enabled']);
    expect(h.watched).toEqual([]);
  });
});
