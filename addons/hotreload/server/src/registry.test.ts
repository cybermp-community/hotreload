import { describe, expect, it } from 'vitest';
import { WatcherRegistry, watchOptions } from './registry.js';

const makeDeps = () => {
  const watchers: Array<{
    files: string[];
    onChange: (f: string) => void;
    onError: (e: unknown) => void;
    closed: boolean;
  }> = [];
  const restarts: string[] = [];
  const logs: string[] = [];
  const deps = {
    createWatcher: (
      files: string[],
      _o: unknown,
      handlers: { onChange: (f: string) => void; onError: (e: unknown) => void },
    ) => {
      const entry = { files, onChange: handlers.onChange, onError: handlers.onError, closed: false };
      watchers.push(entry);
      return { close: () => { entry.closed = true; } };
    },
    restart: (name: string) => { restarts.push(name); },
    log: (line: string) => { logs.push(line); },
  };
  return { deps, watchers, restarts, logs };
};

describe('watchOptions', () => {
  it('uses write-stability for native events', () => {
    expect(watchOptions({})).toEqual({
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
    });
  });

  it('polls inside Docker', () => {
    expect(watchOptions({ IS_DOCKER: 'true' })).toEqual({
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
      usePolling: true,
      interval: 200,
      binaryInterval: 500,
    });
  });
});

describe('WatcherRegistry', () => {
  it('creates one watcher per resource', () => {
    const { deps, watchers } = makeDeps();
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    registry.ensure('hud', ['/r/hud/server.js']);
    expect(watchers).toHaveLength(1);
    expect(registry.size).toBe(1);
  });

  it('restarts once per change and ignores changes while a restart is in flight', () => {
    const { deps, watchers, restarts } = makeDeps();
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    watchers[0]?.onChange('/r/hud/server.js');
    expect(restarts).toEqual(['hud']);
    watchers[0]?.onChange('/r/hud/server.js');
    expect(restarts).toEqual(['hud']);
    registry.noteStarted('hud');
    watchers[0]?.onChange('/r/hud/server.js');
    expect(restarts).toEqual(['hud', 'hud']);
  });

  it('clears the in-flight mark when the restart fails', () => {
    const { deps, restarts } = makeDeps();
    deps.restart = () => { restarts.push('boom'); throw new Error('no api'); };
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    expect(() => registry.handleChange('hud', '/r/hud/server.js')).not.toThrow();
    expect(registry.isInFlight('hud')).toBe(false);
  });

  it('clears the in-flight mark on stop', () => {
    const { deps } = makeDeps();
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    registry.handleChange('hud', '/r/hud/server.js');
    registry.noteStopped('hud');
    expect(registry.isInFlight('hud')).toBe(false);
  });

  it('closes watchers on stop and stopAll', () => {
    const { deps, watchers } = makeDeps();
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    registry.ensure('inv', ['/r/inv/server.js']);
    registry.stop('hud');
    expect(watchers[0]?.closed).toBe(true);
    expect(registry.size).toBe(1);
    registry.stopAll();
    expect(watchers[1]?.closed).toBe(true);
    expect(registry.size).toBe(0);
  });

  it('logs watcher errors instead of letting them escape', () => {
    const { deps, watchers, logs } = makeDeps();
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    expect(() => watchers[0]?.onError(new Error('EMFILE: too many open files'))).not.toThrow();
    expect(logs.join('\n')).toContain('EMFILE');
    expect(logs.join('\n')).toContain('hud');
  });

  it('does not throw when a watcher close rejects', async () => {
    const { deps } = makeDeps();
    deps.createWatcher = () => ({ close: () => Promise.reject(new Error('gone')) });
    const registry = new WatcherRegistry(deps);
    registry.ensure('hud', ['/r/hud/server.js']);
    expect(() => registry.stopAll()).not.toThrow();
  });
});
