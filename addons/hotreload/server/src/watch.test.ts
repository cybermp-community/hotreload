import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chokidarFactory, WatcherRegistry } from './registry';

/**
 * Real-chokidar tests: a resource is rebuilt by replacing its directory, which
 * is what `cybermp build` does, and a watcher that only follows the file inodes
 * goes deaf at that point. These tests drive an actual watcher over a temporary
 * resources root so that regression is caught here and not on a dev server.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition was not met in time');
    await sleep(50);
  }
}

async function harness(): Promise<{
  root: string;
  dir: string;
  restarts: string[];
  registry: WatcherRegistry;
  cleanup: () => void;
}> {
  const root = mkdtempSync(join(tmpdir(), 'hotreload-'));
  const dir = join(root, 'hud');
  mkdirSync(dir);
  writeFileSync(join(dir, 'server.js'), 'v1');
  writeFileSync(join(dir, 'resource.toml'), 'hotreload = true\n');

  const restarts: string[] = [];
  const registry = new WatcherRegistry({
    resourcesDir: root,
    createWatcher: chokidarFactory,
    restart: (name) => {
      restarts.push(name);
    },
    log: () => {},
  });
  registry.ensure('hud', [join(dir, 'server.js')]);

  // The first in-place write proves the native watch is armed; only then is a
  // directory replacement meaningful.
  await sleep(300);
  writeFileSync(join(dir, 'server.js'), 'v1b');
  await waitFor(() => restarts.length === 1);
  registry.noteStarted('hud');

  return {
    root,
    dir,
    restarts,
    registry,
    cleanup: () => {
      registry.stopAll();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

describe('chokidarFactory', () => {
  it('watches a script edited in place', async () => {
    const h = await harness();
    try {
      expect(h.restarts).toEqual(['hud']);
    } finally {
      h.cleanup();
    }
  }, 15_000);

  it('watches a resource directory that a build replaced', async () => {
    const h = await harness();
    try {
      rmSync(h.dir, { recursive: true, force: true });
      await sleep(50);
      mkdirSync(h.dir);
      writeFileSync(join(h.dir, 'server.js'), 'v2');
      await waitFor(() => h.restarts.length === 2);
      expect(h.restarts).toEqual(['hud', 'hud']);
    } finally {
      h.cleanup();
    }
  }, 15_000);

  it('ignores files the manifest does not name', async () => {
    const h = await harness();
    try {
      writeFileSync(join(h.dir, 'browser.html'), 'changed');
      writeFileSync(join(h.dir, 'resource.toml'), 'hotreload = true\n# edited\n');
      await sleep(700);
      expect(h.restarts).toEqual(['hud']);
    } finally {
      h.cleanup();
    }
  }, 15_000);
});
