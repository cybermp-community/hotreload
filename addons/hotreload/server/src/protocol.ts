/**
 * The soft-reload protocol: a small value other resources read to tell whether
 * the stop/boot they are in was caused by hotreload.
 *
 * The addon cannot make a restart soft — the server performs stop/start — so the
 * contract is a signal. The value lives in server-global meta, which the server
 * owns and which therefore survives a resource restart:
 *
 *   { v: 1, windowMs, pending: { <name>: { seq, at } }, last: { <name>: { seq, at } } }
 *
 * `pending` is written before `mp.resources.restart(name)`; the start event moves
 * it to `last` with the same `seq`/`at`. A consumer accepts either map and treats
 * the entry as current only while `now - at < windowMs`, which makes the answer
 * independent of whether the resource's top-level code runs before or after the
 * start event, and expires anything a crashed restart left behind.
 *
 * Every transition is pure and returns a new state, so the whole protocol is
 * unit-tested without a server.
 */
export const PROTOCOL_KEY = 'hotreload';
export const PROTOCOL_VERSION = 1;
export const WINDOW_MS = 10_000;

/** One reload of one resource. `seq` grows per resource so consumers can dedupe. */
export interface ReloadEntry {
  seq: number;
  at: number;
}

/** The value stored under {@link PROTOCOL_KEY}. */
export interface HotreloadState {
  v: typeof PROTOCOL_VERSION;
  windowMs: number;
  pending: Record<string, ReloadEntry>;
  last: Record<string, ReloadEntry>;
}

/** A state with no reload recorded. */
export function emptyState(): HotreloadState {
  return { v: PROTOCOL_VERSION, windowMs: WINDOW_MS, pending: {}, last: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readEntries(value: unknown): Record<string, ReloadEntry> | undefined {
  if (!isRecord(value)) return undefined;
  const entries: Record<string, ReloadEntry> = {};
  for (const [name, raw] of Object.entries(value)) {
    if (!isRecord(raw)) continue;
    const { seq, at } = raw;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) continue;
    if (typeof at !== 'number' || !Number.isFinite(at)) continue;
    entries[name] = { seq, at };
  }
  return entries;
}

/**
 * Read a stored value, falling back to {@link emptyState} for anything this
 * version does not understand. A protocol written by another version must not
 * break the addon.
 */
export function parseState(value: unknown): HotreloadState {
  if (!isRecord(value) || value['v'] !== PROTOCOL_VERSION) return emptyState();
  const pending = readEntries(value['pending']);
  const last = readEntries(value['last']);
  if (pending === undefined || last === undefined) return emptyState();
  const windowMs =
    typeof value['windowMs'] === 'number' && Number.isFinite(value['windowMs']) && value['windowMs'] > 0
      ? value['windowMs']
      : WINDOW_MS;
  return { v: PROTOCOL_VERSION, windowMs, pending, last };
}

/** Record that a restart of `name` was issued at `now`. */
export function markPending(state: HotreloadState, name: string, now: number): HotreloadState {
  const seq = Math.max(state.last[name]?.seq ?? 0, state.pending[name]?.seq ?? 0) + 1;
  return { ...state, pending: { ...state.pending, [name]: { seq, at: now } } };
}

/** Move a pending restart of `name` to `last`, once the server reports it started. */
export function markStarted(state: HotreloadState, name: string, now: number): HotreloadState {
  const entry = state.pending[name];
  if (entry === undefined) return state;
  const pending = { ...state.pending };
  delete pending[name];
  return { ...state, pending, last: { ...state.last, [name]: entry } };
}

/** Forget both entries of `name` — e.g. after a stop the addon did not initiate. */
export function dropResource(state: HotreloadState, name: string): HotreloadState {
  if (state.pending[name] === undefined && state.last[name] === undefined) return state;
  const pending = { ...state.pending };
  const last = { ...state.last };
  delete pending[name];
  delete last[name];
  return { ...state, pending, last };
}

/** The current reload of `name`, or `undefined` when there is none or it expired. */
export function reloadInfo(
  state: HotreloadState,
  name: string,
  now: number,
): ReloadEntry | undefined {
  const entry = state.pending[name] ?? state.last[name];
  if (entry === undefined) return undefined;
  return now - entry.at < state.windowMs ? entry : undefined;
}
