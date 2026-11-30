import { describe, expect, it } from 'vitest';
import { registerExports } from './exports.js';
import type { ReloadEntry } from '@cybermp-community/hotreload-shared';

const entry: ReloadEntry = { seq: 3, at: 1_000 };

function makeDeps(reloadInfo: (name: string) => ReloadEntry | undefined) {
  const logs: string[] = [];
  return { deps: { reloadInfo, log: (line: string) => { logs.push(line); } }, logs };
}

function makeApi() {
  const calls: Array<{ name: string; fn: (...args: unknown[]) => unknown }> = [];
  const api = (name: string, fn: (...args: unknown[]) => unknown) => { calls.push({ name, fn }); };
  return { calls, api };
}

describe('registerExports', () => {
  it('does nothing when the primitive is absent', () => {
    const { deps, logs } = makeDeps(() => undefined);
    expect(registerExports(undefined, deps)).toBe(false);
    expect(registerExports({}, deps)).toBe(false);
    expect(logs).toEqual([]);
  });

  it('registers wasHotRestart and reloadInfo by name', () => {
    const { calls, api } = makeApi();
    const { deps } = makeDeps(() => entry);
    expect(registerExports(api, deps)).toBe(true);
    expect(calls.map((call) => call.name)).toEqual(['wasHotRestart', 'reloadInfo']);
  });

  it('answers with the state the caller relays', () => {
    const { calls, api } = makeApi();
    const { deps } = makeDeps((name) => (name === 'hud' ? entry : undefined));
    registerExports(api, deps);
    const wasHotRestart = calls[0]?.fn;
    const reloadInfo = calls[1]?.fn;
    expect(wasHotRestart?.('hud')).toBe(true);
    expect(wasHotRestart?.('inv')).toBe(false);
    expect(reloadInfo?.('hud')).toEqual(entry);
    expect(reloadInfo?.('inv')).toBeNull();
  });

  it('never lets a throw cross the resource boundary', () => {
    const { calls, api } = makeApi();
    const { deps, logs } = makeDeps(() => { throw new Error('meta unavailable'); });
    registerExports(api, deps);
    expect(calls[0]?.fn('hud')).toBeNull();
    expect(logs.join('\n')).toContain('meta unavailable');
  });

  it('reports a registrar that throws and keeps the addon running', () => {
    const { deps, logs } = makeDeps(() => undefined);
    const throwing = () => { throw new Error('exports broken'); };
    expect(registerExports(throwing, deps)).toBe(false);
    expect(logs.join('\n')).toContain('exports broken');
  });
});
