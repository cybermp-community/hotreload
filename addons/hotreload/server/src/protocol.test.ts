import { describe, expect, it } from 'vitest';
import {
  dropResource, emptyState, markPending, markStarted, parseState, reloadInfo, WINDOW_MS,
} from './protocol.js';

const T = 1_000_000;

describe('parseState', () => {
  it('round-trips a written state', () => {
    const state = markPending(emptyState(), 'hud', T);
    expect(parseState(structuredClone(state))).toEqual(state);
  });

  it('falls back to an empty state for foreign values', () => {
    expect(parseState(undefined)).toEqual(emptyState());
    expect(parseState({ v: 2 })).toEqual(emptyState());
    expect(parseState({ v: 1, pending: [], last: null })).toEqual(emptyState());
  });
});

describe('transitions', () => {
  it('records a pending reload and moves it to last on start', () => {
    const pending = markPending(emptyState(), 'hud', T);
    expect(pending.pending.hud).toEqual({ seq: 1, at: T });
    const started = markStarted(pending, 'hud', T + 50);
    expect(started.pending.hud).toBeUndefined();
    expect(started.last.hud).toEqual({ seq: 1, at: T });
  });

  it('increments seq per resource', () => {
    const first = markStarted(markPending(emptyState(), 'hud', T), 'hud', T);
    const second = markPending(first, 'hud', T + 500);
    expect(second.pending.hud?.seq).toBe(2);
  });

  it('drops both entries for a resource', () => {
    const state = markStarted(markPending(emptyState(), 'hud', T), 'hud', T);
    const dropped = dropResource(state, 'hud');
    expect(dropped.pending.hud).toBeUndefined();
    expect(dropped.last.hud).toBeUndefined();
  });
});

describe('reloadInfo', () => {
  it('reports a fresh pending or last entry', () => {
    const pending = markPending(emptyState(), 'hud', T);
    expect(reloadInfo(pending, 'hud', T + 10)).toEqual({ seq: 1, at: T });
    const started = markStarted(pending, 'hud', T);
    expect(reloadInfo(started, 'hud', T + 10)).toEqual({ seq: 1, at: T });
  });

  it('reports nothing after the window or for another resource', () => {
    const started = markStarted(markPending(emptyState(), 'hud', T), 'hud', T);
    expect(reloadInfo(started, 'hud', T + WINDOW_MS + 1)).toBeUndefined();
    expect(reloadInfo(started, 'inv', T)).toBeUndefined();
  });
});
